// OpenAI 付费单张链路共用的编排（B2-0017 §1–§4）：一个种子一张图。step draw 按种子抽一张卡（`card/`，参数 `card` /
// `pools` 覆盖抽签）→ 一个写故事子 Job（`texts.generate`，给了 `story` 就不写）→ step prompt 校验故事、按链路的模板拼
// 提示词 → 一个 `images.generate` 子 Job → 读证据、还原成网格（step restore）→ 按链路的落件方式评估、报告、落件（默认落成
// 画作，`ARTWORK_LANDING`）。给了已买原图（参数 `evidence`，重放）就不写故事、不买图，免费。多张交给批量（`batch.ts`）。
// 失败码：写故事子 Job 失败 → `PIXEL_BUS_WRITE_FAILED`；故事不合格 → `PIXEL_BUS_WRITE_INVALID`；其后照原来的码。

import {
  choice,
  defineJob,
  evidenceRef,
  type OrchestrationContext,
  type ProductionOutput,
  type ReportBlock,
  z,
} from "@erp4/sdk";
import { decodePng, PngError, type RgbaImage } from "@erp4/sdk/png";
import { JOB_NAMESPACE } from "../../../../shared/game.ts";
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
  storyRecord,
  storyRequest,
  subjectOf,
  type TextsGenerateRequest,
  templateMaxLength,
} from "../../../card/index.ts";
import type { Grid } from "../../image.ts";
import { IMAGES_GENERATE, TEXTS_GENERATE, TextsResult } from "../../jobs.ts";
import { type ConclusionRow, step } from "../../report-parts.ts";
import {
  IMAGES_MATCH,
  measureReadability,
  readabilityRow,
  readabilityStep,
  readableAttribute,
} from "../../review/readability.ts";
import { ART_SIZES, type ArtSize, artSizeByKey } from "../../sizes.ts";
import {
  type ChainCandidate,
  type ChainInfo,
  finishSingle,
  landingGrid,
  type SingleCommon,
  singleParams,
} from "../kit.ts";
import { paidBatch } from "./batch.ts";
import { gridSentence } from "./grid.ts";

// 加载时校验：每个生图模板的最长可能长度不超过上限，付费前不会因长度失败（B2-0005 §1.5）。
for (const image of ["whole", "sprite", "backdrop"] as const) {
  const grid = Math.max(...ART_SIZES.map((s) => gridSentence(s, image).length));
  const max = templateMaxLength(CARDS, image, { colors: 2, grid });
  if (max > PROMPT_MAX) throw new Error(`image template ${image} can reach ${max} characters, over ${PROMPT_MAX}`);
}

/** 落件前的评审：要提交的子 Job 类型、评审本身（报告块与只记录的属性）。 */
export interface Review {
  readonly childTypes: readonly string[];
  run(
    ctx: Pick<OrchestrationContext<unknown>, "submitChild" | "awaitChildren">,
    subject: string,
    grid: Grid,
  ): Promise<{
    readonly row: ConclusionRow;
    readonly step: ReportBlock;
    readonly attributes: Readonly<Record<string, string>>;
  }>;
}

/** 链路怎么落件：落成哪种产品（`finish`）、不合格时的失败码与可选的落件前评审。 */
export interface Landing {
  readonly product: string;
  readonly notAdmitted: string;
  readonly finish: typeof finishSingle;
  readonly review?: Review;
}

/** 可读性评审（B2-0005 §5.1）：本机 CLIP 认不认得出卡上的题材，只记读数，不影响准入。 */
const READABILITY_REVIEW: Review = {
  childTypes: [IMAGES_MATCH],
  async run(ctx, subject, grid) {
    const reading = await measureReadability(ctx, subject, grid);
    return {
      row: readabilityRow(subject, reading),
      step: readabilityStep(subject, reading),
      attributes: readableAttribute(reading),
    };
  },
};

/** 落成画作：共用评估器（`finishSingle`），落件前做可读性评审。 */
export const ARTWORK_LANDING: Landing = {
  product: "artwork",
  notAdmitted: "PIXEL_BUS_ARTWORK_NOT_ADMITTED",
  finish: finishSingle,
  review: READABILITY_REVIEW,
};

/** 花费不明或熔断：失败不可重试（ADR-0019 §4）。 */
const PURCHASE_STOPPERS = new Set(["COST_UNKNOWN", "IMAGE_PURCHASE_HALTED"]);
/** `images.generate` 的结果：证据与实际调用的模型；形状不对是平台违约。 */
const ImagesResult = z.strictObject({ evidence_id: z.string(), model: z.string() });

