// OpenAI 付费链路共用的编排（B2-0017 §1–§4）：step draw 按每张候选的子种子抽一张卡（`card/`，参数 `card` / `pools` 覆盖
// 抽签）→ 每张候选一个可选的写故事子 Job（`texts.generate`，给了 `stories` 就不写）→ step prompt 校验故事、按链路的模板
// 拼提示词 → 每个候选一个可选的 `images.generate` 子 Job → 读证据、还原成网格（step restore）→ 按链路的落件方式评估、
// 挑选、报告、落件（默认落成画作，`ARTWORK_LANDING`）。给了已买原图（参数 `evidence`，重放）就不写故事、不买图：第 n
// 张原图配第 n 张卡，其余照常，免费。失败码按序取第一条成立的：有候选落件即成功；否则有写故事子 Job 失败 →
// `BEAD_BUS2_WRITE_FAILED`；否则故事都不合格 → `BEAD_BUS2_WRITE_INVALID`；否则照原来的码。
import { choice, evidenceRef, type OrchestrationContext, type ProductionOutput, type ReportBlock, z } from "@erp4/sdk";
import { decodePng, PngError, type RgbaImage } from "@erp4/sdk/png";
import {
  CARDS,
  type Card,
  candidateSeeds,
  cardShape,
  cardString,
  checkStory,
  drawCard,
  type ImageKey,
  imageColors,
  imagePrompt,
  NoWordsError,
  PROMPT_MAX,
  StoryRecord,
  storyRequest,
  subjectOf,
  type TextsGenerateRequest,
  templateMaxLength,
} from "../../../card/index.ts";
import { candidateKeys, IMAGES_GENERATE, TEXTS_GENERATE, TextsResult } from "../../jobs.ts";
import { ART_SIZES, type ArtSize, artSizeByKey } from "../../sizes.ts";
import { type ChainCandidate, type ChainCommon, type ChainInfo, chainParams, finishChain } from "../kit.ts";
import { gridSentence } from "./grid.ts";

// 加载时校验：每个生图模板的最长可能长度不超过上限，付费前不会因长度失败（B2-0005 §1.5）。
for (const image of ["whole", "sprite", "backdrop"] as const) {
  const grid = Math.max(...ART_SIZES.map((s) => gridSentence(s).length));
  const max = templateMaxLength(CARDS, image, { colors: 2, grid });
  if (max > PROMPT_MAX) throw new Error(`image template ${image} can reach ${max} characters, over ${PROMPT_MAX}`);
}

/** 链路怎么落件：落成哪种产品（`finish`）与都不合格时的失败码。 */
export interface Landing {
  readonly notAdmitted: string;
  readonly finish: typeof finishChain;
}

/** 落成画作：共用评估器与选择器（`finishChain`）。 */
export const ARTWORK_LANDING: Landing = {
  notAdmitted: "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
  finish: finishChain,
};

/** 花费不明或熔断：之后不再买，失败不可重试（ADR-0019 §4，同插画链路）。 */
const PURCHASE_STOPPERS = new Set(["COST_UNKNOWN", "IMAGE_PURCHASE_HALTED"]);
/** `images.generate` 的结果：证据与实际调用的模型；形状不对是平台违约。 */
const ImagesResult = z.strictObject({ evidence_id: z.string(), model: z.string() });

/** 付费链路共有的旋钮：抽卡覆盖、记下的故事、颜色数、生图质量。 */
export const PAID_SHAPE = {
  ...cardShape(),
  stories: z.array(StoryRecord).min(1).optional().meta({
    title: "故事",
    description:
      "每张候选一份写好的故事（字段名 → 文字，张数等于候选数）：给了就不调文本模型；重放或比较模板时照抄原 Job 报告里的故事",
  }),
  colors: z.int().min(6).max(19).optional().meta({
    title: "颜色数",
    description:
      "还原后合并到至多几色（6–19），也写进提示词；不填每张按子种子从数据里该出图的颜色数分布抽（权重取竞品 38×52）",
  }),
  quality: choice({ low: "低（最便宜）", medium: "中", high: "高" })
    .default("low")
    .meta({ title: "生图质量", description: "images.generate 的质量（默认 low，最便宜）" }),
};

