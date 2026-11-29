// 曲线与档位阶梯的平台声明（B2-0008 §4–§5）：由共用的档位表与曲线行生成，生成器与阶梯读同一张表，不会漂移。
import type { Condition, CurveDeclaration, CurveRow, GradeDeclaration } from "@erp4/sdk";
import { type CurveRowSpec, CYCLE_ROWS, INITIAL_ROWS, rowColumns, TIERS, type Tier } from "../shared/index.ts";

const rowOf = (row: CurveRowSpec): CurveRow => ({
  key: row.key,
  match: { grade: row.tier },
  ranges: { cars: row.cars, colors: row.colors, columns: rowColumns(row) },
});

/** 册里第 k 个关卡取曲线第 k 行；分配算子 `level_curve` 与导出器共用（ADR-0026 §4）。 */
export const levelCurve: CurveDeclaration = {
  product: "level",
  initial: INITIAL_ROWS.map(rowOf),
  cycle: CYCLE_ROWS.map(rowOf),
};

/** 一档的条件：每种列数一组（组间 OR），组内是量与三个判档指标（AND）。 */
function gradeOf(tier: Tier): GradeDeclaration {
  return {
    id: tier.id,
    title: tier.title,
    groups: tier.shapes.map((shape): Condition[] => [
      { attribute: "colors", op: "RANGE", value: tier.colors },
      { attribute: "cars", op: "RANGE", value: shape.cars },
      { attribute: "columns", op: "RANGE", value: shape.columns },
      { attribute: "max_seats", op: "RANGE", value: tier.seats },
      { attribute: "wait_capacity", op: "EQ", value: tier.waitCapacity },
      { attribute: "p_greedy", op: "RANGE", value: tier.pGreedy },
      { attribute: "p_rand", op: "RANGE", value: tier.pRand },
      { attribute: "critical", op: "RANGE", value: tier.critical },
    ]),
  };
}

/** 关卡产品的默认阶梯：挑战、休闲、入门（件取第一个满足的档）。 */
export const LEVEL_GRADES: readonly GradeDeclaration[] = [...TIERS].reverse().map(gradeOf);