/** 只描述可见的典型路径。手填故事时，直接用输入拼提示词。 */
function generationExamples(image: ImageKey, landing: Landing) {
  const params = { size: "s38x52", seed: 7, quality: "low" };
  const finish = [
    { source: "step:prompt", target: `child:${IMAGES_GENERATE}` },
    { source: `child:${IMAGES_GENERATE}`, target: "step:restore" },
    ...(landing.review?.childTypes ?? []).map((type) => ({ source: "step:restore", target: `child:${type}` })),
  ];
  const standard = {
    title: "自动生成描述",
    params,
    diagram: {
      edges: [
        { source: "step:draw", target: `child:${TEXTS_GENERATE}` },
        { source: `child:${TEXTS_GENERATE}`, target: "step:prompt" },
        ...finish,
      ],
    },
  };
  if (image !== "whole") return [standard];
  return [
    standard,
    {
      title: "手填画面描述",
      params: {
        ...params,
        story: {
          title: "雪地邮差",
          subject: "a red panda carrying a yellow mailbag",
          background: "snowy fir trees and a blue mailbox",
          story_zh: "小熊猫冒着雪把信送到山顶。",
        },
      },
      diagram: { edges: [{ source: "step:draw", target: "step:prompt" }, ...finish] },
    },
  ];
}

/** 付费链路共有的旋钮：抽卡覆盖、颜色数、生图质量（批量也收这些，交给每一张）。 */
export const PAID_SHAPE = {
  ...cardShape(),
  colors: z.int().min(6).max(19).optional().meta({
    title: "颜色上限",
    description: "可填 6–19，实际色数受画作尺寸限制。留空时自动选择。",
  }),
  quality: choice({ low: "低（最便宜）", medium: "中", high: "高" })
    .default("low")
    .meta({ title: "生成质量", description: "选择图片生成质量，质量越高费用通常越高" }),
};

