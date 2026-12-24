// 像素画链路底座（B2-0016 §7）：每条链路是一个独立的出画 Job，只负责「出候选网格」；评估（共用评估器）、挑选（共用
// 选择器）、报告（候选图、读数、与竞品对比）与落件由这里统一做。加一条链路 = 在 `chains/<名>/` 写生成器与 Job 声明，
// 再在 `chains/index.ts` 的清单加一行；画作属性 `chain` 的枚举由清单推出。

import {
  choice,
  defineJob,
  type GameContext,
  type ProducedItem,
  type ProductionOutput,
  type ReportBlock,
  z,
} from "@erp4/sdk";
import { JOB_NAMESPACE } from "../../../shared/game.ts";
import { DEFAULT_SIZE } from "../../../shared/sizes.ts";
import { ART_TITLE_MAX, Seed32 } from "../../job-schemas.ts";
import { artworkAttributes, artworkPng, PNG_MEDIA_TYPE, type SourceKind } from "../artwork-file.ts";
import { benchmarkChart, benchmarkValues } from "../benchmark.ts";
import { type Evaluation, evaluate } from "../evaluate.ts";
import type { Grid } from "../image.ts";
import { mergeToN } from "../merge.ts";
import { PICK_CRAFTS, type PickResult, pickArtworks } from "../pick-craft.ts";
import { pictureModelRef } from "../picture/index.ts";
import { reportFile } from "../report.ts";
import {
  admissionRow,
  type ConclusionRow,
  candidateReadingsTable,
  conclusionTable,
  configSection,
  fidelityRow,
  numberSteps,
  pictureMetricsTable,
  pictureRow,
  step,
} from "../report-parts.ts";
import {
  type ArtSize,
  artSizeByKey,
  artSizeTitle,
  type Composition,
  type ImportComposition,
  layerPalette,
  resolveArtSize,
} from "../sizes.ts";

/** 链路的身份：Job 类型是 `pixel_bus.<key>`，画作属性 `chain` 记 key、`chain_version` 记版本（改生成算法即 +1）。 */
export interface ChainInfo {
  readonly key: string;
  readonly title: string;
  readonly version: number;
  readonly source_kind: SourceKind;
}

/** 链路出的一个候选：网格、保真分（没有原图可比为 null）、简短说明（旋钮或来源）与链路自己的拒收原因。 */
export interface ChainCandidate {
  readonly grid: Grid;
  readonly fidelity: number | null;
  readonly detail: string;
  readonly problems?: readonly string[];
  /** 候选自带的名称（如按题材生图）；不给用「链路名 #种子-序号」。 */
  readonly title?: string;
  /** 候选自带的属性（如抽卡的取景），落件时并进件的属性。 */
  readonly attributes?: Readonly<Record<string, string | number>>;
}

/**
 * 链路自己的报告（ADR-0023 §2）：`before` 是评估之前的步骤（按链路顺序，顶层收起的节）；`rows` 是结论里另加的行；
 * `after` 是评估之后的步骤（如可读性评审）。底座补上结论、评估或挑选、生效配置，再给步骤编号。
 */
export interface ChainReport {
  readonly before?: readonly ReportBlock[];
  readonly rows?: readonly ConclusionRow[];
  readonly after?: readonly ReportBlock[];
}

type SizeLabelMode = Composition | "sprite" | "backdrop";
function sizeLabel(key: string, composition?: SizeLabelMode) {
  const size = artSizeByKey(key);
  const layer = layerPalette(size);
  if (composition === "sprite") return `${size.title}，透明角色，${layer.spriteMin}–${layer.spriteMax} 色`;
  if (composition === "backdrop") return `${size.title}，铺满背景，${layer.backgroundMin}–${size.colors.max} 色`;
  return artSizeTitle(resolveArtSize(key, composition));
}

/** 预设尺寸参数（`sizes` 是链路支持的尺寸，默认 38×52）。 */
export const sizeParam = (sizes: readonly string[], composition?: SizeLabelMode) =>
  choice(Object.fromEntries(sizes.map((k) => [k, sizeLabel(k, composition)])))
    .default(DEFAULT_SIZE)
    .meta({
      title: "画作尺寸",
      description: `${sizes.map((key) => artSizeByKey(key).title).join("、")}。颜色范围和默认构图见选项。`,
    });