/**
 * 付费链路的参数：链路共用参数 + 链路旋钮 + 已买原图 `evidence`（重放：给了就不买图，张数须等于候选数，第 n 张配第 n
 * 张卡；用原 Job 的种子即原来的卡）。
 */
export function paidParams<S extends z.core.$ZodLooseShape>(
  shape: S,
  limits: Parameters<typeof chainParams>[1],
  sizes?: readonly string[],
) {
  return chainParams(
    {
      ...shape,
      evidence: z.array(evidenceRef()).min(1).max(limits.candidates.max).optional().meta({
        title: "已买原图",
        description:
          "重放：给了就不买图，免费按当前链路重走还原、评估与落件；张数须等于候选数，第 n 张配第 n 张卡（用原 Job 的种子即原来的卡）",
      }),
    },
    limits,
    sizes,
  ).superRefine((raw, issue) => {
    const p = raw as unknown as PaidCommon;
    if (p.evidence !== undefined && p.evidence.length !== p.candidates)
      issue.addIssue({
        code: "custom",
        path: ["evidence"],
        message: `已买原图 ${p.evidence.length} 张，候选数是 ${p.candidates}：两者须相等`,
      });
    if (p.stories !== undefined && p.stories.length !== p.candidates)
      issue.addIssue({
        code: "custom",
        path: ["stories"],
        message: `故事 ${p.stories.length} 份，候选数是 ${p.candidates}：两者须相等`,
      });
  });
}

export interface PaidCommon extends ChainCommon {
  readonly evidence?: string[] | undefined;
  readonly card?: Readonly<Record<string, string | null | undefined>> | undefined;
  readonly pools?: Readonly<Record<string, readonly string[] | undefined>> | undefined;
  readonly stories?: readonly Readonly<Record<string, string>>[] | undefined;
  readonly colors?: number | undefined;
  readonly quality: "low" | "medium" | "high";
}

/** 一张图的还原：候选（或做不了的原因）与报告行。 */
export type RestoreOutcome =
  | { readonly ok: true; readonly candidate: ChainCandidate; readonly notes: Readonly<Record<string, string | number>> }
  | { readonly ok: false; readonly problem: string };

/** 一张候选要买的图：提示词与生图背景。 */
export interface ImageAsk {
  readonly prompt: string;
  readonly background: "opaque" | "transparent";
}

/** 一张候选抽到的：卡与颜色数（提示词色数 P）。 */
export interface Drafted {
  readonly card: Card;
  readonly colors: number;
}

/** 一条付费链路：身份、用哪个生图模板与背景、还原（调用键 `candidate_<n>`）。 */
export interface PaidChainSpec<P extends PaidCommon> {
  readonly chain: ChainInfo;
  readonly image: ImageKey;
  readonly background: "opaque" | "transparent";
  /** 参数里写进提示词的颜色数；undefined 即按数据（该出图的固定值或分布）。 */
  promptColors(params: P): number | undefined;
  restore(image: RgbaImage, size: ArtSize, params: P, drafted: Drafted): RestoreOutcome;
  /** 报告「还原」表里链路自己的列（键 → 列名）。 */
  readonly noteColumns: readonly { readonly key: string; readonly label: string }[];
  /** 不给即落成画作。 */
  readonly landing?: Landing;
}

/** 抽卡：第 n 张候选按第 n 个子种子抽卡、定颜色数（参数优先）。没有可抽的词抛 `NoWordsError`。 */
export function draftCards<P extends PaidCommon>(spec: PaidChainSpec<P>, params: P, seed: number): Drafted[] {
  return candidateSeeds(seed, params.candidates).map((s) => ({
    card: drawCard(CARDS, s, { card: params.card, pools: params.pools }),
    colors: imageColors(CARDS, spec.image, s, spec.promptColors(params)),
  }));
}

