// 画作特征（B2-0006）：静态剥层、每色遮挡度、颜色依赖与难度上限估计。纯整数、确定；与种子无关，按给定的 Smax
// 拆车（画作属性用预设默认 Smax；关卡属性按合并到 N 后的网格与规格 Smax 重算）。只报告、不拦截。

import { Geometry } from "../core/rules/board.ts";
import { beadCounts, deriveFleet, splitColor } from "../fleet.ts";
import { ceilingDock } from "./ceiling.ts";
import { colorDependencies, type DependencyEdge } from "./dependency.ts";
import type { Grid } from "./grid.ts";
import { occlusion } from "./occlusion.ts";
import { type ColorLayers, staticPeel } from "./peel.ts";

export * from "./ceiling.ts";
export * from "./color-core.ts";
export * from "./dependency.ts";
export * from "./grid.ts";
export * from "./lock.ts";
export * from "./occlusion.ts";
export * from "./peel.ts";
export * from "./picture.ts";
export * from "./reference.ts";
export * from "./structure.ts";

export interface ColorFeature extends ColorLayers {
  readonly key: string;
  readonly beads: number;
  /** 0–1 024。 */
  readonly occlusion: number;
  /** 按 Smax 拆出的车数。 */
  readonly cars: number;
}

export interface ArtworkFeatures {
  /** 静态剥层的层数 K。 */
  readonly layers: number;
  /** 每层每色的珠子数（`perLayer[k][颜色编号]`，颜色编号按键的字母序）。 */
  readonly perLayer: readonly (readonly number[])[];
  readonly colors: readonly ColorFeature[];
  readonly dependencies: readonly DependencyEdge[];
  readonly dependencyCycles: number;
  readonly dependencyDepth: number;
  readonly occludedColors: number;
  readonly occludedCars: number;
  readonly maxOcclusion: number;
  readonly ceilingDock: number;
  readonly trapPotential: number;
}

export function artworkFeatures(grid: Grid, seatCap: number): ArtworkFeatures {
  const geometry = new Geometry(grid.width, grid.height, grid.rows);
  const counts = beadCounts(grid.rows);
  const fleet = deriveFleet(counts, seatCap);
  const peel = staticPeel(geometry);
  const occ = occlusion(geometry);
  const deps = colorDependencies(geometry);
  const colors = geometry.colorKeys.map(
    (key, i): ColorFeature => ({
      key,
      beads: counts[key] as number,
      occlusion: occ[i] as number,
      cars: splitColor(counts[key] as number, seatCap).length,
      ...(peel.colors[i] as ColorLayers),
    }),
  );
  const occluded = colors.filter((c) => c.occlusion > 0);
  return {
    layers: peel.layers,
    perLayer: peel.perLayer,
    colors,
    dependencies: deps.edges,
    dependencyCycles: deps.cycles,
    dependencyDepth: deps.depth,
    occludedColors: occluded.length,
    occludedCars: occluded.reduce((sum, c) => sum + c.cars, 0),
    maxOcclusion: Math.max(0, ...occ),
    ceilingDock: ceilingDock(geometry, fleet, peel),
    trapPotential: deps.cycles + occluded.length,
  };
}
