// 导入与取景共用的单张落件流程。批量由平台 BATCH 执行，逐条保留结果。
import { choice, type GameContext, type ProductionOutput, type ReportBlock, z } from "@erp4/sdk";
import { mergeToN } from "../../../shared/artwork/merge.ts";
import {
  artSizeByKey,
  artSizeTitle,
  type Composition,
  type ImportComposition,
  resolveArtSize,
} from "../../../shared/artwork/sizes.ts";
import { DEFAULT_SIZE } from "../../../shared/sizes.ts";
import { ART_TITLE_MAX, Seed32 } from "../../job-schemas.ts";
import { benchmarkChart, benchmarkValues } from "../benchmark.ts";
import { type ChainCandidate, type ChainInfo, candidateItem, inspectCandidate } from "../candidate.ts";
import { pictureModelRef } from "../picture/index.ts";
import { reportFile } from "../report.ts";
import {
  admissionRow,
  type ConclusionRow,
  conclusionTable,
  configSection,
  fidelityRow,
  numberSteps,
  pictureMetricsTable,
  pictureRow,
  step,
} from "../report-parts.ts";

export type { ChainCandidate, ChainInfo } from "../candidate.ts";

/** 加工步骤按执行顺序追加，底座统一记录准入、评估与生效配置。 */
export interface ChainReport {
  readonly before?: readonly ReportBlock[];
  readonly rows?: readonly ConclusionRow[];
  readonly after?: readonly ReportBlock[];
}

/** 预设尺寸参数（`sizes` 是链路支持的尺寸，默认 38×52）。 */
const sizeParam = (sizes: readonly string[], composition?: Composition) =>
  choice(Object.fromEntries(sizes.map((k) => [k, artSizeTitle(resolveArtSize(k, composition))])))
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

/** 单张链路的参数（B2-0016 §7）：尺寸、种子与链路自己的旋钮；一个种子一张图，没有候选数、产出数与挑选规则。 */
export function singleParams<S extends z.core.$ZodLooseShape>(
  shape: S,
  sizes: readonly string[],
  composition?: Composition,
) {
  return z.strictObject({ size: sizeParam(sizes, composition), seed: seedParam(), ...shape });
}

export interface SingleCommon {
  readonly composition?: ImportComposition;
  readonly size: string;
  readonly seed?: number | undefined;
}

/** 评估最终网格后落件。原格成品只验收，其他候选按选定画幅规范化。 */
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
  const normalized = raw.exact ? raw : { ...raw, grid: mergeToN(raw.grid, size.colors.max).grid };
  const inspected = inspectCandidate(normalized, size);
  const { candidate, evaluation, problems } = inspected;
  if (problems.length > 0) return ctx.fail("PIXEL_BUS_ARTWORK_NOT_ADMITTED", problems.join("；"));
  const title = (candidate.title ?? `${chain.title} #${seed}`).slice(0, ART_TITLE_MAX);
  const picture = evaluation.picture;
  const report = reportFile({
    blocks: numberSteps([
      conclusionTable([
        admissionRow(problems),
        pictureRow(picture),
        fidelityRow(candidate.fidelity),
        ...(extraReport.rows ?? []),
      ]),
      ...(size.key === "s38x52"
        ? [benchmarkChart([{ label: title, values: benchmarkValues(candidate.grid, evaluation) }])]
        : []),
      ...(extraReport.before ?? []),
      step("评估", `${picture.hit ? "命中" : "未命中"}，画面损失 ${picture.loss}`, [pictureMetricsTable(picture)]),
      ...(extraReport.after ?? []),
      configSection([
        { label: "加工工艺", value: `${chain.title}（${chain.key}，版本 ${chain.version}）` },
        { label: "画面模型", value: `${pictureModelRef(picture.resolved.model)}，区间 ${picture.resolved.profile}` },
        { label: "尺寸", value: size.title },
        { label: "构图", value: size.composition === "SUBJECT" ? "主体，允许留空" : "场景，必须铺满" },
        { label: "种子", value: seed },
      ]),
    ]),
  });
  return { items: [candidateItem(chain, size, title, inspected, report, extraAttributes)] };
}
