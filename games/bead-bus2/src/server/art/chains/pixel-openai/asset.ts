// 素材链路（角色、背景，B2-0017 §2–§4）的落件：单张素材评估 → 合格即落一件，不合格以 `BEAD_BUS2_ASSET_NOT_ADMITTED`
// 失败（写明越界的读数）。多张的比较交给批量（按偏好打推荐）。哪种素材由 `AssetKind` 给：读数列、评估与属性。
import type { AttributeValues, GameContext, ProducedItem, ProductionOutput, ReportBlock } from "@erp4/sdk";
import { percent } from "../../../make/report-format.ts";
import { artworkPng, PNG_MEDIA_TYPE } from "../../artwork-file.ts";
import type { AssetAssessment } from "../../asset-model.ts";
import type { Grid } from "../../image.ts";
import { reportFile } from "../../report.ts";
import { type ArtSize, artSizeByKey } from "../../sizes.ts";
import type { ChainCandidate, ChainInfo, SingleCommon } from "../kit.ts";
import type { Landing } from "./orchestrate.ts";

/** 一种素材：名称（报告用）、名称长度上限、读数列（键、列名、是否按百分比显示）、评估与属性。 */
export interface AssetKind<K extends string> {
  readonly title: string;
  readonly titleMax: number;
  readonly columns: readonly { readonly key: K; readonly label: string; readonly percent: boolean }[];
  assess(grid: Grid, fidelity: number): AssetAssessment<K>;
  attributes(title: string, size: ArtSize, grid: Grid, fidelity: number): AttributeValues;
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/** 素材的落件方式（给 `runPaidChain`）。 */
export function assetLanding<K extends string>(product: string, kind: AssetKind<K>): Landing {
  return {
    product,
    notAdmitted: "BEAD_BUS2_ASSET_NOT_ADMITTED",
    finish: (ctx, chain, params, seed, candidate, extraReport = [], extraAttributes = {}) =>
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
  extraReport: readonly ReportBlock[],
  extraAttributes: Readonly<Record<string, string>>,
): ProductionOutput {
  const size = artSizeByKey(params.size);
  if (candidate.fidelity === null) throw new Error(`a ${kind.title} candidate always has a fidelity`);
  const assessment = kind.assess(candidate.grid, candidate.fidelity);
  const outside = kind.columns
    .filter((c) => assessment.gaps[c.key] > 0)
    .map((c) => `${c.key} ${assessment.values[c.key]}`)
    .join("、");
  if (!assessment.hit) return ctx.fail("BEAD_BUS2_ASSET_NOT_ADMITTED", `越界 ${outside}`);
  const title = (candidate.title ?? `${chain.title} #${seed}`).slice(0, kind.titleMax);
  const report = reportFile({ blocks: assetReport(kind, chain, size, seed, candidate, assessment, extraReport) });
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

function assetReport<K extends string>(
  kind: AssetKind<K>,
  chain: ChainInfo,
  size: ArtSize,
  seed: number,
  candidate: ChainCandidate,
  assessment: AssetAssessment<K>,
  extra: readonly ReportBlock[],
): ReportBlock[] {
  return [
    {
      kind: "TABLE",
      title: "结论",
      columns: [
        { key: "label", label: "项" },
        { key: "value", label: "值" },
      ],
      rows: [
        { label: "链路", value: `${chain.title}（${chain.key}，版本 ${chain.version}）` },
        { label: "尺寸", value: size.title },
        { label: "种子", value: seed },
      ],
    },
    {
      kind: "SECTION",
      title: kind.title,
      summary: "合格",
      blocks: [
        {
          kind: "IMAGES",
          title: `${kind.title}图`,
          images: [
            {
              label: kind.title,
              caption: candidate.detail.slice(0, 200),
              highlight: true,
              source: {
                kind: "INLINE",
                media_type: "image/png",
                data: Buffer.from(artworkPng(candidate.grid)).toString("base64"),
              },
            },
          ],
        },
        {
          kind: "TABLE",
          title: "读数",
          columns: [
            { key: "loss", label: `${kind.title}损失` },
            ...kind.columns.map((c) => ({ key: c.key, label: c.label })),
          ],
          rows: [
            {
              loss: round2(assessment.loss),
              ...Object.fromEntries(
                kind.columns.map((c) => [
                  c.key,
                  c.percent ? percent(assessment.values[c.key]) : assessment.values[c.key],
                ]),
              ),
            },
          ],
        },
      ],
    },
    ...extra,
  ];
}
