// OpenAI 付费单张链路共用的编排（B2-0017 §1–§4）：一个种子一张图。step draw 按种子抽一张卡（`card/`，参数 `card` /
// `pools` 覆盖抽签）→ 一个写故事子 Job（`texts.generate`，给了 `story` 就不写）→ step prompt 校验故事、按链路的模板拼
// 提示词 → 一个 `images.generate` 子 Job → 读证据、还原成网格（step restore）→ 按链路的落件方式评估、报告、落件（默认落成
// 画作，`ARTWORK_LANDING`）。给了已买原图（参数 `evidence`，重放）就不写故事、不买图，免费。多张交给批量（`batch.ts`）。
// 失败码：写故事子 Job 失败 → `BEAD_BUS2_WRITE_FAILED`；故事不合格 → `BEAD_BUS2_WRITE_INVALID`；其后照原来的码。
import { choice, evidenceRef, type OrchestrationContext, type ProductionOutput, type ReportBlock, z } from "@erp4/sdk";
import { decodePng, PngError, type RgbaImage } from "@erp4/sdk/png";
import {
  CARDS,
  type Card,
  cardSeed,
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
import { IMAGES_GENERATE, TEXTS_GENERATE, TextsResult } from "../../jobs.ts";
import { measureReadability, readabilityReport, readableAttribute } from "../../review/readability.ts";
import { ART_SIZES, type ArtSize, artSizeByKey } from "../../sizes.ts";
import {
  type ChainCandidate,
  type ChainInfo,
  finishSingle,
  landingGrid,
  type SingleCommon,
  singleParams,
} from "../kit.ts";
import { gridSentence } from "./grid.ts";

// 加载时校验：每个生图模板的最长可能长度不超过上限，付费前不会因长度失败（B2-0005 §1.5）。
for (const image of ["whole", "sprite", "backdrop"] as const) {
  const grid = Math.max(...ART_SIZES.map((s) => gridSentence(s).length));
  const max = templateMaxLength(CARDS, image, { colors: 2, grid });
  if (max > PROMPT_MAX) throw new Error(`image template ${image} can reach ${max} characters, over ${PROMPT_MAX}`);
}

/** 链路怎么落件：落成哪种产品（`finish`）与不合格时的失败码。 */
export interface Landing {
  readonly notAdmitted: string;
  readonly finish: typeof finishSingle;
}

/** 落成画作：共用评估器（`finishSingle`）。 */
export const ARTWORK_LANDING: Landing = {
  notAdmitted: "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
  finish: finishSingle,
};

/** 花费不明或熔断：失败不可重试（ADR-0019 §4）。 */
const PURCHASE_STOPPERS = new Set(["COST_UNKNOWN", "IMAGE_PURCHASE_HALTED"]);
/** `images.generate` 的结果：证据与实际调用的模型；形状不对是平台违约。 */
const ImagesResult = z.strictObject({ evidence_id: z.string(), model: z.string() });

/** 付费链路共有的旋钮：抽卡覆盖、颜色数、生图质量（批量也收这些，交给每一张）。 */
export const PAID_SHAPE = {
  ...cardShape(),
  colors: z.int().min(6).max(19).optional().meta({
    title: "颜色数",
    description:
      "还原后合并到至多几色（6–19），也写进提示词；不填按种子从数据里该出图的颜色数分布抽（权重取竞品 38×52）",
  }),
  quality: choice({ low: "低（最便宜）", medium: "中", high: "高" })
    .default("low")
    .meta({ title: "生图质量", description: "images.generate 的质量（默认 low，最便宜）" }),
};

/** 只在单张上的重放参数：记下的故事与已买原图（批量不收）。 */
export const REPLAY_SHAPE = {
  story: StoryRecord.optional().meta({
    title: "故事",
    description: "写好的故事（字段名 → 文字）：给了就不调文本模型；重放或比较模板时照抄原 Job 报告里的故事",
  }),
  evidence: evidenceRef().optional().meta({
    title: "已买原图",
    description: "重放：给了就不买图，免费按当前链路重走还原、评估与落件（用原 Job 的种子即原来的卡）",
  }),
};

/** 单张付费链路的参数：尺寸、种子 + 链路旋钮 + 重放参数。 */
export function paidParams<S extends z.core.$ZodLooseShape>(shape: S, sizes?: readonly string[]) {
  return singleParams({ ...shape, ...REPLAY_SHAPE }, sizes);
}

export interface PaidCommon extends SingleCommon {
  readonly evidence?: string | undefined;
  readonly card?: Readonly<Record<string, string | null | undefined>> | undefined;
  readonly pools?: Readonly<Record<string, readonly string[] | undefined>> | undefined;
  readonly story?: Readonly<Record<string, string>> | undefined;
  readonly colors?: number | undefined;
  readonly quality: "low" | "medium" | "high";
}

/** 一张图的还原：候选（或做不了的原因）与报告行。 */
export type RestoreOutcome =
  | { readonly ok: true; readonly candidate: ChainCandidate; readonly notes: Readonly<Record<string, string | number>> }
  | { readonly ok: false; readonly problem: string };

/** 要买的图：提示词与生图背景。 */
export interface ImageAsk {
  readonly prompt: string;
  readonly background: "opaque" | "transparent";
}

/** 抽到的：卡与颜色数（提示词色数 P）。 */
export interface Drafted {
  readonly card: Card;
  readonly colors: number;
}

/** 一条付费链路：身份、用哪个生图模板与背景、还原。 */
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

/** 抽卡：按种子抽一张卡、定颜色数（参数优先）。没有可抽的词抛 `NoWordsError`。 */
export function draftCard<P extends PaidCommon>(spec: PaidChainSpec<P>, params: P, seed: number): Drafted {
  const s = cardSeed(seed);
  return {
    card: drawCard(CARDS, s, { card: params.card, pools: params.pools }),
    colors: imageColors(CARDS, spec.image, s, spec.promptColors(params)),
  };
}

/** 写故事的请求：构图按预设尺寸。 */
export function storyRequestOf<P extends PaidCommon>(
  spec: PaidChainSpec<P>,
  size: ArtSize,
  drafted: Drafted,
): TextsGenerateRequest {
  return storyRequest(CARDS, CARDS.images[spec.image].story, drafted.card, {
    width: size.width,
    height: size.height,
    composition: size.composition === "SUBJECT" ? "transparent" : "filled",
    brief: null,
  });
}

/** 按链路的模板拼提示词。 */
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

/** 一条付费链路的预览：卡、写故事请求；给了故事时再给拼好的提示词（与链路提交的逐字相同）。 */
export interface PaidDraft {
  readonly params: z.ZodType;
  draft(
    input: Readonly<Record<string, unknown>>,
    seed: number,
  ): { drafted: Drafted; request: TextsGenerateRequest; ask: ImageAsk | null };
}

export function paidDraft<P extends PaidCommon>(params: z.ZodType, spec: PaidChainSpec<P>): PaidDraft {
  return {
    params,
    draft(input, seed) {
      const parsed = params.parse({ ...input, seed }) as P;
      const size = artSizeByKey(parsed.size);
      const drafted = draftCard(spec, parsed, seed);
      let ask: ImageAsk | null = null;
      if (parsed.story !== undefined) {
        const checked = checkStory(CARDS, CARDS.images[spec.image].story, parsed.story);
        if (!checked.ok) throw new Error(`story is invalid: ${checked.reasons.join("; ")}`);
        ask = imageAsk(spec, size, checked.fields, drafted.colors);
      }
      return { drafted, request: storyRequestOf(spec, size, drafted), ask };
    },
  };
}

/** 写故事子 Job 的调用键。 */
export const STORY_KEY = "story";
/** 生图子 Job 的调用键。 */
export const IMAGE_KEY = "image";

/** 故事：写成的字段、或没写成的原因（子 Job 失败 / 不合格）。 */
type StoryOutcome =
  | { readonly ok: true; readonly fields: Record<string, string>; readonly model: string | null }
  | { readonly ok: false; readonly failed: boolean; readonly problem: string };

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
      return { ok: true as const, drafted: draftCard(spec, params, seed), version: CARDS.version };
    } catch (error) {
      if (error instanceof NoWordsError) return { ok: false as const, slot: error.slot };
      throw error;
    }
  });
  if (!drawn.ok) return ctx.fail("BEAD_BUS2_NO_WORDS", `签 ${drawn.slot} 没有可抽的词（所选池的词都被禁用了）`);
  const { drafted, version } = drawn;
  const replay = params.evidence !== undefined;
  const story = await writeStory(ctx, spec, params, size, drafted, replay);
  if (story !== null && !story.ok)
    return ctx.fail(story.failed ? "BEAD_BUS2_WRITE_FAILED" : "BEAD_BUS2_WRITE_INVALID", story.problem);
  const ask = await ctx.step("prompt", async () =>
    story === null ? null : imageAsk(spec, size, story.fields, drafted.colors),
  );
  const bought = replay ? { id: params.evidence as string, model: REPLAYED } : await buyImage(ctx, params, size, ask);
  const title = story?.ok ? (story.fields.title as string) : subjectOf(CARDS, drafted.card);
  const outcome = await ctx.step("restore", async (): Promise<RestoreOutcome> => {
    const { content } = await ctx.readEvidence(bought.id);
    try {
      return spec.restore(decodePng(content), size, params, drafted);
    } catch (error) {
      if (!(error instanceof PngError)) throw error;
      return { ok: false, problem: `图片无法读取（${error.code}）：${error.message}` };
    }
  });
  if (!outcome.ok) return ctx.fail(landing.notAdmitted, `原图（${title}）：${outcome.problem}`);
  // 手写故事（给了 story、没给原图也没给卡）记不了卡：卡没参与画面。
  const recordCard = !(params.story !== undefined && !replay && params.card === undefined);
  const candidate: ChainCandidate = {
    ...outcome.candidate,
    title: outcome.candidate.title ?? title,
    attributes: {
      ...outcome.candidate.attributes,
      ...(recordCard ? { card: cardString(drafted.card) } : {}),
    },
  };
  const report = paidReport(spec, { title, drafted, model: bought.model, notes: outcome.notes }, story, ask);
  if (landing !== ARTWORK_LANDING)
    return landing.finish(ctx, spec.chain, params, seed, candidate, [report], { vocab_version: version });
  // 画作落件前做可读性评审（B2-0005 §3.12）：只记读数，不影响准入。
  const subject = subjectOf(CARDS, drafted.card);
  const reading = await measureReadability(ctx, subject, landingGrid(candidate.grid, size));
  return landing.finish(ctx, spec.chain, params, seed, candidate, [report, readabilityReport(subject, reading)], {
    vocab_version: version,
    ...readableAttribute(reading),
  });
}

