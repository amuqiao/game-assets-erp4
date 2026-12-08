// 素材链路（角色、背景，B2-0017 §2–§4）的落件：素材评估 → 挑选（只在合格的里挑）→ 报告 → 落件。都不合格以
// `BEAD_BUS2_ASSET_NOT_ADMITTED` 失败。哪种素材由 `AssetKind` 给：读数列、评估与属性。
import type { AttributeValues, GameContext, ProducedItem, ProductionOutput, ReportBlock } from "@erp4/sdk";
import { percent } from "../../../make/report-format.ts";
import { artworkPng, PNG_MEDIA_TYPE } from "../../artwork-file.ts";
import type { AssetAssessment } from "../../asset-model.ts";
import type { Grid } from "../../image.ts";
import { PICK_CRAFTS, type PickResult, pickArtworks } from "../../pick-craft.ts";
import { reportFile } from "../../report.ts";
import { type ArtSize, artSizeByKey } from "../../sizes.ts";
import type { ChainCandidate, ChainCommon, ChainInfo } from "../kit.ts";
import type { Landing } from "./orchestrate.ts";

/** 一种素材：名称（报告用）、名称长度上限、读数列（键、列名、是否按百分比显示）、评估与属性。 */
export interface AssetKind<K extends string> {
  readonly title: string;
  readonly titleMax: number;
  readonly columns: readonly { readonly key: K; readonly label: string; readonly percent: boolean }[];
  assess(grid: Grid, fidelity: number): AssetAssessment<K>;
  attributes(title: string, size: ArtSize, grid: Grid, fidelity: number): AttributeValues;
}

interface Judged<K extends string> {
  readonly candidate: ChainCandidate;
  readonly assessment: AssetAssessment<K>;
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/** 素材的落件方式（给 `runPaidChain`）。 */
export function assetLanding<K extends string>(kind: AssetKind<K>, drawsSubject: boolean): Landing {
  return {
    drawsSubject,
    notAdmitted: "BEAD_BUS2_ASSET_NOT_ADMITTED",
    finish: (ctx, chain, params, seed, candidates, extraReport = [], extraAttributes = {}) =>
      finishAsset(kind, ctx, chain, params, seed, candidates, extraReport, extraAttributes),
  };
}

function finishAsset<K extends string>(
  kind: AssetKind<K>,
  ctx: Pick<GameContext<unknown>, "fail">,
  chain: ChainInfo,
  params: ChainCommon,
  seed: number,
  candidates: readonly ChainCandidate[],
  extraReport: readonly ReportBlock[],
  extraAttributes: Readonly<Record<string, string>>,
): ProductionOutput {
  const size = artSizeByKey(params.size);
  const judged: Judged<K>[] = candidates.map((candidate) => {
    if (candidate.fidelity === null) throw new Error(`a ${kind.title} candidate always has a fidelity`);
    return { candidate, assessment: kind.assess(candidate.grid, candidate.fidelity) };
  });
  const result = pickArtworks(
    params.pick_craft,
    judged.map((j) => ({
      rows: j.candidate.grid.rows,
      admitted: j.assessment.hit,
      loss: j.assessment.loss,
      fidelity: j.candidate.fidelity,
    })),
    params.count,
  );
  const outside = (j: Judged<K>) =>
    kind.columns
      .filter((c) => j.assessment.gaps[c.key] > 0)
      .map((c) => `${c.key} ${j.assessment.values[c.key]}`)
      .join("、");
  if (result.picked.length === 0)
    return ctx.fail(
      "BEAD_BUS2_ASSET_NOT_ADMITTED",
      judged
        .map((j, i) => `候选 ${i + 1}：${outside(j) === "" ? "与前面的候选相同" : `越界 ${outside(j)}`}`)
        .join("\n"),
    );
  const titleOf = (i: number) =>
    (judged[i]?.candidate.title ?? `${chain.title} #${seed}-${i + 1}`).slice(0, kind.titleMax);
  const report = reportFile({
    blocks: assetReport(kind, chain, params, size, seed, judged, result, outside, extraReport),
  });
  const items: ProducedItem[] = result.picked.map((index) => {
    const j = judged[index] as Judged<K>;
    return {
      attributes: {
        ...kind.attributes(titleOf(index), size, j.candidate.grid, j.candidate.fidelity as number),
        chain: chain.key,
        chain_version: chain.version,
        pick_craft: params.pick_craft,
        pick_craft_version: PICK_CRAFTS.get(params.pick_craft).version,
        ...extraAttributes,
      },
      content: { bytes: artworkPng(j.candidate.grid), media_type: PNG_MEDIA_TYPE },
      report,
    };
  });
  return { items };
}

function assetReport<K extends string>(
  kind: AssetKind<K>,
  chain: ChainInfo,
  params: ChainCommon,
  size: ArtSize,
  seed: number,
  judged: readonly Judged<K>[],
  result: PickResult,
  outside: (j: Judged<K>) => string,
  extra: readonly ReportBlock[],
): ReportBlock[] {
  const verdict = (j: Judged<K>, i: number) => {
    const twin = result.duplicateOf[i];
    if (twin !== null && twin !== undefined) return `同候选 ${twin + 1}`;
    if (!j.assessment.hit) return `不合格：越界 ${outside(j)}`;
    const rank = result.picked.indexOf(i);
    return rank >= 0 ? `选中（第 ${rank + 1}）` : "合格，未选";
  };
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
        { label: "挑选", value: `${result.picked.length} / ${params.count} 张（候选 ${judged.length}）` },
        { label: "挑选规则", value: `${PICK_CRAFTS.get(params.pick_craft).title}（${result.rule}）` },
        { label: "尺寸", value: size.title },
        { label: "种子", value: seed },
      ],
    },
    {
      kind: "SECTION",
      title: "候选",
      summary: judged.map((j, i) => verdict(j, i).split("：")[0]).join("、"),
      blocks: [
        {
          kind: "IMAGES",
          title: "候选图",
          images: judged.map((j, i) => ({
            label: `候选 ${i + 1}`,
            caption: `${verdict(j, i)}；${j.candidate.detail}`.slice(0, 200),
            highlight: result.picked.includes(i),
            source: {
              kind: "INLINE",
              media_type: "image/png",
              data: Buffer.from(artworkPng(j.candidate.grid)).toString("base64"),
            },
          })),
        },
        {
          kind: "TABLE",
          title: "读数",
          columns: [
            { key: "n", label: "候选" },
            { key: "loss", label: `${kind.title}损失` },
            ...kind.columns.map((c) => ({ key: c.key, label: c.label })),
            { key: "verdict", label: "判定" },
          ],
          rows: judged.map((j, i) => ({
            n: i + 1,
            loss: round2(j.assessment.loss),
            ...Object.fromEntries(
              kind.columns.map((c) => [
                c.key,
                c.percent ? percent(j.assessment.values[c.key]) : j.assessment.values[c.key],
              ]),
            ),
            verdict: verdict(j, i),
          })),
        },
      ],
    },
    ...extra,
  ];
}
