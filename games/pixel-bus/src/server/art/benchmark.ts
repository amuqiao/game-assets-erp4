// 竞品基准（B2-0006 §9.1）：评估结果里「拿来和竞品比」的读数，按关心的问题分组；竞品 38×52 原图每项的 P10 / P50 / P90
// 是数据常量（`reference-data.ts` 的 `RIVAL_BENCHMARK`）。报告用它画「与竞品对比」：每项读数换算到竞品区间上（P10 = 0、
// P90 = 1），一眼看出哪项差、差多少。只作参照，不参与判定（判定是画面模型的区间）。
import type { ReportBlock } from "@erp4/sdk";
import type { Grid } from "../../shared/artwork/image.ts";
import { textureOf } from "../../shared/artwork/texture.ts";
import type { Evaluation } from "./evaluate.ts";
import { RIVAL_BENCHMARK } from "./reference-data.ts";

export const BENCHMARK_TOPICS = ["画作可选色", "每层可选色", "区域分块", "纹理", "画风", "锁"] as const;
export type BenchmarkTopic = (typeof BENCHMARK_TOPICS)[number];

/** 一项基准读数：键、中文名（行业术语，B2-0006 指标总表）、所属问题、是否评估指标。 */
export interface BenchmarkMetric {
  readonly key: string;
  readonly title: string;
  readonly topic: BenchmarkTopic;
  readonly judged: boolean;
}

export const BENCHMARK_METRICS: readonly BenchmarkMetric[] = [
  { key: "colors", title: "颜色数", topic: "画作可选色", judged: false },
  { key: "color_entropy", title: "颜色分布熵", topic: "画作可选色", judged: false },
  { key: "colorfulness", title: "色彩度", topic: "画作可选色", judged: false },
  { key: "choice_1", title: "分支因子·开局", topic: "每层可选色", judged: true },
  { key: "choice_2", title: "分支因子·前段", topic: "每层可选色", judged: true },
  { key: "choice_3", title: "分支因子·中段", topic: "每层可选色", judged: true },
  { key: "choice_4", title: "分支因子·后段", topic: "每层可选色", judged: true },
  { key: "choice_5", title: "分支因子·残局", topic: "每层可选色", judged: true },
  { key: "row_colors", title: "每行颜色数", topic: "每层可选色", judged: true },
  { key: "narrow", title: "低分支步占比", topic: "每层可选色", judged: false },
  { key: "mean_region", title: "平均区域面积", topic: "区域分块", judged: true },
  { key: "big_share", title: "大区域占比", topic: "区域分块", judged: true },
  { key: "top_region", title: "最大区域占比", topic: "区域分块", judged: false },
  { key: "region_cv", title: "区域面积变异系数", topic: "区域分块", judged: false },
  { key: "area_w1", title: "区域面积分布距离", topic: "区域分块", judged: true },
  { key: "noise", title: "孤立像素率", topic: "纹理", judged: true },
  { key: "edge_density", title: "边缘密度", topic: "纹理", judged: false },
  { key: "pattern_kl", title: "局部模式 KL 散度", topic: "纹理", judged: true },
  { key: "flat_noise", title: "平坦区孤点占比", topic: "纹理", judged: true },
  { key: "outline_coverage", title: "描边覆盖率", topic: "纹理", judged: false },
  { key: "eff_colors", title: "有效色数", topic: "画风", judged: true },
  { key: "mirror", title: "左右镜像率", topic: "画风", judged: true },
  { key: "edge_de", title: "边界平均色差", topic: "画风", judged: true },
  { key: "hard_edges", title: "硬边占比", topic: "画风", judged: true },
  { key: "occluded_share", title: "遮挡占比", topic: "锁", judged: true },
  { key: "locked", title: "门控占比", topic: "锁", judged: false },
  { key: "lock_depth", title: "锁钥嵌套深度", topic: "锁", judged: false },
  { key: "max_gate_share", title: "单锁最大门控占比", topic: "锁", judged: false },
];

