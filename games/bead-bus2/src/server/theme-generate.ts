// 生成主题（B2-0005 §1.3）：程序按种子抽「题材 + 类型 + 灵感词」（同一批灵感词不重复），一个 `texts.generate` 子 Job 为
// 每个组合写中文名与中英文描述，程序逐条校验，不合格的条过滤掉、不重写（一条不合格不连累同批）；整批结构不对或全部
// 不合格才失败。词与禁令来自
// `vocab-data.ts` 的两个数据文件：只抽没被禁用的词，用户裁定为禁用的画面禁令也写进文案规范（B2-0005 §1.2）。
import { type OrchestrationContext, type ProductionOutput, z } from "@erp4/sdk";
import { SplitMix64 } from "../shared/index.ts";
import { TEXT_OUTPUT_INVALID, TEXTS_GENERATE, TextsResult } from "./art/jobs.ts";
import type { TextsGenerateRequest } from "./art/prompt/types.ts";
import { reportFile } from "./art/report.ts";
import { THEME_TEXT_MAX, THEME_TITLE_MAX, THEME_ZH_MAX, type ThemesGenerateParams } from "./job-schemas.ts";
import { themeItem } from "./theme.ts";
import { themeReport } from "./theme-report.ts";
import { THEME_CATEGORIES, THEME_KINDS, type ThemeCategory, type ThemeKind } from "./vocab.ts";
import { type ThemeWord, VOCAB } from "./vocab-data.ts";

/** 写主题子 Job 的调用键（一批一次）。 */
export const WRITE_KEY = "write";

const CATEGORY_ORDER = Object.keys(THEME_CATEGORIES) as ThemeCategory[];
const KIND_ORDER = Object.keys(THEME_KINDS) as ThemeKind[];

/** 一条主题抽到的组合。 */
export type ThemeDraw = ThemeWord;

/**
 * 按种子抽 `count` 个组合：每条先在仍有词的题材里抽题材（参数指定了就只在指定的里抽），再在该题材仍有词的类型里抽类型
 * （参数指定了就用指定的），最后在「题材 × 类型」的剩余词里抽一个；抽过的词不再抽。词不够即返回 null。
 */
export function drawThemes(
  words: readonly ThemeWord[],
  options: { readonly categories?: readonly ThemeCategory[]; readonly kind?: ThemeKind; readonly count: number },
  seed: number,
): ThemeDraw[] | null {
  const rng = new SplitMix64(BigInt(seed));
  const remaining = [...words];
  const categories = options.categories ?? CATEGORY_ORDER;
  const kinds = options.kind === undefined ? KIND_ORDER : [options.kind];
  const pool = (category: ThemeCategory, kind: ThemeKind) =>
    remaining.filter((w) => w.category === category && w.kind === kind);
  const draws: ThemeDraw[] = [];
  for (let i = 0; i < options.count; i += 1) {
    const openCategories = categories.filter((c) => kinds.some((k) => pool(c, k).length > 0));
    if (openCategories.length === 0) return null;
    const category = openCategories[rng.below(openCategories.length)] as ThemeCategory;
    const openKinds = kinds.filter((k) => pool(category, k).length > 0);
    const kind = openKinds[rng.below(openKinds.length)] as ThemeKind;
    const candidates = pool(category, kind);
    const word = candidates[rng.below(candidates.length)] as ThemeWord;
    remaining.splice(remaining.indexOf(word), 1);
    draws.push(word);
  }
  return draws;
}

const SYSTEM_RULES = `You write themes for bead art pictures. Each picture is drawn by an image model and then turned into
a small bead grid (from 17x18 up to 38x52 beads), so a theme must be a picture people recognize at a glance.

For each entry of the request (a category, a kind and an inspiration word) write one theme, in the same order:
- title: a short Chinese noun phrase naming the picture, at most ${THEME_TITLE_MAX} characters, no size, numbering or quotes.
- subject_zh: one Chinese sentence describing the picture, at most ${THEME_ZH_MAX} characters.
- subject_en: the same description in English, at most ${THEME_TEXT_MAX} characters, plain ASCII, same meaning as subject_zh.
- kind "object": one object with its colors and one or two distinctive features; no background or setting.
- kind "scene": a scene with one clear main subject plus two or three large elements and the ground or sky.
- Build on the inspiration word: turn it into one concrete, specific picture that fits the category.
- Do not describe the time of day, season, weather or mood; those are chosen for each picture later.
- Make the themes of one request different from each other.`;

const SYSTEM_EXAMPLES = `Examples:
{"category":"landscape","kind":"scene","word":"lake"} ->
{"title":"山间湖泊","subject_zh":"高山脚下的蓝色湖泊，草地湖岸上长着松树","subject_en":"a blue lake below tall mountains with pine trees on a grassy shore"}
{"category":"toy","kind":"object","word":"kite"} ->
{"title":"风筝","subject_zh":"红蓝相间的菱形风筝，拖着一串小蝴蝶结尾巴","subject_en":"a red and blue diamond kite with a long tail of small bows"}`;

/** 写主题的 system prompt：有生效的画面禁令时多一条「Never write about」，没有就不写。 */
export const themeSystemPrompt = (bans: readonly string[]): string =>
  [SYSTEM_RULES, ...(bans.length === 0 ? [] : [`- Never write about ${bans.join("; ")}.`]), "", SYSTEM_EXAMPLES].join(
    "\n",
  );

