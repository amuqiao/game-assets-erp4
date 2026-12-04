// 生成主题（B2-0005 §1.3）：程序按种子抽角色卡「角色池 → 角色 → 搭配池 → 搭配」（同一批角色、搭配都不重复），一个
// `texts.generate` 子 Job 为每张卡写名称、小故事与英文描述，程序逐条校验，不合格的过滤掉、不重写（一条不合格不连累同批）；
// 整批结构不对或全部不合格才失败。池、词、禁令与提示词模板都来自 `vocab-data.ts` 的数据文件（B2-0005 §1.2）。
import { type OrchestrationContext, type ProductionOutput, z } from "@erp4/sdk";
import { SplitMix64 } from "../shared/index.ts";
import { TEXT_OUTPUT_INVALID, TEXTS_GENERATE, TextsResult } from "./art/jobs.ts";
import type { TextsGenerateRequest } from "./art/prompt/types.ts";
import { reportFile } from "./art/report.ts";
import { THEME_STORY_MAX, THEME_TEXT_MAX, THEME_TITLE_MAX, type ThemesGenerateParams } from "./job-schemas.ts";
import { themeItem } from "./theme.ts";
import { themeReport } from "./theme-report.ts";
import type { ThemeKind } from "./vocab.ts";
import { BANS_PLACEHOLDER, type PairingPool, type Pool, VOCAB } from "./vocab-data.ts";

/** 写主题子 Job 的调用键（一批一次）。 */
export const WRITE_KEY = "write";

/** 一张抽到的卡。 */
export interface ThemeDraw {
  readonly character_pool: string;
  readonly character: string;
  readonly pairing_pool: string;
  readonly pairing: string;
  readonly kind: ThemeKind;
}

/** 在还有词的池里均匀抽一个池，再在池里抽一个词；抽过的词从所有池的剩余里拿掉（同词跨池也只抽一次）；都抽空了返回 null。 */
function drawFrom(rng: SplitMix64, remaining: Map<string, string[]>): { pool: string; word: string } | null {
  const open = [...remaining].filter(([, words]) => words.length > 0);
  if (open.length === 0) return null;
  const [pool, words] = open[rng.below(open.length)] as [string, string[]];
  const word = words[rng.below(words.length)] as string;
  for (const [id, list] of remaining)
    remaining.set(
      id,
      list.filter((w) => w.toLowerCase() !== word.toLowerCase()),
    );
  return { pool, word };
}

/**
 * 按种子抽 `count` 张卡：角色与搭配各抽一次（先均匀抽池，再在池里抽词）；同一批角色、搭配都不重复。所选池的可用词不够即
 * 返回 null。池按数据文件的顺序参与，参数只做筛选。
 */
export function drawThemes(
  characterPools: readonly Pool[],
  pairingPools: readonly PairingPool[],
  count: number,
  seed: number,
): ThemeDraw[] | null {
  const rng = new SplitMix64(BigInt(seed));
  const characters = new Map(characterPools.map((p) => [p.id, [...p.available]]));
  const pairings = new Map(pairingPools.map((p) => [p.id, [...p.available]]));
  const kindOf = new Map(pairingPools.map((p) => [p.id, p.kind]));
  const draws: ThemeDraw[] = [];
  for (let i = 0; i < count; i += 1) {
    const character = drawFrom(rng, characters);
    const pairing = drawFrom(rng, pairings);
    if (character === null || pairing === null) return null;
    draws.push({
      character_pool: character.pool,
      character: character.word,
      pairing_pool: pairing.pool,
      pairing: pairing.word,
      kind: kindOf.get(pairing.pool) as ThemeKind,
    });
  }
  return draws;
}

/** 写主题的 system prompt：模板的 `{{bans}}` 处，有生效的画面禁令时填一条「Never write about」，没有就留空。 */
export const themeSystemPrompt = (template: string, bans: readonly string[]): string =>
  template.replace(BANS_PLACEHOLDER, bans.length === 0 ? "" : `- Never write about ${bans.join("; ")}.\n`);