const seedParam = () =>
  Seed32.optional().meta({
    title: "随机种子",
    description: "留空自动生成。相同种子可复现随机选择。",
  });

/** 单张链路的参数（B2-0017 §4）：尺寸、种子与链路自己的旋钮；一个种子一张图，没有候选数、产出数与挑选规则。 */
export function singleParams<S extends z.core.$ZodLooseShape>(
  shape: S,
  sizes: readonly string[],
  composition?: SizeLabelMode,
) {
  return z.strictObject({ size: sizeParam(sizes, composition), seed: seedParam(), ...shape });
}

export interface SingleCommon {
  readonly composition?: ImportComposition;
  readonly size: string;
  readonly seed?: number | undefined;
}

/** 多候选链路共用的参数：尺寸、候选数、产出数、种子、挑选规则；`shape` 是链路自己的旋钮，`sizes` 是链路支持的尺寸。 */
export function chainParams<S extends z.core.$ZodLooseShape>(
  shape: S,
  limits: { readonly candidates: { min: number; max: number; default: number }; readonly count: number },
  sizes: readonly string[],
) {
  return z
    .strictObject({
      size: sizeParam(sizes),
      candidates: z
        .int()
        .min(limits.candidates.min)
        .max(limits.candidates.max)
        .default(limits.candidates.default)
        .meta({
          title: "候选数",
          description: `出几张候选（${limits.candidates.min}–${limits.candidates.max}，默认 ${limits.candidates.default}）`,
        }),
      count: z
        .int()
        .min(1)
        .default(limits.count)
        .meta({ title: "保留数量", description: `从候选里挑出几张落成画作（不超过候选数，默认 ${limits.count}）` }),
      seed: seedParam(),
      pick_craft: PICK_CRAFTS.choice()
        .default("profile")
        .meta({ title: "挑选规则", description: "按评估结果怎么挑；默认按画面损失" }),
      ...shape,
    })
    .superRefine((raw, issue) => {
      const p = raw as unknown as ChainCommon;
      if (p.count > p.candidates)
        issue.addIssue({ code: "custom", path: ["count"], message: `产出数 ${p.count} 超过候选数 ${p.candidates}` });
    });
}

export interface ChainCommon {
  readonly size: string;
  readonly candidates: number;
  readonly count: number;
  readonly seed?: number | undefined;
  readonly pick_craft: string;
}

interface Evaluated {
  readonly candidate: ChainCandidate;
  readonly evaluation: Evaluation;
  readonly problems: readonly string[];
}

/**
 * 规范化 → 评估 → 挑选 → 报告 → 落件。规范化同出画管线第 4 步：按色差 × 边界惩罚合并到该尺寸的颜色上限，并消掉同图
 * 近似色对（`mergeToN`）。都不准入时以 `PIXEL_BUS_ARTWORK_NOT_ADMITTED` 失败，详情逐个写明。
 */
export function finishChain(
  ctx: Pick<GameContext<unknown>, "fail">,
  chain: ChainInfo,
  params: ChainCommon,
  seed: number,
  candidates: readonly ChainCandidate[],
  extraReport: ChainReport = {},
  /** 链路自己的属性，如抽签数据的版本 `vocab_version`。 */
  extraAttributes: Readonly<Record<string, string>> = {},
): ProductionOutput {
  const size = artSizeByKey(params.size);
  const evaluated: Evaluated[] = candidates.map((raw) => {
    const candidate = { ...raw, grid: mergeToN(raw.grid, size.colors.max).grid };
    const evaluation = evaluate(candidate.grid, size, candidate.fidelity);
    return { candidate, evaluation, problems: [...evaluation.problems, ...(candidate.problems ?? [])] };
  });
  const result = pickArtworks(
    params.pick_craft,
    evaluated.map((e) => ({
      rows: e.candidate.grid.rows,
      admitted: e.problems.length === 0,
      loss: e.evaluation.picture.loss,
      fidelity: e.candidate.fidelity,
    })),
    params.count,
  );
  if (result.picked.length === 0)
    return ctx.fail(
      "PIXEL_BUS_ARTWORK_NOT_ADMITTED",
      evaluated.map((e, i) => `候选 ${i + 1}：${e.problems.join("；") || "与前面的候选相同"}`).join("\n"),
    );
  // 画作名的长度上限是产品属性的声明（`ART_TITLE_MAX`）；链路给的名称（如英文题材）可能更长，截到上限。
  const titleOf = (i: number) =>
    (evaluated[i]?.candidate.title ?? `${chain.title} #${seed}-${i + 1}`).slice(0, ART_TITLE_MAX);
  const report = reportFile({
    blocks: chainReport(chain, params, size, seed, evaluated, result, titleOf, extraReport),
  });
  const items: ProducedItem[] = result.picked.map((index) => {
    const e = evaluated[index] as Evaluated;
    return {
      attributes: {
        ...artworkAttributes(
          { title: titleOf(index), size, source_kind: chain.source_kind },
          e.candidate.grid,
          e.candidate.fidelity,
          e.evaluation.picture,
        ),
        chain: chain.key,
        chain_version: chain.version,
        pick_craft: params.pick_craft,
        pick_craft_version: PICK_CRAFTS.get(params.pick_craft).version,
        ...extraAttributes,
        ...e.candidate.attributes,
      },
      content: { bytes: artworkPng(e.candidate.grid), media_type: PNG_MEDIA_TYPE },
      report,
    };
  });
  return { items };
}