/** 写故事的请求（每张候选一份）：构图按预设尺寸。 */
export function storyRequests<P extends PaidCommon>(
  spec: PaidChainSpec<P>,
  size: ArtSize,
  drafted: readonly Drafted[],
): TextsGenerateRequest[] {
  const story = CARDS.images[spec.image].story;
  const vars = {
    width: size.width,
    height: size.height,
    composition: size.composition === "SUBJECT" ? ("transparent" as const) : ("filled" as const),
    brief: null,
  };
  return drafted.map((d) => storyRequest(CARDS, story, d.card, vars));
}

/** 按链路的模板拼一张候选的提示词。 */
export function imageAsk<P extends PaidCommon>(
  spec: PaidChainSpec<P>,
  size: ArtSize,
  story: Readonly<Record<string, string>>,
  colors: number,
): ImageAsk {
  return {
    prompt: imagePrompt(CARDS, spec.image, story, { colors, grid: gridSentence(size) }),
    background: spec.background,
  };
}

/** 一条付费链路的预览：每张候选的卡、写故事请求；给了故事时再给拼好的提示词（与链路提交的逐字相同）。 */
export interface PaidDraft {
  readonly params: z.ZodType;
  draft(
    input: Readonly<Record<string, unknown>>,
    seed: number,
  ): { drafted: Drafted[]; requests: TextsGenerateRequest[]; asks: ImageAsk[] | null };
}

export function paidDraft<P extends PaidCommon>(params: z.ZodType, spec: PaidChainSpec<P>): PaidDraft {
  return {
    params,
    draft(input, seed) {
      const parsed = params.parse({ ...input, seed }) as P;
      const size = artSizeByKey(parsed.size);
      const drafted = draftCards(spec, parsed, seed);
      const asks =
        parsed.stories === undefined
          ? null
          : parsed.stories.map((story, i) => {
              const checked = checkStory(CARDS, CARDS.images[spec.image].story, story);
              if (!checked.ok) throw new Error(`story ${i + 1} is invalid: ${checked.reasons.join("; ")}`);
              return imageAsk(spec, size, checked.fields, (drafted[i] as Drafted).colors);
            });
      return { drafted, requests: storyRequests(spec, size, drafted), asks };
    },
  };
}

/** 写故事子 Job 的调用键：`story_1` … `story_<n>`。 */
export const storyKeys = (n: number): string[] => Array.from({ length: n }, (_, i) => `story_${i + 1}`);

/** 一张候选的故事：写成的字段、或没写成的原因（子 Job 失败 / 不合格）。 */
type StoryOutcome =
  | { readonly ok: true; readonly fields: Record<string, string>; readonly model: string | null }
  | { readonly ok: false; readonly failed: boolean; readonly problem: string };

interface Built {
  readonly index: number;
  readonly drafted: Drafted;
  readonly title: string;
  readonly model: string;
  readonly outcome: RestoreOutcome;
}

