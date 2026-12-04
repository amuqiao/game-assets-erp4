// 生成主题（B2-0005 §1.3）：程序按种子抽「题材 + 类型 + 灵感词」（同一批灵感词不重复），一个 `texts.generate` 子 Job 为
// 每个组合写中文名与中英文描述，程序校验结构、长度与同批不重名；不合格带原因修正一次，仍不合格即失败。词与禁令来自
// `vocab-data.ts` 的两个数据文件：只抽没被禁用的词，用户裁定为禁用的画面禁令也写进文案规范（B2-0005 §1.2）。
import { type OrchestrationContext, type ProductionOutput, z } from "@erp4/sdk";
import { SplitMix64 } from "../shared/index.ts";
import { TEXT_OUTPUT_INVALID, TEXTS_GENERATE, TextsResult } from "./art/jobs.ts";
import type { TextsGenerateRequest } from "./art/prompt/types.ts";
import { reportFile } from "./art/report.ts";
import { THEME_TEXT_MAX, THEME_TITLE_MAX, THEME_ZH_MAX, type ThemesGenerateParams } from "./job-schemas.ts";
import { themeItem } from "./theme.ts";
import { type ThemeRound, themeReport } from "./theme-report.ts";
import { THEME_CATEGORIES, THEME_KINDS, type ThemeCategory, type ThemeKind } from "./vocab.ts";
import { type ThemeWord, VOCAB } from "./vocab-data.ts";

/** 写主题的轮数上限：修正 1 次。 */
export const THEME_WRITE_ROUNDS = 2;
/** 写主题子 Job 的调用键：`write_1`、`write_2`。 */
export const writeKey = (round: number): string => `write_${round}`;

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
- Make the themes of one request different from each other.
- If a repair list is given, fix every listed problem and keep the rest.`;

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

/** `texts.generate` 的参数：同一批一次调用；修正轮附上一轮的原因。 */
export function themesRequest(
  draws: readonly ThemeDraw[],
  repair: readonly string[] | null,
  bans: readonly string[],
): TextsGenerateRequest {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(writtenSchema(draws.length)) as Record<string, unknown>;
  return {
    messages: [
      { role: "system", content: themeSystemPrompt(bans) },
      {
        role: "user",
        content: JSON.stringify({
          entries: draws.map((d) => ({ category: d.category, kind: d.kind, word: d.word })),
          ...(repair === null ? {} : { repair }),
        }),
      },
    ],
    output: { kind: "JSON", name: "bead_themes", schema },
    max_output_tokens: 3_000,
    reasoning_effort: THEME_REASONING,
  };
}

const THEME_REASONING = "low";
const PRINTABLE_ASCII = /^[\x20-\x7e]+$/;

/** 校验模型写的主题：结构、条数、长度、英文只用可打印 ASCII、同批名称与英文描述不重复。不合格时逐条中文原因。 */
export function checkThemes(
  draws: readonly ThemeDraw[],
  output: unknown,
):
  | { readonly ok: true; readonly themes: readonly WrittenTheme[] }
  | { readonly ok: false; readonly reasons: string[] } {
  const parsed = writtenSchema(draws.length).safeParse(output);
  if (!parsed.success)
    return {
      ok: false,
      reasons: parsed.error.issues.map((i) => `结构不合：${i.path.map(String).join(".") || "(根)"}：${i.message}`),
    };
  const reasons: string[] = [];
  const themes = parsed.data.themes.map((t) => ({
    title: t.title.trim(),
    subject_zh: t.subject_zh.trim(),
    subject_en: t.subject_en.trim(),
  }));
  themes.forEach((t, i) => {
    const at = `第 ${i + 1} 条（${draws[i]?.word}）`;
    // 写明实际长度，修正轮的模型才知道要删多少。
    if (t.title.length < 1 || t.title.length > THEME_TITLE_MAX)
      reasons.push(`${at} title 现 ${t.title.length} 字，须 1–${THEME_TITLE_MAX} 字`);
    if (t.subject_zh.length < 1 || t.subject_zh.length > THEME_ZH_MAX)
      reasons.push(`${at} subject_zh 现 ${t.subject_zh.length} 字，须 1–${THEME_ZH_MAX} 字`);
    if (t.subject_en.length < 1 || t.subject_en.length > THEME_TEXT_MAX)
      reasons.push(`${at} subject_en 现 ${t.subject_en.length} 字符，须 1–${THEME_TEXT_MAX} 字符`);
    if (!PRINTABLE_ASCII.test(t.subject_en)) reasons.push(`${at} subject_en 只能用可打印 ASCII`);
  });
  for (const field of ["title", "subject_en"] as const) {
    const seen = new Set<string>();
    themes.forEach((t, i) => {
      const key = t[field].toLowerCase();
      if (seen.has(key)) reasons.push(`第 ${i + 1} 条 ${field} 与前面的重复`);
      seen.add(key);
    });
  }
  return reasons.length === 0 ? { ok: true, themes } : { ok: false, reasons };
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
  let repair: readonly string[] | null = null;
  const failures: string[] = [];
  const rounds: ThemeRound[] = [];
  for (let round = 1; round <= THEME_WRITE_ROUNDS; round += 1) {
    const key = writeKey(round);
    await ctx.submitChild(key, TEXTS_GENERATE, { ...themesRequest(draws, repair, bans) }, { required: false });
    const child = (await ctx.awaitChildren([key])).children[key];
    if (child === undefined) throw new Error(`awaitChildren returned no outcome for ${key}`);
    if (child.state !== "SUCCEEDED" && child.code !== TEXT_OUTPUT_INVALID)
      ctx.fail("BEAD_BUS2_THEME_WRITE_FAILED", [...failures, `${key} ${child.code}`].join("\n"));
    const result = child.state === "SUCCEEDED" ? TextsResult.parse(child.result) : null;
    const checked = await ctx.step(`check_${round}`, async () =>
      result === null
        ? { ok: false as const, reasons: [`输出不可用（${TEXT_OUTPUT_INVALID}：截断、拒答或不是 JSON）`] }
        : checkThemes(draws, result.output),
    );
    rounds.push({
      key,
      model: result?.model ?? null,
      reasoning_effort: THEME_REASONING,
      usage: result?.usage ?? null,
      reasons: checked.ok ? [] : checked.reasons,
    });
    if (checked.ok && result !== null) {
      const batch = {
        seed,
        categories: params.categories ?? null,
        kind: params.kind ?? null,
        pool,
        draws,
        bans,
        version,
        rounds,
      };
      return {
        items: checked.themes.map((t, i) => {
          const draw = draws[i] as ThemeDraw;
          const item = themeItem({
            title: t.title,
            subject_zh: t.subject_zh,
            subject_en: t.subject_en,
            kind: draw.kind,
            category: draw.category,
            inspiration: draw.word,
            text_model: result.model,
            vocab_version: version,
          });
          return { ...item, report: reportFile(themeReport(batch, i, t)) };
        }),
      };
    }
    if (!checked.ok) {
      failures.push(`${key}：${checked.reasons.join("；")}`);
      repair = checked.reasons;
    }
  }
  return ctx.fail("BEAD_BUS2_THEME_INVALID", failures.join("\n"));
}
