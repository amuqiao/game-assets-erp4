// OpenAI 付费单张链路共用的编排（B2-0017 §1–§4）：一个种子一张图。step draw 按种子抽一张卡（`card/`，参数 `card` /
// `pools` 覆盖抽签）→ 一个美术设计子 Job（`texts.generate`，给了 `design` 就不写）→ 核对设计 → step prompt 按链路模板拼
// 提示词 → 一个 `images.generate` 子 Job → 读证据、还原成网格（step restore）→ 按链路的落件方式评估、报告、落件（默认落成
// 画作，`ARTWORK_LANDING`）。给了已买原图（参数 `evidence`，重放）就跳过文字和图片生成。多张交给批量（`batch.ts`）。
// 失败码：美术设计子 Job 失败 → `PIXEL_BUS_WRITE_FAILED`；设计不合格 → `PIXEL_BUS_WRITE_INVALID`；其后照原来的码。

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
  checkDesign,
  designRecord,
  drawCard,
  type ImageKey,
  imagePrompt,
  NoWordsError,
  PROMPT_MAX,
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
import {
  artDirection,
  type Craft,
  missingRequirements,
  promptBudget,
  RECIPES,
  recipeId,
  transparent,
} from "./direction.ts";
import { gridSentence } from "./grid.ts";
import { paidPaletteIssue } from "./palette.ts";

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

/** 可读性评审（B2-0005 §5.1）：本机 CLIP 认不认得出设计的主体，只记读数，不影响准入。 */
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

/** 只描述可见的典型路径。手填设计时，直接用输入拼提示词。 */
function generationExamples(image: ImageKey, landing: Landing) {
  const params = { size: "s38x52", seed: 7, quality: "low" };
  const finish = [
    { source: "step:prompt", target: `child:${IMAGES_GENERATE}` },
    { source: `child:${IMAGES_GENERATE}`, target: "step:restore" },
    ...(landing.review?.childTypes ?? []).map((type) => ({ source: "step:restore", target: `child:${type}` })),
  ];
  const standard = {
    title: "自动美术设计",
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
      title: "手填美术设计",
      params: {
        ...params,
        design: {
          title: "雪地邮差",
          subject: "a red panda carrying a yellow mailbag",
          background: "snowy fir trees and a blue mailbox",
          focus: "red panda",
          palette: "vermilion, warm yellow, snowy blue and deep ink",
          design_zh: "小熊猫冒着雪把信送到山顶。",
        },
      },
      diagram: { edges: [{ source: "step:draw", target: "step:prompt" }, ...finish] },
    },
  ];
}

/** 付费链路共有的旋钮：抽卡覆盖、颜色数、生图质量（批量也收这些，交给每一张）。 */
export const PAID_SHAPE = {
  ...cardShape(),
  colors: z.int().min(2).max(19).optional().meta({
    title: "颜色上限",
    description: "按画幅填写颜色上限，17×18 为 2–6，其余范围见尺寸选项。留空时自动选择。",
  }),
  quality: choice({ low: "低（最便宜）", medium: "中", high: "高" })
    .default("low")
    .meta({ title: "生成质量", description: "选择图片生成质量，质量越高费用通常越高" }),
};