export async function runPaidChain<P extends PaidCommon>(
  ctx: OrchestrationContext<P>,
  params: P,
  spec: PaidChainSpec<P>,
): Promise<ProductionOutput> {
  const landing = spec.landing ?? ARTWORK_LANDING;
  const size = artSizeByKey(params.size);
  const seed = params.seed ?? ctx.seed();
  const drawn = await ctx.step("draw", async () => {
    try {
      return { ok: true as const, drafted: draftCards(spec, params, seed), version: CARDS.version };
    } catch (error) {
      if (error instanceof NoWordsError) return { ok: false as const, slot: error.slot };
      throw error;
    }
  });
  if (!drawn.ok) return ctx.fail("BEAD_BUS2_NO_WORDS", `签 ${drawn.slot} 没有可抽的词（所选池的词都被禁用了）`);
  const { drafted, version } = drawn;
  const replay = params.evidence !== undefined;
  const stories = await writeStories(ctx, spec, params, size, drafted, replay);
  const storyFailed = stories.some((s) => s !== null && !s.ok && s.failed);
  // 有候选落件之前的失败：有写故事子 Job 失败时改报 WRITE_FAILED（重试只重跑失败的写故事）。
  const fail = (code: string, detail: string): never =>
    ctx.fail(storyFailed && code !== "IMAGE_PURCHASE_HALTED" ? "BEAD_BUS2_WRITE_FAILED" : code, detail);
  const storyLost = stories.flatMap((s, i) => (s && !s.ok ? [`故事 ${i + 1}：${s.problem}`] : []));
  const asks = await ctx.step("prompt", async () =>
    stories.map((s, i) => (s?.ok ? imageAsk(spec, size, s.fields, (drafted[i] as Drafted).colors) : null)),
  );
  if (!replay && asks.every((a) => a === null))
    return ctx.fail(storyFailed ? "BEAD_BUS2_WRITE_FAILED" : "BEAD_BUS2_WRITE_INVALID", storyLost.join("\n"));
  const { bought, failures } = replay
    ? { bought: (params.evidence ?? []).map((id, index) => ({ index, id, model: REPLAYED })), failures: [] }
    : await buyImages(ctx, params, size, asks);
  if (bought.length === 0) {
    const detail = [...storyLost, ...failures].join("；");
    if (failures.some((f) => PURCHASE_STOPPERS.has(f.split(" ")[1] as string))) fail("IMAGE_PURCHASE_HALTED", detail);
    fail("BEAD_BUS2_NO_CANDIDATE", detail);
  }
  const titleOf = (index: number) => {
    const s = stories[index];
    return s?.ok ? (s.fields.title as string) : subjectOf(CARDS, (drafted[index] as Drafted).card);
  };
  const built = await ctx.step("restore", async () => {
    const out: Built[] = [];
    for (const { index, id, model } of bought) {
      const d = drafted[index] as Drafted;
      const { content } = await ctx.readEvidence(id);
      let outcome: RestoreOutcome;
      try {
        outcome = spec.restore(decodePng(content), size, params, d);
      } catch (error) {
        if (!(error instanceof PngError)) throw error;
        outcome = { ok: false, problem: `图片无法读取（${error.code}）：${error.message}` };
      }
      out.push({ index, drafted: d, title: titleOf(index), model, outcome });
    }
    return out;
  });
  const usable = built.filter((b): b is Built & { outcome: { ok: true } } => b.outcome.ok);
  const unusable = built.filter((b) => !b.outcome.ok);
  const lost = [
    ...storyLost,
    ...failures.map((f) => `生图失败：${f}`),
    ...unusable.map((b) => `原图 ${b.index + 1}（${b.title}）：${(b.outcome as { problem: string }).problem}`),
  ];
  if (usable.length === 0) return fail(landing.notAdmitted, lost.join("\n"));
  // 手写故事（给了 stories、没给原图也没给卡）记不了卡：卡没参与画面。
  const recordCard = !(params.stories !== undefined && !replay && params.card === undefined);
  const candidates = usable.map((b) => ({
    ...b.outcome.candidate,
    title: b.outcome.candidate.title ?? b.title,
    attributes: {
      ...b.outcome.candidate.attributes,
      ...(recordCard ? { card: cardString(b.drafted.card) } : {}),
    },
  }));
  return landing.finish(ctx, spec.chain, params, seed, candidates, [paidReport(spec, built, stories, asks, lost)], {
    vocab_version: version,
  });
}

/**
 * 每张候选的故事：给了 `stories` 就校验它（不调模型）；重放且没给故事时不写（null）；否则每张一个可选的写故事子 Job。
 */
async function writeStories<P extends PaidCommon>(
  ctx: OrchestrationContext<P>,
  spec: PaidChainSpec<P>,
  params: P,
  size: ArtSize,
  drafted: readonly Drafted[],
  replay: boolean,
): Promise<(StoryOutcome | null)[]> {
  const key = CARDS.images[spec.image].story;
  const check = (output: unknown, model: string | null): StoryOutcome => {
    const checked = checkStory(CARDS, key, output);
    return checked.ok
      ? { ok: true, fields: checked.fields, model }
      : { ok: false, failed: false, problem: `不合格：${checked.reasons.join("；")}` };
  };
  if (params.stories !== undefined) return params.stories.map((s) => check(s, null));
  if (replay) return drafted.map(() => null);
  const requests = storyRequests(spec, size, drafted);
  const keys = storyKeys(drafted.length);
  for (const [i, k] of keys.entries())
    await ctx.submitChild(k, TEXTS_GENERATE, { ...(requests[i] as TextsGenerateRequest) }, { required: false });
  const { children } = await ctx.awaitChildren(keys);
  return keys.map((k) => {
    const child = children[k];
    if (child === undefined) throw new Error(`awaitChildren returned no outcome for ${k}`);
    if (child.state !== "SUCCEEDED") return { ok: false, failed: true, problem: `写故事失败（${child.code}）` };
    const result = TextsResult.parse(child.result);
    return check(result.output, result.model);
  });
}

