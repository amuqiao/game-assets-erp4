// 关卡同图色差检查（B2-0005 §3）：一关里用到的颜色两两 CIEDE2000 是否 ≥ `PICTURE_MIN_DELTA_E`。出关阶段由
// `mergeToN` 保证；本函数用来核对已发布的关卡（只报告，不改关、不删关），并列出重新出关时 `mergeToN` 会做的合并。

import type { Grid } from "../../shared/artwork/image.ts";
import { closestPair, type MergeStep, mergeToN } from "../../shared/artwork/merge.ts";
import { PICTURE_MIN_DELTA_E } from "../../shared/limits.ts";

export interface LevelDistinctReading {
  readonly id: number;
  /** 画作用到的颜色数。 */
  readonly colors: number;
  /** 最近的一对；不足两色为 null。 */
  readonly closest: { readonly pair: readonly [string, string]; readonly deltaE: number } | null;
  readonly ok: boolean;
  /** 不合格时重新出关会做的近色合并；合格时为空。 */
  readonly wouldMerge: readonly MergeStep[];
}

/** 读一关（颜色取画作格子里的颜色；出关保证车的颜色与画作一致）。 */
export function readLevelDistinct(level: { readonly id: number; readonly artwork: Grid }): LevelDistinctReading {
  const grid = level.artwork;
  const { rows } = grid;
  const closest = closestPair(grid);
  const colors = new Set(rows.join("").replaceAll(".", "")).size;
  const ok = closest === null || closest.deltaE >= PICTURE_MIN_DELTA_E;
  return { id: level.id, colors, closest, ok, wouldMerge: ok ? [] : mergeToN(grid, colors).steps };
}
