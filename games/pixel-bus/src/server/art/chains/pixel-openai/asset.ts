// 素材链路（角色、背景，B2-0017 §2–§4）的落件：单张素材评估 → 合格即落一件，不合格以 `PIXEL_BUS_ASSET_NOT_ADMITTED`
// 失败（写明越界的读数）。多张的比较交给批量（按偏好打推荐）。哪种素材由 `AssetKind` 给：读数列、评估与属性。

import type { AttributeValues, GameContext, ProducedItem, ProductionOutput, ReportBlock } from "@erp4/sdk";
import { percent } from "../../../make/report-format.ts";
import { artworkPng, PNG_MEDIA_TYPE } from "../../artwork-file.ts";
import type { AssetAssessment, AssetModel } from "../../asset-model.ts";
import type { Grid } from "../../image.ts";
import { reportFile } from "../../report.ts";
import { conclusionTable, configSection, numberSteps, step } from "../../report-parts.ts";
import { type ArtSize, artSizeByKey } from "../../sizes.ts";
import type { ChainCandidate, ChainInfo, ChainReport, SingleCommon } from "../kit.ts";
import { routeRows } from "../routes.ts";
import type { Landing } from "./orchestrate.ts";

/** 一种素材：名称（报告用）、名称长度上限、读数列（键、列名、是否按百分比显示）、评估与属性。 */
export interface AssetKind<K extends string> {
  readonly title: string;
  readonly titleMax: number;
  readonly columns: readonly { readonly key: K; readonly label: string; readonly percent: boolean }[];
  /** 评估模型（区间与版本，报告的「要求」与生效配置用）；没有区间的读数只记录。 */
  readonly model: Pick<AssetModel<string>, "key" | "version"> & {
    readonly intervals: Readonly<Partial<Record<K, readonly [number, number]>>>;
  };
  assess(grid: Grid, fidelity: number): AssetAssessment<K>;
  attributes(title: string, size: ArtSize, grid: Grid, fidelity: number): AttributeValues;
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/** 素材的落件方式（给 `runPaidChain`）。 */
export function assetLanding<K extends string>(product: string, kind: AssetKind<K>): Landing {
  return {
    product,
    notAdmitted: "PIXEL_BUS_ASSET_NOT_ADMITTED",
    finish: (ctx, chain, params, seed, candidate, extraReport = {}, extraAttributes = {}) =>
      finishAsset(kind, ctx, chain, params, seed, candidate, extraReport, extraAttributes),
  };
}

function finishAsset<K extends string>(
  kind: AssetKind<K>,
  ctx: Pick<GameContext<unknown>, "fail">,
  chain: ChainInfo,
  params: SingleCommon,
  seed: number,
  candidate: ChainCandidate,
  extraReport: ChainReport,
  extraAttributes: Readonly<Record<string, string>>,
): ProductionOutput {
  const size = artSizeByKey(params.size);
  if (candidate.fidelity === null) throw new Error(`a ${kind.title} candidate always has a fidelity`);
  const assessment = kind.assess(candidate.grid, candidate.fidelity);
  const outside = kind.columns
    .filter((c) => assessment.gaps[c.key] > 0)
    .map((c) => `${c.key} ${assessment.values[c.key]}`)
    .join("、");
  if (!assessment.hit) return ctx.fail("PIXEL_BUS_ASSET_NOT_ADMITTED", `越界 ${outside}`);
  const title = (candidate.title ?? `${chain.title} #${seed}`).slice(0, kind.titleMax);
  const report = reportFile({ blocks: assetReport(kind, chain, size, seed, assessment, extraReport) });
  const item: ProducedItem = {
    attributes: {
      ...kind.attributes(title, size, candidate.grid, candidate.fidelity),
      chain: chain.key,
      chain_version: chain.version,
      ...extraAttributes,
      ...candidate.attributes,
    },
    content: { bytes: artworkPng(candidate.grid), media_type: PNG_MEDIA_TYPE },
    report,
  };
  return { items: [item] };
}

/** 报告（ADR-0023 §2）：结论（规格的要求、实测、判定）→ 链路的前几步 → 评估逐项 → 链路的后几步 → 生效配置。 */
function assetReport<K extends string>(
  kind: AssetKind<K>,
  chain: ChainInfo,
  size: ArtSize,
  seed: number,
  assessment: AssetAssessment<K>,
  extra: ChainReport,
): ReportBlock[] {
  const show = (c: AssetKind<K>["columns"][number], v: number) => (c.percent ? percent(v) : String(v));
  const verdict = assessment.hit ? "合格" : "不合格";
  return numberSteps([
    conclusionTable([
      {
        item: `${kind.title}规格`,
        requirement: "各项在区间内（损失 0）",
        measured: `损失 ${round2(assessment.loss)}`,
        verdict,
      },
      ...(extra.rows ?? []),
    ]),
    ...(extra.before ?? []),
    step("评估", `${verdict}，${kind.title}损失 ${round2(assessment.loss)}`, [
      {
        kind: "TABLE",
        title: `${kind.title}规格逐项`,
        columns: [
          { key: "metric", label: "指标" },
          { key: "interval", label: "区间" },
          { key: "value", label: "实测" },
          { key: "verdict", label: "判定" },
        ],
        rows: kind.columns.map((c) => {
          const interval = kind.model.intervals[c.key];
          const gap = assessment.gaps[c.key] ?? 0;
          return {
            metric: c.label,
            interval: interval === undefined ? "只记录" : `${show(c, interval[0])}–${show(c, interval[1])}`,
            value: show(c, assessment.values[c.key]),
            verdict: interval === undefined ? "—" : gap > 0 ? `越界 ${round2(gap)}` : "区间内",
          };
        }),
      },
    ]),
    ...(extra.after ?? []),
    configSection([
      ...routeRows(chain.key),
      { label: "生成工艺", value: `${chain.title}（${chain.key}，版本 ${chain.version}）` },
      { label: `${kind.title}评估模型`, value: `${kind.model.key}@${kind.model.version}` },
      { label: "尺寸", value: size.title },
      { label: "种子", value: seed },
    ]),
  ]);
}
