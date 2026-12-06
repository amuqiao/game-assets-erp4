// 评估器（B2-0006 §9）：所有出画链路共用的同一把尺子。一张候选网格 → 准入逐条 + 画面模型的读数、损失与命中 + 结构
// 读数 + 参考分布距离（与竞品合并分布比，§9.1）。纯函数、确定；各链路直接调它，工具 `artwork_evaluate` 只是对外入口。保真分没有原图可比时传 null（缺项）。
import { type StructureReadings, structureReadings } from "../../shared/features/index.ts";
import { admissionChecks, type Check, failedChecks } from "./admission.ts";
import type { Grid } from "./image.ts";
import { assessPicture, type PictureAssessment } from "./picture/index.ts";
import type { ReferenceDistances } from "./reference.ts";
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

/**
 * 评估器的画面层模拟局数：比加工回环用的默认局数（64）多，读数抖动小（64 局时同一张画的分段可选色可差到 0.3 色，
 * 256 局时约 0.1 色），每张约 50 毫秒；回环里要量很多步，仍用默认局数。
 */
export const EVALUATE_GAMES = 256;

export function evaluate(grid: Grid, size: ArtSize, fidelity: number | null): Evaluation {
  const checks = admissionChecks(grid, size);
  const picture = assessPicture(grid, size, fidelity, undefined, EVALUATE_GAMES);
  return {
    checks,
    problems: failedChecks(checks),
    picture,
    structure: structureReadings(grid),
    // 画面模型已量过（38 宽两档进损失作上限守卫），这里直接取。
    reference: { patternKl: picture.values.pattern_kl, areaW1: picture.values.area_w1 },
  };
}
