// 曲线与档位阶梯的平台声明（B2-0011）：由共用的阶梯表与曲线行生成。曲线只给分配算子与导出器（不进生产）；阶梯是关卡
// 产品的 `default_grades`，建件即判、可在工作台运行时改。
//   曲线行的过渡写法（B2-0011 §3，N3 补齐前）：SDK `CurveRow.match` 只能二选一，所以 `match` 只取档位，尺寸与机制
//   数量写进 `ranges`（尺寸 → `width` / `height` 区间，机制 → `mech_<种类>` 区间）；这些约束是软的，由导出器第 4 项兜底。
import type { CurveDeclaration, CurveRange, CurveRow, GradeDeclaration } from "@erp4/sdk";
import {
  type CurveRowSpec,
  CYCLE_ROWS,
  INITIAL_ROWS,
  MECHANISM_KINDS,
  sizePreset,
  tierLadder,
} from "../shared/index.ts";
import { DIFFICULTY_MODELS } from "./registries.ts";

const spanOf = (values: readonly number[]): CurveRange => ({ min: Math.min(...values), max: Math.max(...values) });

/** 一行的平台形态：档位硬匹配，尺寸与机制数量进 `ranges`。 */
export function curveRowOf(spec: CurveRowSpec): CurveRow {
  const presets = spec.sizes.map(sizePreset);
  const ranges: Record<string, CurveRange> = {
    width: spanOf(presets.map((p) => p.width)),
    height: spanOf(presets.map((p) => p.height)),
  };
  for (const kind of MECHANISM_KINDS) {
    const range = spec.mechanisms[kind];
    if (range !== undefined) ranges[`mech_${kind}`] = { min: range[0], max: range[1] };
  }
  return { key: spec.key, match: { grade: spec.tier }, ranges };
}

/** 册里第 k 个关卡取曲线第 k 行；分配算子 `level_curve` 与导出器共用（ADR-0026 §4）。 */
export const levelCurve: CurveDeclaration = {
  product: "level",
  initial: INITIAL_ROWS.map(curveRowOf),
  cycle: CYCLE_ROWS.map(curveRowOf),
};

/** 关卡产品的默认阶梯（教学、挑战、休闲、入门；件取第一个满足的档）。 */
export const LEVEL_GRADES: readonly GradeDeclaration[] = tierLadder(DIFFICULTY_MODELS.entries).map((tier) => ({
  id: tier.id,
  title: tier.title,
  groups: tier.groups,
}));