/**
 * 单张落件（B2-0017 §4）：规范化 → 评估 → 合格即落一件、不合格以 `PIXEL_BUS_ARTWORK_NOT_ADMITTED` 失败。没有挑选，
 * 不记挑选规则；多张的比较交给批量（按偏好打推荐）。
 */
/** 落件前的规范化：合并到尺寸的颜色上限（评估与可读性评审都量它）。 */
export const landingGrid = (grid: Grid, size: ArtSize): Grid => mergeToN(grid, size.colors.max).grid;

export function finishSingle(
  ctx: Pick<GameContext<unknown>, "fail">,
  chain: ChainInfo,
  params: SingleCommon,
  seed: number,
  raw: ChainCandidate,
  extraReport: ChainReport = {},
  extraAttributes: Readonly<Record<string, string>> = {},
): ProductionOutput {
  const size = resolveArtSize(params.size, params.composition);
  const candidate = { ...raw, grid: landingGrid(raw.grid, size) };
  const evaluation = evaluate(candidate.grid, size, candidate.fidelity);
  const e: Evaluated = { candidate, evaluation, problems: [...evaluation.problems, ...(candidate.problems ?? [])] };
  if (e.problems.length > 0) return ctx.fail("PIXEL_BUS_ARTWORK_NOT_ADMITTED", e.problems.join("；"));
  const title = (candidate.title ?? `${chain.title} #${seed}`).slice(0, ART_TITLE_MAX);
  const result: PickResult = { rule: "", picked: [0], duplicateOf: [null] };
  const report = reportFile({
    blocks: chainReport(chain, null, size, seed, [e], result, () => title, extraReport),
  });
  return {
    items: [
      {
        attributes: {
          ...artworkAttributes(
            { title, size, source_kind: chain.source_kind },
            candidate.grid,
            candidate.fidelity,
            evaluation.picture,
          ),
          chain: chain.key,
          chain_version: chain.version,
          ...extraAttributes,
          ...candidate.attributes,
        },
        content: { bytes: artworkPng(candidate.grid), media_type: PNG_MEDIA_TYPE },
        report,
      },
    ],
  };
}

const verdict = (e: Evaluated, i: number, result: PickResult) => {
  const twin = result.duplicateOf[i];
  if (twin !== null && twin !== undefined) return `同候选 ${twin + 1}`;
  if (e.problems.length > 0) return `不准入：${e.problems.join("；")}`;
  const rank = result.picked.indexOf(i);
  return rank >= 0 ? `选中（第 ${rank + 1}）` : "准入，未选";
};

const inlinePng = (grid: Grid) =>
  ({ kind: "INLINE", media_type: "image/png", data: Buffer.from(artworkPng(grid)).toString("base64") }) as const;

/**
 * 报告（ADR-0023 §2，B2-0005 §4.3）：结论（要求、实测、判定）与 38×52 的竞品对比常显；步骤按链路顺序——链路自己的
 * 前几步 → 评估（单张）或候选与挑选（多张）→ 链路自己的后几步 → 生效配置。`params` 为 null 即单张（没有挑选）。
 */