const writtenTheme = z.strictObject({ title: z.string(), subject_zh: z.string(), subject_en: z.string() });
const writtenSchema = (count: number) => z.strictObject({ themes: z.array(writtenTheme).min(count).max(count) });
export type WrittenTheme = z.output<typeof writtenTheme>;

/** `texts.generate` 的参数：同一批一次调用。 */
export function themesRequest(draws: readonly ThemeDraw[], bans: readonly string[]): TextsGenerateRequest {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(writtenSchema(draws.length)) as Record<string, unknown>;
  return {
    messages: [
      { role: "system", content: themeSystemPrompt(bans) },
      {
        role: "user",
        content: JSON.stringify({ entries: draws.map((d) => ({ category: d.category, kind: d.kind, word: d.word })) }),
      },
    ],
    output: { kind: "JSON", name: "bead_themes", schema },
    max_output_tokens: 3_000,
    reasoning_effort: THEME_REASONING,
  };
}

const THEME_REASONING = "low";
const PRINTABLE_ASCII = /^[\x20-\x7e]+$/;
const LATIN = /[A-Za-z]/;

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

/** 这一条的问题（空即合格）：长度、中文里不夹英文字母、英文只用可打印 ASCII。 */
function entryProblems(t: WrittenTheme): string[] {
  const problems: string[] = [];
  if (t.title.length < 1 || t.title.length > THEME_TITLE_MAX)
    problems.push(`名称 ${t.title.length} 字，须 1–${THEME_TITLE_MAX} 字`);
  if (t.subject_zh.length < 1 || t.subject_zh.length > THEME_ZH_MAX)
    problems.push(`中文描述 ${t.subject_zh.length} 字，须 1–${THEME_ZH_MAX} 字`);
  if (t.subject_en.length < 1 || t.subject_en.length > THEME_TEXT_MAX)
    problems.push(`英文描述 ${t.subject_en.length} 个字符，须 1–${THEME_TEXT_MAX} 个`);
  if (LATIN.test(t.title) || LATIN.test(t.subject_zh)) problems.push("中文名或中文描述里夹了英文字母");
  if (!PRINTABLE_ASCII.test(t.subject_en)) problems.push("英文描述只能用英文字符");
  return problems;
}

/**
 * 校验模型写的主题：整批结构与条数不对即不可用（返回 null 与原因）；否则逐条检查，不合格的与跟前面留下的同名或同英文描述
 * （忽略大小写）的过滤掉，留下其余。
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
  const subjects = new Set<string>();
  parsed.data.themes.forEach((raw, index) => {
    const theme = { title: raw.title.trim(), subject_zh: raw.subject_zh.trim(), subject_en: raw.subject_en.trim() };
    const problems = entryProblems(theme);
    if (titles.has(theme.title.toLowerCase())) problems.push("名称与同批前面的重复");
    if (subjects.has(theme.subject_en.toLowerCase())) problems.push("英文描述与同批前面的重复");
    if (problems.length > 0) {
      dropped.push({ index, title: theme.title, reasons: problems });
      return;
    }
    titles.add(theme.title.toLowerCase());
    subjects.add(theme.subject_en.toLowerCase());
    kept.push({ index, theme });
  });
  return { ok: true, kept, dropped };
}

type Params = z.output<typeof ThemesGenerateParams>;

export async function runThemesGenerate(ctx: OrchestrationContext<Params>, params: Params): Promise<ProductionOutput> {
  const seed = params.seed ?? ctx.seed();
  // 抽词与当时的禁令、版本一起进检查点：恢复重跑时不因数据文件改过而变。
  const { draws, bans, version, pool } = await ctx.step("draw", async () => ({
    draws: drawThemes(
      VOCAB.available,
      {
        ...(params.categories === undefined ? {} : { categories: params.categories }),
        ...(params.kind === undefined ? {} : { kind: params.kind }),
        count: params.count,
      },
      seed,
    ),
    bans: VOCAB.bans,
    version: VOCAB.version,
    pool: VOCAB.available.filter(
      (w) =>
        (params.categories === undefined || params.categories.includes(w.category)) &&
        (params.kind === undefined || params.kind === w.kind),
    ).length,
  }));
  if (draws === null)
    return ctx.fail(
      "BEAD_BUS2_THEME_WORDS_EXHAUSTED",
      `所选题材与类型下的灵感词不够 ${params.count} 条（同一批不重复）`,
    );
  await ctx.submitChild(WRITE_KEY, TEXTS_GENERATE, { ...themesRequest(draws, bans) }, { required: false });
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
    (d) => `第 ${d.index + 1} 条（${draws[d.index]?.word}）：${d.reasons.join("；")}`,
  );
  if (checked.kept.length === 0) return ctx.fail("BEAD_BUS2_THEME_INVALID", droppedLines.join("\n"));
  const batch = {
    seed,
    categories: params.categories ?? null,
    kind: params.kind ?? null,
    pool,
    bans,
    version,
    model: result.model,
    reasoning_effort: THEME_REASONING,
  };
  return {
    items: checked.kept.map(({ index, theme }) => {
      const draw = draws[index] as ThemeDraw;
      const item = themeItem({
        ...theme,
        kind: draw.kind,
        category: draw.category,
        inspiration: draw.word,
        text_model: result.model,
        vocab_version: version,
      });
      return { ...item, report: reportFile(themeReport(batch, draw, theme)) };
    }),
  };
}
