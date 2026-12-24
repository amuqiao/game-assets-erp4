// 出画链路「程序生图」（B2-0016 §5）：`pixel_bus.art_procedural` 的执行体。LEAF、免费、可整段重跑：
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
import { SplitMix64, splitMix64 } from "../../../shared/core/random.ts";
import { JOB_NAMESPACE } from "../../../shared/game.ts";
import { ArtProceduralParams } from "../../job-schemas.ts";
import { percent } from "../../make/report-format.ts";
import { artworkAttributes, artworkPng, PNG_MEDIA_TYPE } from "../artwork-file.ts";
import { benchmarkChart, benchmarkValues } from "../benchmark.ts";
import type { ChainInfo } from "../chains/kit.ts";
import { type Evaluation, evaluate } from "../evaluate.ts";
import { PICK_CRAFTS, type PickResult, pickArtworks } from "../pick-craft.ts";
import { pictureModelRef } from "../picture/index.ts";
import { reportFile } from "../report.ts";
import {
  admissionRow,
  candidateReadingsTable,
  conclusionTable,
  configSection,
  numberSteps,
  pictureRow,
  step,
} from "../report-parts.ts";
import { type ArtSize, artSizeByKey } from "../sizes.ts";
import { type Generated, generate } from "./generate.ts";
import { type Knobs, resolveKnobs, SYMMETRY_TITLES, type Symmetry } from "./knobs.ts";

export { type Generated, GIBBS_ROUNDS, generate, partition } from "./generate.ts";
export * from "./knobs.ts";

type Params = z.output<typeof ArtProceduralParams>;

/** 链路身份（画作属性 `chain`、`chain_version`；B2-0016 §7 清单）。 */
export const PROCEDURAL: ChainInfo = {
  key: "art_procedural",
  title: "程序绘制 · 抽象色块",
  version: 2,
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
      "PIXEL_BUS_ARTWORK_NOT_ADMITTED",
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

/** 旋钮的中文名（与参数的 `title` 一致）。 */
const KNOB_TITLES = {
  colors: "颜色数",
  regions: "区域数",
  coupling: "Potts 耦合强度",
  outline_width: "描边宽度",
  weight_sigma: "权重离散度",
  symmetry: "对称",
} as const;

/** 报告（B2-0016 §5，ADR-0023 §2）：结论（挑选、准入、每张的画面规格）与竞品对比常显；步骤：参数 → 候选与挑选 → 生效配置。一次产出的几张画作共用同一份。 */
export function proceduralReport(
  params: Params,
  seed: number,
  candidates: readonly ProceduralCandidate[],
  result: PickResult,
): ReportBlock[] {
  const size = artSizeByKey(params.size);
  const first = candidates[result.picked[0] ?? 0] as ProceduralCandidate;
  const resolved = first.evaluation.picture.resolved;
  const given = (v: unknown) => (v === undefined ? "按候选抽" : Array.isArray(v) ? `${v.join("–")}` : String(v));
  const symmetry = (v: string) => SYMMETRY_TITLES[v as Symmetry] ?? v;
  return numberSteps([
    conclusionTable([
      {
        item: "挑选",
        requirement: `从 ${candidates.length} 张候选挑 ${params.count} 张（${PICK_CRAFTS.get(params.pick_craft).title}）`,
        measured: `挑中 ${result.picked.length} 张：${result.picked.map((i) => `候选 ${i + 1}`).join("、")}`,
        verdict: result.picked.length === params.count ? "足数" : "不足",
      },
      admissionRow([]),
      ...result.picked.map((i) =>
        pictureRow((candidates[i] as ProceduralCandidate).evaluation.picture, `·候选 ${i + 1}`),
      ),
    ]),
    ...(size.key === "s38x52"
      ? [
          benchmarkChart(
            result.picked.map((i) => {
              const c = candidates[i] as ProceduralCandidate;
              return { label: proceduralTitle(seed, i), values: benchmarkValues(c.generated.grid, c.evaluation) };
            }),
          ),
        ]
      : []),
    step("参数", `颜色数 ${given(params.colors)}，区域数 ${given(params.regions)}`, [
      {
        kind: "TABLE",
        columns: [
          { key: "label", label: "旋钮" },
          { key: "value", label: "给定" },
        ],
        rows: (Object.keys(KNOB_TITLES) as (keyof typeof KNOB_TITLES)[]).map((k) => ({
          label: KNOB_TITLES[k],
          value: k === "symmetry" && typeof params[k] === "string" ? symmetry(params[k]) : given(params[k]),
        })),
      },
    ]),
    step("候选与挑选", candidates.map((c, i) => verdict(c, i, result).split("：")[0]).join("、"), [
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
        title: "旋钮与结构读数",
        columns: [
          { key: "n", label: "候选" },
          ...(Object.keys(KNOB_TITLES) as (keyof typeof KNOB_TITLES)[]).map((k) => ({ key: k, label: KNOB_TITLES[k] })),
          { key: "region_cv", label: "区域面积变异系数" },
          { key: "max_gate_share", label: "单锁最大门控占比" },
          { key: "lock_depth", label: "锁钥嵌套深度" },
        ],
        rows: candidates.map((c, i) => ({
          n: `候选 ${i + 1}`,
          colors: c.knobs.colors,
          regions: c.knobs.regions,
          coupling: c.knobs.coupling,
          outline_width: c.knobs.outline_width,
          weight_sigma: c.knobs.weight_sigma,
          symmetry: symmetry(c.knobs.symmetry),
          region_cv: c.evaluation.structure.regionCv,
          max_gate_share: percent(c.evaluation.structure.maxGateShare),
          lock_depth: c.evaluation.structure.lockDepth,
        })),
      },
      candidateReadingsTable(
        candidates.map((c, i) => ({
          label: `候选 ${i + 1}`,
          picture: c.evaluation.picture,
          verdict: verdict(c, i, result),
        })),
      ),
    ]),
    configSection([
      { label: "生成工艺", value: `${PROCEDURAL.title}（${PROCEDURAL.key}，版本 ${PROCEDURAL.version}）` },
      { label: "画面模型", value: `${pictureModelRef(resolved.model)}，区间 ${resolved.profile}` },
      { label: "挑选规则", value: `${PICK_CRAFTS.get(params.pick_craft).title}（${result.rule}）` },
      { label: "尺寸", value: size.title },
      { label: "种子", value: seed },
    ]),
  ]);
}

/** 程序生图（B2-0016 §5）：按种子与结构旋钮直接构造网格，共用评估器评估、共用选择器挑选后落件；免费、可整段重跑。 */
export const artProcedural = defineJob({
  type: `${JOB_NAMESPACE}.${PROCEDURAL.key}`,
  title: PROCEDURAL.title,
  description: "免费生成抽象色块，用于测试画面结构和关卡难度。",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "artwork",
  max_items: 16,
  flow: [
    {
      key: "draw",
      title: "绘制抽象色块候选",
      kind: "JOB",
      after: [],
      note: "按尺寸和种子生成候选，计算结构读数并挑选。用于标定，成品与读数一起保存。",
    },
  ],
  errors: ["PIXEL_BUS_ARTWORK_NOT_ADMITTED"],
  params: ArtProceduralParams,
  timeout_ms: 120_000,
  execute: executeArtProcedural,
});
