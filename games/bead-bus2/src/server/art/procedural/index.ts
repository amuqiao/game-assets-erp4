// 出画链路「程序生图」（B2-0016 §5）：`bead_bus2.art_procedural` 的执行体。LEAF、免费、可整段重跑：
//   候选种子 = `splitMix64(seed, candidates)` 的前缀（加候选数不改前面的候选）→ 每个候选的旋钮子流抽旋钮、出图 →
//   共用评估器（保真分缺项）→ 共用选择器挑 `count` 张 → 落件，名称「程序画 #<种子>-<序号>」。
// 每个候选种子再分两条子流：旋钮与出图（出图内部再分取色、撒点、速度、着色），改旋钮的抽法不牵动出图。
import {
  defineJob,
  type GameContext,
  type ProducedItem,
  type ProductionOutput,
  type ReportBlock,
  type z,
} from "@erp4/sdk";
import { SplitMix64, splitMix64 } from "../../../shared/random.ts";
import { ArtProceduralParams } from "../../job-schemas.ts";
import { percent } from "../../make/report-format.ts";
import { artworkAttributes, artworkPng, PNG_MEDIA_TYPE } from "../artwork-file.ts";
import type { ChainInfo } from "../chains/kit.ts";
import { type Evaluation, evaluate } from "../evaluate.ts";
import { PICK_CRAFTS, type PickResult, pickArtworks } from "../pick-craft.ts";
import { pictureModelRef } from "../picture/index.ts";
import { reportFile } from "../report.ts";
import { type ArtSize, artSizeByKey } from "../sizes.ts";
import { type Generated, generate } from "./generate.ts";
import { type Knobs, resolveKnobs } from "./knobs.ts";

export { type Generated, GIBBS_ROUNDS, generate, partition } from "./generate.ts";
export * from "./knobs.ts";

type Params = z.output<typeof ArtProceduralParams>;

/** 链路身份（画作属性 `chain`、`chain_version`；B2-0016 §7 清单）。 */
export const PROCEDURAL: ChainInfo = {
  key: "art_procedural",
  title: "程序生图",
  version: 1,
  source_kind: "procedural",
};

/** 一个候选：种子、旋钮、出图、评估与准入问题（评估器的准入 + 颜色数须等于旋钮）。 */
export interface ProceduralCandidate {
  readonly seed: bigint;
  readonly knobs: Knobs;
  readonly generated: Generated;
  readonly evaluation: Evaluation;
  readonly problems: readonly string[];
}

/** 第 i 个候选（与候选总数无关）。 */
export function proceduralCandidate(params: Params, size: ArtSize, seed: bigint): ProceduralCandidate {
  const [knobStream, drawStream] = splitMix64(seed, 2) as [bigint, bigint];
  const knobs = resolveKnobs(params, new SplitMix64(knobStream));
  const generated = generate(size.width, size.height, knobs, drawStream);
  const evaluation = evaluate(generated.grid, size, null);
  const problems = [
    ...evaluation.problems,
    ...(generated.colors === knobs.colors
      ? []
      : [`描边吃掉了颜色：实有 ${generated.colors} 色，旋钮 ${knobs.colors} 色`]),
  ];
  return { seed, knobs, generated, evaluation, problems };
}

/** 全部候选。 */
export function proceduralCandidates(params: Params, seed: number): ProceduralCandidate[] {
  const size = artSizeByKey(params.size);
  return splitMix64(BigInt(seed), params.candidates).map((s) => proceduralCandidate(params, size, s));
}

export const proceduralTitle = (seed: number, index: number) => `程序画 #${seed}-${index + 1}`;

/** 画作属性里的旋钮值与挑选规则。 */
const knobAttributes = (k: Knobs, pick: string) => ({
  regions: k.regions,
  coupling: k.coupling,
  outline_width: k.outline_width,
  weight_sigma: k.weight_sigma,
  symmetry: k.symmetry,
  pick_craft: pick,
  pick_craft_version: PICK_CRAFTS.get(pick).version,
});

export async function executeArtProcedural(
  ctx: Pick<GameContext<Params>, "seed" | "fail">,
  params: Params,
): Promise<ProductionOutput> {
  const size = artSizeByKey(params.size);
  const seed = params.seed ?? ctx.seed();
  const candidates = proceduralCandidates(params, seed);
  const result = pickArtworks(
    params.pick_craft,
    candidates.map((c) => ({
      rows: c.generated.grid.rows,
      admitted: c.problems.length === 0,
      loss: c.evaluation.picture.loss,
      fidelity: null,
    })),
    params.count,
  );
  if (result.picked.length === 0)
    return ctx.fail(
      "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
      candidates.map((c, i) => `候选 ${i + 1}：${c.problems.join("；") || "与前面的候选相同"}`).join("\n"),
    );
  const report = reportFile({ blocks: proceduralReport(params, seed, candidates, result) });
  const items: ProducedItem[] = result.picked.map((index) => {
    const c = candidates[index] as ProceduralCandidate;
    return {
      attributes: {
        ...artworkAttributes(
          { title: proceduralTitle(seed, index), size, source_kind: "procedural" },
          c.generated.grid,
          null,
          c.evaluation.picture,
        ),
        chain: PROCEDURAL.key,
        chain_version: PROCEDURAL.version,
        ...knobAttributes(c.knobs, params.pick_craft),
      },
      content: { bytes: artworkPng(c.generated.grid), media_type: PNG_MEDIA_TYPE },
      report,
    };
  });
  return { items };
}

