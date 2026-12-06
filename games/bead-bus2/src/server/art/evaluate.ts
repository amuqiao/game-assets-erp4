// 评估器（B2-0016 §3）：所有出画链路共用的同一把尺子。一张候选网格 → 准入逐条 + 画面模型的读数、损失与命中 + 结构
// 读数。纯函数、确定；各链路直接调它，工具 `artwork_evaluate` 只是对外入口。保真分没有原图可比时传 null（缺项）。
import { type StructureReadings, structureReadings } from "../../shared/features/index.ts";
import { admissionChecks, type Check, failedChecks } from "./admission.ts";
import type { Grid } from "./image.ts";
import { assessPicture, type PictureAssessment } from "./picture/index.ts";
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
}

export function evaluate(grid: Grid, size: ArtSize, fidelity: number | null): Evaluation {
  const checks = admissionChecks(grid, size);
  return {
    checks,
    problems: failedChecks(checks),
    picture: assessPicture(grid, size, fidelity),
    structure: structureReadings(grid),
  };
}