/** 故事：给了 `story` 就校验它（不调模型）；重放且没给故事时不写（null）；否则一个可选的写故事子 Job。 */
async function writeStory<P extends PaidCommon>(
  ctx: OrchestrationContext<P>,
  spec: PaidChainSpec<P>,
  params: P,
  size: ArtSize,
  drafted: Drafted,
  replay: boolean,
): Promise<StoryOutcome | null> {
  const key = CARDS.images[spec.image].story;
  const check = (output: unknown, model: string | null): StoryOutcome => {
    const checked = checkStory(CARDS, key, output);
    return checked.ok
      ? { ok: true, fields: checked.fields, model }
      : { ok: false, failed: false, problem: `故事不合格：${checked.reasons.join("；")}` };
  };
  if (params.story !== undefined) return check(params.story, null);
  if (replay) return null;
  await ctx.submitChild(STORY_KEY, TEXTS_GENERATE, { ...storyRequestOf(spec, size, drafted) }, { required: false });
  const child = (await ctx.awaitChildren([STORY_KEY])).children[STORY_KEY];
  if (child === undefined) throw new Error(`awaitChildren returned no outcome for ${STORY_KEY}`);
  if (child.state !== "SUCCEEDED") return { ok: false, failed: true, problem: `写故事失败（${child.code}）` };
  const result = TextsResult.parse(child.result);
  return check(result.output, result.model);
}