/** 只在单张上的重放参数：记下的故事与已买原图（批量不收）。 */
function replayShape(image: ImageKey) {
  return {
    story: storyRecord(CARDS.images[image].story).optional().meta({
      title: "画面描述",
      description: "填写名称、主体、背景和小故事，直接按描述生成；复用原图时可填写当时的描述",
      "x-parameter-role": "ART_STORY",
    }),
    evidence: evidenceRef().optional().meta({
      title: "复用原图",
      "x-parameter-role": "REPLAY_EVIDENCE",
      description: "用已有原图重新还原和评估，不再生成图片。要复现原来的内容，请保留当时的种子和描述。",
    }),
  };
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

/** 一条付费链路：身份与 Job 说明、旋钮与尺寸、用哪个生图模板与背景、还原、落件方式与批量的偏好。 */
export interface PaidChainSpec<P extends PaidCommon> {
  readonly chain: ChainInfo;
  /** 单张 Job 的说明。 */
  readonly description: string;
  /** 链路自己的旋钮（单张与批量共用）与支持的尺寸。 */
  readonly shape: z.core.$ZodLooseShape;
  readonly sizes: readonly string[];
  /** 批量排名用的偏好与报告里的件名（如「画作」）。 */
  readonly preference: string;
  readonly what: string;
  readonly image: ImageKey;
  readonly background: "opaque" | "transparent";
  /** 参数里写进提示词的颜色数；undefined 即按数据（该出图的固定值或分布）。 */
  promptColors(params: P): number | undefined;
  restore(image: RgbaImage, size: ArtSize, params: P, drafted: Drafted): RestoreOutcome;
  /** 报告「还原」表里链路自己的列（键 → 列名）。 */
  readonly noteColumns: readonly { readonly key: string; readonly label: string }[];
  readonly landing: Landing;
}

/** 抽卡：按种子抽一张卡、定颜色数（参数优先）。没有可抽的词抛 `NoWordsError`。 */
export function draftCard<P extends PaidCommon>(spec: PaidChainSpec<P>, params: P, seed: number): Drafted {
  const s = cardSeed(seed);
  return {
    card: drawCard(CARDS, s, { card: params.card, pools: params.pools }),
    colors: Math.min(
      artSizeByKey(params.size).colors.max,
      imageColors(CARDS, spec.image, s, spec.promptColors(params)),
    ),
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
    prompt: imagePrompt(CARDS, spec.image, story, { colors, grid: gridSentence(size, spec.image) }),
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
/** 付费链路的步骤（单张）。 */
const PAID_STEPS = [
  { key: "draw", title: "抽卡" },
  { key: "prompt", title: "拼提示词" },
  { key: "restore", title: "还原成网格" },
];
/** 付费链路抽卡与写故事的失败码；落件方式再加自己的不合格码。 */
export const PAID_ERRORS = [
  "PIXEL_BUS_NO_CANDIDATE",
  "PIXEL_BUS_NO_WORDS",
  "PIXEL_BUS_WRITE_FAILED",
  "PIXEL_BUS_WRITE_INVALID",
] as const;
/** 生图子 Job 的调用键。 */
export const IMAGE_KEY = "image";

/** 故事：写成的字段、或没写成的原因（子 Job 失败 / 不合格）。 */
export type StoryOutcome =
  | { readonly ok: true; readonly fields: Record<string, string>; readonly model: string | null }
  | { readonly ok: false; readonly failed: boolean; readonly problem: string };

export async function runPaidChain<P extends PaidCommon>(
  ctx: OrchestrationContext<P>,
  params: P,
  spec: PaidChainSpec<P>,
): Promise<ProductionOutput> {
  const { landing } = spec;
  const size = artSizeByKey(params.size);
  const seed = params.seed ?? ctx.seed();
  const drafted = await drawStep(ctx, () => draftCard(spec, params, seed));
  const version = CARDS.version;
  const replay = params.evidence !== undefined;
  const story = await writeStory(ctx, CARDS.images[spec.image].story, params.story, replay, () =>
    storyRequestOf(spec, size, drafted),
  );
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
  // 手写故事未指定卡时，首购和回放均不得把随机签记成原图题材。
  const recordCard = !(params.story !== undefined && params.card === undefined);
  const candidate: ChainCandidate = {
    ...outcome.candidate,
    title: outcome.candidate.title ?? title,
    attributes: {
      ...outcome.candidate.attributes,
      ...(recordCard ? { card: cardString(drafted.card) } : {}),
    },
  };
  const before = paidSteps(spec, { title, recordCard, drafted, model: bought.model, outcome }, story, ask);
  // 手写故事没有给题材签时，随机抽到的题材和图无关，不应用它做图文核验。
  const subject =
    story && params.story !== undefined && !params.card?.subject
      ? (story.fields.subject as string)
      : subjectOf(CARDS, drafted.card);
  const reviewed =
    landing.review === undefined ? null : await landing.review.run(ctx, subject, landingGrid(candidate.grid, size));
  return landing.finish(
    ctx,
    spec.chain,
    params,
    seed,
    candidate,
    { before, rows: reviewed === null ? [] : [reviewed.row], after: reviewed === null ? [] : [reviewed.step] },
    {
      vocab_version: version,
      ...reviewed?.attributes,
    },
  );
}

/** step draw：抽卡；没有可抽的词以 `PIXEL_BUS_NO_WORDS` 失败。 */
export async function drawStep<T>(
  ctx: Pick<OrchestrationContext<unknown>, "step" | "fail">,
  draw: () => T,
): Promise<T> {
  const drawn = await ctx.step("draw", async () => {
    try {
      return { ok: true as const, value: draw() };
    } catch (error) {
      if (error instanceof NoWordsError) return { ok: false as const, slot: error.slot };
      throw error;
    }
  });
  if (!drawn.ok) return ctx.fail("PIXEL_BUS_NO_WORDS", `签 ${drawn.slot} 没有可抽的词（所选池的词都被禁用了）`);
  return drawn.value as T;
}

/**
 * 故事：给了故事（`given`）就校验它（不调模型）；不用写（`skip`，如重放）且没给时为 null；否则一个可选的写故事子 Job。
 * 写故事子 Job 失败以 `PIXEL_BUS_WRITE_FAILED`、不合格以 `PIXEL_BUS_WRITE_INVALID` 失败。
 */
export async function writeStory(
  ctx: Pick<OrchestrationContext<unknown>, "submitChild" | "awaitChildren" | "fail">,
  config: string,
  given: Readonly<Record<string, string>> | undefined,
  skip: boolean,
  request: () => TextsGenerateRequest,
): Promise<(StoryOutcome & { readonly ok: true }) | null> {
  const check = (output: unknown, model: string | null): StoryOutcome => {
    const checked = checkStory(CARDS, config, output);
    return checked.ok
      ? { ok: true, fields: checked.fields, model }
      : { ok: false, failed: false, problem: `故事不合格：${checked.reasons.join("；")}` };
  };
  let story: StoryOutcome;
  if (given !== undefined) story = check(given, null);
  else if (skip) return null;
  else {
    await ctx.submitChild(STORY_KEY, TEXTS_GENERATE, { ...request() }, { required: false });
    const child = (await ctx.awaitChildren([STORY_KEY])).children[STORY_KEY];
    if (child === undefined) throw new Error(`awaitChildren returned no outcome for ${STORY_KEY}`);
    if (child.state !== "SUCCEEDED") story = { ok: false, failed: true, problem: `写故事失败（${child.code}）` };
    else {
      const result = TextsResult.parse(child.result);
      story = check(result.output, result.model);
    }
  }
  if (!story.ok) return ctx.fail(story.failed ? "PIXEL_BUS_WRITE_FAILED" : "PIXEL_BUS_WRITE_INVALID", story.problem);
  return story;
}

/**
 * 一条付费单张链路的全部声明（B2-0017 §4）：单张 Job、批量 Job 与抽卡预览（工具 `art_card`），都由同一份 `spec` 推出。
 * 子 Job 类型与失败码由落件方式推出：评审要提交的类型、不合格码。
 */
export function definePaidChain<P extends PaidCommon>(spec: PaidChainSpec<P>) {
  const params = singleParams({ ...spec.shape, ...replayShape(spec.image) }, spec.sizes);
  const job = defineJob({
    type: `${JOB_NAMESPACE}.${spec.chain.key}`,
    title: spec.chain.title,
    description: spec.description,
    kind: "PRODUCTION",
    execution: "ORCHESTRATED",
    product: spec.landing.product,
    max_items: 1,
    child_types: [TEXTS_GENERATE, IMAGES_GENERATE, ...(spec.landing.review?.childTypes ?? [])],
    paid: true,
    errors: [...PAID_ERRORS, spec.landing.notAdmitted],
    params,
    steps: PAID_STEPS,
    examples: generationExamples(spec.image, spec.landing),
    timeout_ms: 900_000,
    run: (ctx, p) => runPaidChain(ctx as OrchestrationContext<P>, p as P, spec),
  });
  return {
    info: spec.chain,
    product: spec.landing.product,
    job,
    batch: paidBatch(spec.chain, spec.shape, spec.sizes, spec.preference, spec.what),
    draft: paidDraft(params, spec),
  };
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
      PURCHASE_STOPPERS.has(child.code) ? "IMAGE_PURCHASE_HALTED" : "PIXEL_BUS_NO_CANDIDATE",
      `生图失败（${child.code}）`,
    );
  const { evidence_id, model } = ImagesResult.parse(child.result);
  return { id: evidence_id, model };
}

/** 链路自己的前三步（ADR-0023 §2，按链路顺序）：抽卡与写故事 → 生图 → 还原。 */
function paidSteps<P extends PaidCommon>(
  spec: PaidChainSpec<P>,
  built: {
    readonly title: string;
    readonly recordCard: boolean;
    readonly drafted: Drafted;
    readonly model: string;
    readonly outcome: RestoreOutcome & { readonly ok: true };
  },
  story: StoryOutcome | null,
  ask: ImageAsk | null,
): ReportBlock[] {
  const slots = new Map(CARDS.slots.map((slot) => [slot.key, slot.title]));
  const tiers = new Map(CARDS.tiers.map((tier) => [tier.key, tier.title]));
  const fields = new Map(
    (CARDS.stories.get(CARDS.images[spec.image].story)?.fields ?? []).map((f) => [f.key, f.title]),
  );
  const written = story?.ok === true ? story : null;
  return [
    step(
      "抽卡与写故事",
      `${built.title}；${written === null ? "重放，未写故事" : written.model === null ? "故事是给定的" : `故事由 ${written.model} 写`}`,
      [
        {
          kind: "TABLE",
          title: built.recordCard ? "卡" : "随机签（未用于手写故事，不登记）",
          columns: [
            { key: "tier", label: "级" },
            { key: "slot", label: "签" },
            { key: "value", label: "词" },
            { key: "pool", label: "词表" },
          ],
          rows: built.drafted.card.map((e) => ({
            tier: tiers.get(e.tier) ?? e.tier,
            slot: slots.get(e.slot) ?? e.slot,
            value: e.value ?? "（无）",
            pool: e.pool === null ? "—" : e.pool === "手写" ? "手写" : (CARDS.pools.get(e.pool)?.title ?? e.pool),
          })),
        },
        written === null
          ? { kind: "LIST", title: "故事", entries: ["重放，未写故事"] }
          : {
              kind: "TABLE",
              title: "故事",
              columns: [
                { key: "field", label: "字段" },
                { key: "text", label: "文字" },
              ],
              rows: Object.entries(written.fields).map(([key, text]) => ({ field: fields.get(key) ?? key, text })),
            },
      ],
    ),
    step(
      "生图",
      `${built.model}，提示词颜色数 ${built.drafted.colors}`,
      ask === null
        ? [{ kind: "LIST", entries: ["重放：用已买原图，没有拼提示词"] }]
        : [{ kind: "LIST", title: "提示词", entries: [ask.prompt] }],
    ),
    step("还原", built.outcome.candidate.detail, [
      {
        kind: "TABLE",
        columns: spec.noteColumns.map((c) => ({ key: c.key, label: c.label })),
        rows: [{ ...built.outcome.notes }],
      },
    ]),
  ];
}