const writtenTheme = z.strictObject({ title: z.string(), story_zh: z.string(), subject_en: z.string() });
const writtenSchema = (count: number) => z.strictObject({ themes: z.array(writtenTheme).min(count).max(count) });
export type WrittenTheme = z.output<typeof writtenTheme>;

/** `texts.generate` 的参数：同一批一次调用；每张卡给角色池、角色、搭配与类型。 */
export function themesRequest(
  draws: readonly ThemeDraw[],
  template: string,
  bans: readonly string[],
): TextsGenerateRequest {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(writtenSchema(draws.length)) as Record<string, unknown>;
  return {
    messages: [
      { role: "system", content: themeSystemPrompt(template, bans) },
      {
        role: "user",
        content: JSON.stringify({
          entries: draws.map((d) => ({
            character_pool: d.character_pool,
            character: d.character,
            pairing: d.pairing,
            kind: d.kind,
          })),
        }),
      },
    ],
    output: { kind: "JSON", name: "bead_themes", schema },
    max_output_tokens: 3_000,
    reasoning_effort: THEME_REASONING,
  };
}

const THEME_REASONING = "low";
/** 英文描述只用可打印 ASCII：生图后的可读性评审（本机英文 CLIP，平台 `images.match`）只收英文标签。 */
const PRINTABLE_ASCII = /^[\x20-\x7e]+$/;
/** 同批被过滤掉的一条：序号（从 0 数）、模型写的名称与原因。 */
export interface DroppedTheme {
  readonly index: number;
  readonly title: string;
  readonly reasons: readonly string[];
}

/** 一条留下的主题：它在同批里的序号（从 0 数）与去首尾空白后的文案。 */
export interface KeptTheme {
  readonly index: number;
  readonly theme: WrittenTheme;
}

/** 这一条的问题（空即合格）：长度；英文描述只用英文字符。 */
function entryProblems(t: WrittenTheme): string[] {
  const problems: string[] = [];
  if (t.title.length < 1 || t.title.length > THEME_TITLE_MAX)
    problems.push(`名称 ${t.title.length} 字，须 1–${THEME_TITLE_MAX} 字`);
  if (t.story_zh.length < 1 || t.story_zh.length > THEME_STORY_MAX)
    problems.push(`小故事 ${t.story_zh.length} 字，须 1–${THEME_STORY_MAX} 字`);
  if (t.subject_en.length < 1 || t.subject_en.length > THEME_TEXT_MAX)
    problems.push(`英文描述 ${t.subject_en.length} 个字符，须 1–${THEME_TEXT_MAX} 个`);
  if (t.subject_en.length > 0 && !PRINTABLE_ASCII.test(t.subject_en))
    problems.push("英文描述只能用英文字符（可读性评审只认英文）");
  return problems;
}

/**
 * 校验模型写的主题：整批结构与条数不对即不可用；否则逐条检查，长度不合、英文描述有非英文字符、与同批前面留下的同名（忽略
 * 大小写）的过滤掉，留下其余。写法（一个主角、中文名只用中文、不写季节天气）只写进提示词，不在这里卡。
 */