/** 重放时原图的「生图模型」列：原图是别的 Job 买的。 */
const REPLAYED = "已买原图（重放）";

/** 有提示词的候选各一个可选的 `images.generate` 子 Job（调用键 `candidate_<n>`）；买到的与失败的分开。 */
async function buyImages<P extends PaidCommon>(
  ctx: OrchestrationContext<P>,
  params: P,
  size: ArtSize,
  asks: readonly (ImageAsk | null)[],
): Promise<{ bought: { index: number; id: string; model: string }[]; failures: string[] }> {
  const all = candidateKeys(params.candidates);
  const wanted = all.flatMap((key, index) => (asks[index] === null ? [] : [{ key, index }]));
  for (const { key, index } of wanted) {
    const ask = asks[index] as ImageAsk;
    await ctx.submitChild(
      key,
      IMAGES_GENERATE,
      { prompt: ask.prompt, size: size.canvas, quality: params.quality, background: ask.background },
      { required: false },
    );
  }
  const { children } = await ctx.awaitChildren(wanted.map((w) => w.key));
  const bought: { index: number; id: string; model: string }[] = [];
  const failures: string[] = [];
  for (const { key, index } of wanted) {
    const child = children[key];
    if (child === undefined) throw new Error(`awaitChildren returned no outcome for ${key}`);
    if (child.state === "SUCCEEDED") {
      const { evidence_id, model } = ImagesResult.parse(child.result);
      bought.push({ index, id: evidence_id, model });
    } else failures.push(`${key} ${child.code}`);
  }
  return { bought, failures };
}

/** 链路自己的报告块：每张候选的卡与故事、模型、还原读数与提示词；没写成、买不到或还原不了的写明原因。 */
function paidReport<P extends PaidCommon>(
  spec: PaidChainSpec<P>,
  built: readonly Built[],
  stories: readonly (StoryOutcome | null)[],
  asks: readonly (ImageAsk | null)[],
  lost: readonly string[],
): ReportBlock {
  const storyLines = stories.flatMap((s, i) =>
    s?.ok ? [`候选 ${i + 1}${s.model === null ? "（给定）" : `（${s.model}）`}：${JSON.stringify(s.fields)}`] : [],
  );
  return {
    kind: "SECTION",
    title: "抽卡、写故事、生图与还原",
    summary: `原图 ${built.length} 张可读，${built.filter((b) => b.outcome.ok).length} 张还原成候选`,
    collapsed: true,
    blocks: [
      {
        kind: "TABLE",
        title: "还原",
        columns: [
          { key: "n", label: "原图" },
          { key: "title", label: "名称" },
          { key: "card", label: "卡" },
          { key: "model", label: "生图模型" },
          { key: "colors", label: "颜色数" },
          ...spec.noteColumns,
        ],
        rows: built
          .filter((b) => b.outcome.ok)
          .map((b) => ({
            n: b.index + 1,
            title: b.title,
            card: cardString(b.drafted.card),
            model: b.model,
            colors: b.drafted.colors,
            ...(b.outcome as { notes: Record<string, string | number> }).notes,
          })),
      },
      ...(lost.length === 0 ? [] : [{ kind: "LIST" as const, title: "未成候选", entries: [...lost] }]),
      ...(storyLines.length === 0 ? [] : [{ kind: "LIST" as const, title: "故事", entries: storyLines }]),
      {
        kind: "LIST",
        title: "提示词",
        entries: asks.flatMap((a, i) => (a === null ? [] : [`候选 ${i + 1}：${a.prompt}`])),
      },
    ],
  };
}
