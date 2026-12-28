// 与竞品参考分布的距离（B2-0006 §9.1）：定义在 `shared/features/reference.ts`，竞品合并分布是数据（`reference-data.ts`）。
// 画面模型（38 宽两档作上限守卫）、评估器、画作属性与工具共用这一处。

import type { Grid } from "../../shared/artwork/image.ts";
import { areaW1, patternKl } from "../../shared/features/index.ts";
import { RIVAL_REFERENCE } from "./reference-data.ts";

export interface ReferenceDistances {
  /** 局部模式 KL 散度（双向平均），越小局部纹理越像竞品。 */
  readonly patternKl: number;
  /** 区域面积分布距离：一维 Wasserstein，越小区域大小的分布越像竞品。 */
  readonly areaW1: number;
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;

/** 三位小数。 */
export const referenceDistances = (grid: Grid): ReferenceDistances => ({
  patternKl: round3(patternKl(RIVAL_REFERENCE, grid)),
  areaW1: round3(areaW1(RIVAL_REFERENCE, grid)),
});