/** 只在单张上的重放参数：记下的设计与已买原图（批量不收）。 */
function replayShape(image: ImageKey) {
  return {
    design: designRecord(CARDS.images[image].design).optional().meta({
      title: "美术设计",
      description: "填写主体、构图、背景与配色，直接按描述生成；复用原图时可填写当时的描述",
      "x-parameter-role": "ART_DESIGN",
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
  readonly design?: Readonly<Record<string, string>> | undefined;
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
  restore(image: RgbaImage, size: ArtSize, params: P, drafted: Drafted): RestoreOutcome;
  /** 报告「还原」表里链路自己的列（键 → 列名）。 */
  readonly noteColumns: readonly { readonly key: string; readonly label: string }[];
  readonly landing: Landing;
}

/** 抽卡：按种子抽一张卡、定颜色数（参数优先）。没有可抽的词抛 `NoWordsError`。 */
export function draftCard<P extends PaidCommon>(spec: PaidChainSpec<P>, params: P, seed: number): Drafted {
  const s = cardSeed(seed);
  const size = artSizeByKey(params.size);
  return {
    card: params.design || params.evidence ? [] : drawCard(CARDS, s, params),
    colors: promptBudget(spec.image, size, seed, params.colors),
  };
}

export function designRequestOf<P extends PaidCommon>(spec: PaidChainSpec<P>, size: ArtSize, drafted: Drafted) {
  return drafted.card.length === 0 ? null : artDirection(size, spec.image, drafted.card, drafted.colors);
}

/** 按链路的模板拼提示词。 */
export function imageAsk<P extends PaidCommon>(
  spec: PaidChainSpec<P>,
  size: ArtSize,
  design: Readonly<Record<string, string>>,
  colors: number,
): ImageAsk {
  return {
    prompt: imagePrompt(CARDS, spec.image, design, {
      colors,
      grid: gridSentence(size, spec.image),
      compact: RECIPES[size.key].compact,
    }),
    background: transparent(size, spec.image) ? "transparent" : "opaque",
  };
}

/** 一条付费链路的预览：卡、美术设计请求；给了设计时再给拼好的提示词（与链路提交的逐字相同）。 */
export interface PaidDraft {
  readonly params: z.ZodType;
  draft(
    input: Readonly<Record<string, unknown>>,
    seed: number,
  ): { drafted: Drafted; request: TextsGenerateRequest | null; recipe: string; ask: ImageAsk | null };
}

export function paidDraft<P extends PaidCommon>(params: z.ZodType, spec: PaidChainSpec<P>): PaidDraft {
  return {
    params,
    draft(input, seed) {
      const parsed = params.parse({ ...input, seed }) as P;
      const size = artSizeByKey(parsed.size);
      const drafted = draftCard(spec, parsed, seed);
      let ask: ImageAsk | null = null;
      if (parsed.design !== undefined) {
        const checked = checkDesign(CARDS, CARDS.images[spec.image].design, parsed.design);
        if (!checked.ok) throw new Error(`design is invalid: ${checked.reasons.join("; ")}`);
        ask = imageAsk(spec, size, checked.fields, drafted.colors);
      }
      return { drafted, recipe: recipeId(size), request: designRequestOf(spec, size, drafted), ask };
    },
  };
}

/** 美术设计子 Job 的调用键。 */
export const DESIGN_KEY = "design";
/** 付费链路的步骤（单张）。 */
const PAID_STEPS = [
  { key: "draw", title: "准备创意输入" },
  { key: "prompt", title: "拼提示词" },
  { key: "restore", title: "还原成网格" },
];
/** 付费链路抽卡与美术设计的失败码；落件方式再加自己的不合格码。 */
export const PAID_ERRORS = [
  "PIXEL_BUS_NO_CANDIDATE",
  "PIXEL_BUS_NO_WORDS",
  "PIXEL_BUS_WRITE_FAILED",
  "PIXEL_BUS_WRITE_INVALID",
] as const;
/** 生图子 Job 的调用键。 */
export const IMAGE_KEY = "image";

/** 设计：写成的字段、或没写成的原因（子 Job 失败 / 不合格）。 */
export type DesignOutcome =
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
  const request = designRequestOf(spec, size, drafted);
  const design = await writeDesign(ctx, params.design, request, size, spec.image, drafted.card);
  const ask = await ctx.step("prompt", async () =>
    design === null || replay ? null : imageAsk(spec, size, design.fields, drafted.colors),
  );
  const bought = replay ? { id: params.evidence as string, model: REPLAYED } : await buyImage(ctx, params, size, ask);
  const title = design?.ok ? (design.fields.title as string) : `原图回放 ${size.title}`;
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
  const recordCard = drafted.card.length > 0;
  const candidate: ChainCandidate = {
    ...outcome.candidate,
    title: outcome.candidate.title ?? title,
    attributes: {
      ...outcome.candidate.attributes,
      ...(recordCard ? { card: cardString(drafted.card) } : {}),
    },
  };
  const before = paidSteps(
    spec,
    {
      title,
      recordCard,
      drafted,
      model: bought.model,
      outcome,
      request,
      size,
      quality: params.quality,
      evidence: bought.id,
    },
    design,
    ask,
  );
  const reviewed =
    !landing.review || !design
      ? null
      : await landing.review.run(ctx, design.fields.focus as string, landingGrid(candidate.grid, size));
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
 * 设计：给了设计（`given`）就校验它（不调模型）；没有文字请求（如回放）且没给时为 null；否则一个可选的美术设计子 Job。
 * 美术设计子 Job 失败以 `PIXEL_BUS_WRITE_FAILED`、不合格以 `PIXEL_BUS_WRITE_INVALID` 失败。
 */
export async function writeDesign(
  ctx: Pick<OrchestrationContext<unknown>, "submitChild" | "awaitChildren" | "fail">,
  given: Readonly<Record<string, string>> | undefined,
  request: TextsGenerateRequest | null,
  size: ArtSize,
  craft: Craft,
  card: Card,
): Promise<(DesignOutcome & { readonly ok: true }) | null> {
  const check = (output: unknown, model: string | null): DesignOutcome => {
    const checked = checkDesign(CARDS, CARDS.images[craft === "split" ? "sprite" : craft].design, output);
    if (checked.ok) {
      const missing = missingRequirements(size, craft, card, checked.fields);
      if (missing.length)
        return { ok: false, failed: false, problem: `设计未保留指定内容（${missing.join("、")}），请调整设计后重试` };
    }
    return checked.ok
      ? { ok: true, fields: checked.fields, model }
      : { ok: false, failed: false, problem: `设计不合格：${checked.reasons.join("；")}` };
  };
  let design: DesignOutcome;
  if (given !== undefined) design = check(given, null);
  else if (request === null) return null;
  else {
    await ctx.submitChild(DESIGN_KEY, TEXTS_GENERATE, { ...request }, { required: false });
    const child = (await ctx.awaitChildren([DESIGN_KEY])).children[DESIGN_KEY];
    if (child === undefined) throw new Error(`awaitChildren returned no outcome for ${DESIGN_KEY}`);
    if (child.state !== "SUCCEEDED") design = { ok: false, failed: true, problem: `美术设计失败（${child.code}）` };
    else {
      const result = TextsResult.parse(child.result);
      design = check(result.output, result.model);
    }
  }
  if (!design.ok) return ctx.fail(design.failed ? "PIXEL_BUS_WRITE_FAILED" : "PIXEL_BUS_WRITE_INVALID", design.problem);
  return design;
}

/**
 * 一条付费单张链路的全部声明（B2-0017 §4）：单张 Job、批量 Job 与抽卡预览（工具 `art_card`），都由同一份 `spec` 推出。
 * 子 Job 类型与失败码由落件方式推出：评审要提交的类型、不合格码。
 */
export function definePaidChain<P extends PaidCommon>(spec: PaidChainSpec<P>) {
  const params = singleParams(
    { ...spec.shape, ...replayShape(spec.image) },
    spec.sizes,
    spec.image === "whole" ? undefined : spec.image,
  ).superRefine((p, ctx) => {
    const raw = p as PaidCommon;
    if ((raw.design || raw.evidence) && (raw.card || raw.pools))
      ctx.addIssue({ code: "custom", path: ["card"], message: "使用完整设计或原图回放时，请勿同时指定抽卡内容或范围" });
    const issue = paidPaletteIssue(spec.image, p.size, (p as { colors?: number }).colors);
    if (issue) ctx.addIssue({ code: "custom", path: ["colors"], message: issue });
  });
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
    batch: paidBatch(spec.chain, spec.shape, spec.sizes, spec.preference, spec.what, spec.image),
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

/** 链路自己的前三步（ADR-0023 §2，按链路顺序）：抽卡与美术设计 → 生图 → 还原。 */
function paidSteps<P extends PaidCommon>(
  spec: PaidChainSpec<P>,
  built: {
    readonly title: string;
    readonly recordCard: boolean;
    readonly size: ArtSize;
    readonly quality: string;
    readonly request: TextsGenerateRequest | null;
    readonly evidence: string;
    readonly drafted: Drafted;
    readonly model: string;
    readonly outcome: RestoreOutcome & { readonly ok: true };
  },
  design: DesignOutcome | null,
  ask: ImageAsk | null,
): ReportBlock[] {
  const slots = new Map(CARDS.slots.map((slot) => [slot.key, slot.title]));
  const tiers = new Map(CARDS.tiers.map((tier) => [tier.key, tier.title]));
  const fields = new Map(
    (CARDS.designs.get(CARDS.images[spec.image].design)?.fields ?? []).map((f) => [f.key, f.title]),
  );
  const written = design?.ok === true ? design : null;
  return [
    step(
      "创意与美术设计",
      `${built.title} · ${recipeId(built.size)} · ${written === null ? "回放未提供设计" : (written.model ?? "使用已有设计")}`,
      [
        {
          kind: "LIST",
          title: "本次处理依据",
          entries: [
            `画幅配方 ${recipeId(built.size)}，工艺 ${spec.chain.key}@${spec.chain.version}，模板与卡池 ${CARDS.version}`,
            `颜色预算 ${built.drafted.colors}，成品画幅范围 ${built.size.colors.min}–${built.size.colors.max} 色`,
            ...(built.request
              ? [`文字预算 ${built.request.max_output_tokens} tokens，推理强度 ${built.request.reasoning_effort}`]
              : []),
            ...(ask ? [`生图质量 ${built.quality}，画布 ${built.size.canvas}，背景 ${ask.background}`] : []),
            `原图证据 ${built.evidence}`,
          ],
        },
        ...(built.request
          ? [
              {
                kind: "LIST" as const,
                title: "文字模型请求",
                entries: built.request.messages.map((m) => `${m.role}\n${m.content}`),
              },
            ]
          : []),
        ...(built.recordCard
          ? [
              {
                kind: "TABLE" as const,
                title: "原始创意卡",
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
            ]
          : []),
        written === null
          ? { kind: "LIST", title: "设计", entries: ["回放未提供设计依据，不进行题材评审"] }
          : {
              kind: "TABLE",
              title: "设计",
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
        ? [{ kind: "LIST", entries: ["回放使用已有原图，未发送生图提示词"] }]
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