/** 一张网格在各基准项上的读数（取自评估结果，边缘密度与颜色数由网格量）。 */
export function benchmarkValues(grid: Grid, e: Evaluation): Record<string, number> {
  const v = e.picture.values;
  const colors = new Set(grid.rows.join("").replaceAll(".", "")).size;
  return {
    colors,
    color_entropy: e.structure.colorEntropy,
    colorfulness: e.structure.colorfulness,
    choice_1: v.choice_1,
    choice_2: v.choice_2,
    choice_3: v.choice_3,
    choice_4: v.choice_4,
    choice_5: v.choice_5,
    row_colors: v.row_colors,
    narrow: v.narrow,
    mean_region: v.mean_region,
    big_share: v.big_share,
    top_region: v.top_region,
    region_cv: e.structure.regionCv,
    area_w1: e.reference.areaW1,
    noise: v.noise,
    edge_density: textureOf(grid).edgeDensity,
    pattern_kl: e.reference.patternKl,
    flat_noise: v.flat_noise,
    outline_coverage: e.structure.outlineCoverage,
    eff_colors: v.eff_colors,
    mirror: v.mirror,
    edge_de: v.edge_de,
    hard_edges: v.hard_edges,
    occluded_share: v.occluded_share,
    locked: v.locked,
    lock_depth: e.structure.lockDepth,
    max_gate_share: e.structure.maxGateShare,
  };
}

/** 读数换算到竞品区间上：P10 = 0、P90 = 1；P10 = P90 时按 ±0.5 展开。 */
export function benchmarkPosition(key: string, value: number): number {
  const b = RIVAL_BENCHMARK[key];
  if (b === undefined) throw new RangeError(`no benchmark for ${key}`);
  const [p10, , p90] = b;
  const [lo, hi] = p90 - p10 < 1e-9 ? [p10 - 0.5, p90 + 0.5] : [p10, p90];
  return (value - lo) / (hi - lo);
}

/** 图上的横轴范围：离区间太远的贴边，悬停看实际值。 */
const POSITION = { min: -3, max: 4 } as const;
const clamp = (x: number) => Math.round(Math.min(POSITION.max, Math.max(POSITION.min, x)) * 100) / 100;
const fmt = (v: number) => (Number.isInteger(v) ? String(v) : String(Math.round(v * 1000) / 1000));

/** 竞品基准差多少：在竞品 P10–P90 之外的项数（38×52 才有基准）。 */
export function benchmarkOutside(values: Readonly<Record<string, number>>): number {
  return BENCHMARK_METRICS.filter((m) => {
    const x = benchmarkPosition(m.key, values[m.key] as number);
    return x < 0 || x > 1;
  }).length;
}

/**
 * 「与竞品对比」图：每行一项读数（按问题分组，★ 为评估指标），横轴是竞品区间上的位置（灰带 = 竞品 P10–P90），点是
 * 本次挑中的画作与竞品中位数。
 */
export function benchmarkChart(
  picked: readonly { label: string; values: Readonly<Record<string, number>> }[],
): ReportBlock {
  const shown = picked.slice(0, 7);
  const label = (m: BenchmarkMetric) => `${m.topic} · ${m.title}${m.judged ? " ★" : ""}`;
  const categories = BENCHMARK_METRICS.map(label);
  const point = (m: BenchmarkMetric, value: number) => {
    const [p10, p50, p90] = RIVAL_BENCHMARK[m.key] as readonly [number, number, number];
    return {
      x: clamp(benchmarkPosition(m.key, value)),
      y: label(m),
      note: `${m.title} ${fmt(value)}；竞品 P10 / P50 / P90：${fmt(p10)} / ${fmt(p50)} / ${fmt(p90)}`,
    };
  };
  return {
    kind: "CHART",
    title: "与竞品对比",
    // 只写项数、按图例顺序：画作名已在图例里，逐张写名字会超过摘要的长度上限。
    summary: `在竞品 P10–P90 之外的项数（共 ${BENCHMARK_METRICS.length} 项）：${shown
      .map((p) => benchmarkOutside(p.values))
      .join("、")}`,
    x: { title: "竞品区间上的位置（0 = P10，1 = P90）", scale: "NUMBER", min: POSITION.min, max: POSITION.max },
    y: { title: "读数", scale: "CATEGORY", categories },
    series: [
      {
        name: "竞品中位数",
        mark: "POINT",
        emphasis: "MUTED",
        points: BENCHMARK_METRICS.map((m) => point(m, (RIVAL_BENCHMARK[m.key] as readonly number[])[1] as number)),
      },
      ...shown.map((p) => ({
        name: p.label,
        mark: "POINT" as const,
        points: BENCHMARK_METRICS.map((m) => point(m, p.values[m.key] as number)),
      })),
    ],
    bands: [{ axis: "X", from: 0, to: 1, name: "竞品 P10–P90" }],
  };
}