function chainReport(
  chain: ChainInfo,
  params: ChainCommon | null,
  size: ArtSize,
  seed: number,
  evaluated: readonly Evaluated[],
  result: PickResult,
  titleOf: (i: number) => string,
  extra: ChainReport,
): ReportBlock[] {
  const first = evaluated[result.picked[0] ?? 0] as Evaluated;
  const resolved = first.evaluation.picture.resolved;
  const picked = result.picked.map((i) => {
    const e = evaluated[i] as Evaluated;
    return { label: titleOf(i), values: benchmarkValues(e.candidate.grid, e.evaluation) };
  });
  const single = params === null;
  const rows: ConclusionRow[] = single
    ? [admissionRow(first.problems), pictureRow(first.evaluation.picture), fidelityRow(first.candidate.fidelity)]
    : [
        {
          item: "挑选",
          requirement: `从 ${evaluated.length} 张候选挑 ${params.count} 张（${PICK_CRAFTS.get(params.pick_craft).title}）`,
          measured: `挑中 ${result.picked.length} 张：${result.picked.map((i) => `候选 ${i + 1}`).join("、")}`,
          verdict: result.picked.length === params.count ? "足数" : "不足",
        },
        admissionRow([]),
        ...result.picked.map((i) => pictureRow((evaluated[i] as Evaluated).evaluation.picture, `·候选 ${i + 1}`)),
      ];
  const evaluation = single
    ? step("评估", `${first.evaluation.picture.hit ? "命中" : "未命中"}，画面损失 ${first.evaluation.picture.loss}`, [
        pictureMetricsTable(first.evaluation.picture),
      ])
    : step("候选与挑选", evaluated.map((e, i) => verdict(e, i, result).split("：")[0]).join("、"), [
        {
          kind: "IMAGES",
          title: "候选图",
          images: evaluated.slice(0, 60).map((e, i) => ({
            label: `候选 ${i + 1}`,
            caption: `${verdict(e, i, result)}；${e.candidate.detail}`.slice(0, 200),
            highlight: result.picked.includes(i),
            source: inlinePng(e.candidate.grid),
          })),
        },
        candidateReadingsTable(
          evaluated.map((e, i) => ({
            label: `候选 ${i + 1}`,
            picture: e.evaluation.picture,
            verdict: verdict(e, i, result),
          })),
        ),
      ]);
  return numberSteps([
    conclusionTable([...rows, ...(extra.rows ?? [])]),
    ...(size.key === "s38x52" ? [benchmarkChart(picked)] : []),
    ...(extra.before ?? []),
    evaluation,
    ...(extra.after ?? []),
    configSection([
      { label: "生成工艺", value: `${chain.title}（${chain.key}，版本 ${chain.version}）` },
      { label: "画面模型", value: `${pictureModelRef(resolved.model)}，区间 ${resolved.profile}` },
      ...(single
        ? []
        : [{ label: "挑选规则", value: `${PICK_CRAFTS.get(params.pick_craft).title}（${result.rule}）` }]),
      { label: "尺寸", value: size.title },
      { label: "构图", value: size.composition === "SUBJECT" ? "主体，允许留空" : "场景，必须铺满" },
      { label: "种子", value: seed },
    ]),
  ]);
}

/** 免费、确定的链路（LEAF）：按参数与种子出全部候选，交给 `finishChain`。 */
export function defineLeafChain<S extends z.ZodObject, P extends ChainCommon & z.output<S> = ChainCommon & z.output<S>>(
  chain: ChainInfo & { readonly description: string },
  params: S,
  makeCandidates: (params: P, size: ArtSize, seed: number) => ChainCandidate[],
  options: { readonly max_items: number; readonly timeout_ms: number } = { max_items: 16, timeout_ms: 120_000 },
) {
  return defineJob({
    type: `${JOB_NAMESPACE}.${chain.key}`,
    title: chain.title,
    description: chain.description,
    kind: "PRODUCTION",
    execution: "LEAF",
    product: "artwork",
    max_items: options.max_items,
    errors: ["PIXEL_BUS_ARTWORK_NOT_ADMITTED"],
    params,
    timeout_ms: options.timeout_ms,
    execute: async (ctx: GameContext<z.output<S>>, raw: z.output<S>) => {
      const p = raw as P;
      const seed = p.seed ?? ctx.seed();
      return finishChain(ctx, chain, p, seed, makeCandidates(p, artSizeByKey(p.size), seed));
    },
  });
}
