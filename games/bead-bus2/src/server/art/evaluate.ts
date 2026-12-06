// 评估器（B2-0006 §9）：所有出画链路共用的同一把尺子。一张候选网格 → 准入逐条 + 画面模型的读数、损失与命中 + 结构
// 读数 + 参考分布距离（与竞品合并分布比，§9.1）。纯函数、确定；各链路直接调它，工具 `artwork_evaluate` 只是对外入口。保真分没有原图可比时传 null（缺项）。
import { areaW1, patternKl, type StructureReadings, structureReadings } from "../../shared/features/index.ts";
import { admissionChecks, type Check, failedChecks } from "./admission.ts";
import type { Grid } from "./image.ts";
import { assessPicture, type PictureAssessment } from "./picture/index.ts";
import { RIVAL_REFERENCE } from "./reference-data.ts";
import type { ArtSize } from "./sizes.ts";

export interface Evaluation {
  /** 准入逐条（B2-0005 §5）。 */
  readonly checks: readonly Check[];
  /** 没过的准入条目（中文）；空即准入。 */
  readonly problems: readonly string[];
  /** 画面模型的读数、损失与命中（B2-0006 §8）。 */
  readonly picture: PictureAssessment;
  /** 结构读数（只记录）。 */
  readonly structure: StructureReadings;
  /** 与竞品参考分布的距离（只记录，三位小数）。 */
  readonly reference: ReferenceDistances;
}

export interface ReferenceDistances {
  /** 局部模式 KL 散度：KL(竞品 ‖ 本图)，越小局部纹理越像竞品。 */
  readonly patternKl: number;
  /** 区域面积分布距离：一维 Wasserstein，越小区域大小的分布越像竞品。 */
  readonly areaW1: number;
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** 与竞品参考分布的距离（工具与画作属性共用）。 */
export const referenceDistances = (grid: Grid): ReferenceDistances => ({
  patternKl: round3(patternKl(RIVAL_REFERENCE, grid)),
  areaW1: round3(areaW1(RIVAL_REFERENCE, grid)),
});

export function evaluate(grid: Grid, size: ArtSize, fidelity: number | null): Evaluation {
  const checks = admissionChecks(grid, size);
  return {
    checks,
    problems: failedChecks(checks),
    picture: assessPicture(grid, size, fidelity),
    structure: structureReadings(grid),
    reference: referenceDistances(grid),
  };
}