const inlineGrid = (c: ProceduralCandidate) =>
  ({
    kind: "INLINE",
    media_type: "image/png",
    data: Buffer.from(artworkPng(c.generated.grid)).toString("base64"),
  }) as const;

const verdict = (c: ProceduralCandidate, i: number, result: PickResult) => {
  const twin = result.duplicateOf[i];
  if (twin !== null && twin !== undefined) return `同候选 ${twin + 1}`;
  if (c.problems.length > 0) return `不准入：${c.problems.join("；")}`;
  const rank = result.picked.indexOf(i);
  return rank >= 0 ? `选中（第 ${rank + 1}）` : "准入，未选";
};

/** 报告（B2-0016 §5）：参数、每个候选的旋钮与评估读数、挑选结果。一次产出的几张画作共用同一份。 */
export function proceduralReport(
  params: Params,
  seed: number,
  candidates: readonly ProceduralCandidate[],
  result: PickResult,
): ReportBlock[] {
  const model = candidates[0] === undefined ? "" : pictureModelRef(candidates[0].evaluation.picture.resolved.model);
  const given = (v: unknown) => (v === undefined ? "按候选抽" : Array.isArray(v) ? `[${v.join(", ")}]` : String(v));
  return [
    {
      kind: "TABLE",
      title: "结论",
      columns: [
        { key: "label", label: "项" },
        { key: "value", label: "值" },
      ],
      rows: [
        { label: "挑选", value: `${result.picked.length} / ${params.count} 张（候选 ${candidates.length}）` },
        { label: "挑选规则", value: `${PICK_CRAFTS.get(params.pick_craft).title}（${result.rule}）` },
        { label: "画面模型", value: model },
        { label: "种子", value: seed },
      ],
    },
    {
      kind: "SECTION",
      title: "参数",
      summary: `颜色数 ${given(params.colors)}，区域数 ${given(params.regions)}`,
      collapsed: true,
      blocks: [
        {
          kind: "TABLE",
          columns: [
            { key: "label", label: "旋钮" },
            { key: "value", label: "给定" },
          ],
          rows: (["colors", "regions", "coupling", "outline_width", "weight_sigma", "symmetry"] as const).map((k) => ({
            label: k,
            value: given(params[k]),
          })),
        },
      ],
    },
    {
      kind: "SECTION",
      title: "候选",
      summary: candidates.map((c, i) => verdict(c, i, result).split("：")[0]).join("、"),
      blocks: [
        {
          kind: "IMAGES",
          title: "候选图",
          images: candidates.map((c, i) => ({
            label: `候选 ${i + 1}`,
            caption: verdict(c, i, result).slice(0, 200),
            highlight: result.picked.includes(i),
            source: inlineGrid(c),
          })),
        },
        {
          kind: "TABLE",
          title: "旋钮与读数",
          columns: [
            { key: "n", label: "候选" },
            { key: "knobs", label: "颜色数 / 区域数 / 耦合强度 / 描边宽度 / 权重离散度 / 镜像对称" },
            { key: "loss", label: "画面损失" },
            { key: "big_share", label: "大区域占比" },
            { key: "locked", label: "门控占比" },
            { key: "region_cv", label: "区域面积变异系数" },
            { key: "max_gate_share", label: "单锁最大门控占比" },
            { key: "lock_depth", label: "锁钥嵌套深度" },
            { key: "verdict", label: "判定" },
          ],
          rows: candidates.map((c, i) => ({
            n: i + 1,
            knobs: `${c.knobs.colors} / ${c.knobs.regions} / ${c.knobs.coupling} / ${c.knobs.outline_width} / ${c.knobs.weight_sigma} / ${c.knobs.symmetry === "mirror" ? "对称" : "不对称"}`,
            loss: Math.round(c.evaluation.picture.loss * 100) / 100,
            big_share: percent(c.evaluation.picture.values.big_share),
            locked: percent(c.evaluation.picture.values.locked as number),
            region_cv: c.evaluation.structure.regionCv,
            max_gate_share: percent(c.evaluation.structure.maxGateShare),
            lock_depth: c.evaluation.structure.lockDepth,
            verdict: verdict(c, i, result),
          })),
        },
      ],
    },
  ];
}

/** 程序生图（B2-0016 §5）：按种子与结构旋钮直接构造网格，共用评估器评估、共用选择器挑选后落件；免费、可整段重跑。 */
export const artProcedural = defineJob({
  type: `bead_bus2.${PROCEDURAL.key}`,
  title: PROCEDURAL.title,
  description:
    "按种子与结构旋钮（颜色数、区域数、Potts 耦合强度、描边宽度、权重离散度、镜像对称）直接构造铺满的珠子网格：加权 Voronoi 区域生长分区、Potts 着色、按需描边；出若干候选（默认 4），用共用评估器量（准入、画面读数、结构读数，保真分缺项），按挑选规则挑出若干张（默认 2）落成画作。旋钮可给定值、区间或不填，区间与不填时按候选由种子抽；同参数同种子同图，免费",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "artwork",
  max_items: 16,
  errors: ["BEAD_BUS2_ARTWORK_NOT_ADMITTED"],
  params: ArtProceduralParams,
  timeout_ms: 120_000,
  execute: executeArtProcedural,
});