/** 重放时原图的「生图模型」列：原图是别的 Job 买的。 */
const REPLAYED = "已买原图（重放）";

/** 一个可选的 `images.generate` 子 Job；买不到时按失败码失败（花费不明或熔断不可重试）。 */
async function buyImage<P extends PaidCommon>(
  ctx: OrchestrationContext<P>,
  params: P,
  size: ArtSize,
  ask: ImageAsk | null,
): Promise<{ id: string; model: string }> {
  if (ask === null) throw new Error("an image is bought only with a prompt");
  await ctx.submitChild(
    IMAGE_KEY,
    IMAGES_GENERATE,
    { prompt: ask.prompt, size: size.canvas, quality: params.quality, background: ask.background },
    { required: false },
  );
  const child = (await ctx.awaitChildren([IMAGE_KEY])).children[IMAGE_KEY];
  if (child === undefined) throw new Error(`awaitChildren returned no outcome for ${IMAGE_KEY}`);
  if (child.state !== "SUCCEEDED")
    return ctx.fail(
      PURCHASE_STOPPERS.has(child.code) ? "IMAGE_PURCHASE_HALTED" : "BEAD_BUS2_NO_CANDIDATE",
      `生图失败（${child.code}）`,
    );
  const { evidence_id, model } = ImagesResult.parse(child.result);
  return { id: evidence_id, model };
}

/** 链路自己的报告块：卡与故事、模型、还原读数与提示词。 */
function paidReport<P extends PaidCommon>(
  spec: PaidChainSpec<P>,
  built: {
    readonly title: string;
    readonly drafted: Drafted;
    readonly model: string;
    readonly notes: Readonly<Record<string, string | number>>;
  },
  story: StoryOutcome | null,
  ask: ImageAsk | null,
): ReportBlock {
  const storyLine =
    story?.ok === true
      ? [`${story.model === null ? "给定" : story.model}：${JSON.stringify(story.fields)}`]
      : ["重放，未写故事"];
  return {
    kind: "SECTION",
    title: "抽卡、写故事、生图与还原",
    summary: `${built.title}；${cardString(built.drafted.card)}`.slice(0, 200),
    collapsed: true,
    blocks: [
      {
        kind: "TABLE",
        title: "还原",
        columns: [
          { key: "title", label: "名称" },
          { key: "card", label: "卡" },
          { key: "model", label: "生图模型" },
          { key: "colors", label: "颜色数" },
          ...spec.noteColumns,
        ],
        rows: [
          {
            title: built.title,
            card: cardString(built.drafted.card),
            model: built.model,
            colors: built.drafted.colors,
            ...built.notes,
          },
        ],
      },
      { kind: "LIST", title: "故事", entries: storyLine },
      ...(ask === null ? [] : [{ kind: "LIST" as const, title: "提示词", entries: [ask.prompt] }]),
    ],
  };
}