export function checkThemes(
  draws: readonly ThemeDraw[],
  output: unknown,
):
  | { readonly ok: true; readonly kept: readonly KeptTheme[]; readonly dropped: readonly DroppedTheme[] }
  | { readonly ok: false; readonly reasons: string[] } {
  const parsed = writtenSchema(draws.length).safeParse(output);
  if (!parsed.success)
    return {
      ok: false,
      reasons: parsed.error.issues.map((i) => `结构不合：${i.path.map(String).join(".") || "(根)"}：${i.message}`),
    };
  const kept: KeptTheme[] = [];
  const dropped: DroppedTheme[] = [];
  const titles = new Set<string>();
  parsed.data.themes.forEach((raw, index) => {
    const theme = {
      title: raw.title.trim(),
      story_zh: raw.story_zh.trim(),
      subject_en: raw.subject_en.trim(),
    };
    const problems = entryProblems(theme);
    if (titles.has(theme.title.toLowerCase())) problems.push("名称与同批前面的重复");
    if (problems.length > 0) {
      dropped.push({ index, title: theme.title, reasons: problems });
      return;
    }
    titles.add(theme.title.toLowerCase());
    kept.push({ index, theme });
  });
  return { ok: true, kept, dropped };
}

type Params = z.output<typeof ThemesGenerateParams>;

export async function runThemesGenerate(ctx: OrchestrationContext<Params>, params: Params): Promise<ProductionOutput> {
  const seed = params.seed ?? ctx.seed();
  const pick = <T extends Pool>(pools: readonly T[], ids: readonly string[] | undefined) =>
    ids === undefined ? pools : pools.filter((p) => ids.includes(p.id));
  // 抽卡与当时的禁令、模板、版本一起进检查点：恢复重跑时不因数据文件改过而变。
  const { draws, bans, template, version, available } = await ctx.step("draw", async () => {
    const characterPools = pick(VOCAB.characterPools, params.character_pools);
    const pairingPools = pick(VOCAB.pairingPools, params.pairing_pools);
    return {
      draws: drawThemes(characterPools, pairingPools, params.count, seed),
      bans: VOCAB.bans,
      template: VOCAB.template,
      version: VOCAB.version,
      available: [...characterPools, ...pairingPools].map((p) => ({
        id: p.id,
        name: p.name,
        count: p.available.length,
      })),
    };
  });
  if (draws === null)
    return ctx.fail(
      "BEAD_BUS2_THEME_WORDS_EXHAUSTED",
      `所选角色池或搭配池的可用词不够 ${params.count} 张（同一批不重复）`,
    );
  await ctx.submitChild(WRITE_KEY, TEXTS_GENERATE, { ...themesRequest(draws, template, bans) }, { required: false });
  const child = (await ctx.awaitChildren([WRITE_KEY])).children[WRITE_KEY];
  if (child === undefined) throw new Error(`awaitChildren returned no outcome for ${WRITE_KEY}`);
  if (child.state !== "SUCCEEDED")
    return child.code === TEXT_OUTPUT_INVALID
      ? ctx.fail("BEAD_BUS2_THEME_INVALID", `输出不可用（${TEXT_OUTPUT_INVALID}：截断、拒答或不是 JSON）`)
      : ctx.fail("BEAD_BUS2_THEME_WRITE_FAILED", `${WRITE_KEY} ${child.code}`);
  const result = TextsResult.parse(child.result);
  const checked = await ctx.step("check", async () => checkThemes(draws, result.output));
  if (!checked.ok) return ctx.fail("BEAD_BUS2_THEME_INVALID", checked.reasons.join("\n"));
  const droppedLines = checked.dropped.map(
    (d) => `第 ${d.index + 1} 张（${draws[d.index]?.character} + ${draws[d.index]?.pairing}）：${d.reasons.join("；")}`,
  );
  if (checked.kept.length === 0) return ctx.fail("BEAD_BUS2_THEME_INVALID", droppedLines.join("\n"));
  const batch = { seed, available, bans, version, model: result.model, reasoning_effort: THEME_REASONING };
  return {
    items: checked.kept.map(({ index, theme }) => {
      const draw = draws[index] as ThemeDraw;
      const item = themeItem({
        ...theme,
        kind: draw.kind,
        character_pool: draw.character_pool,
        character: draw.character,
        pairing: draw.pairing,
        text_model: result.model,
        vocab_version: version,
      });
      return { ...item, report: reportFile(themeReport(batch, draw, theme)) };
    }),
  };
}
