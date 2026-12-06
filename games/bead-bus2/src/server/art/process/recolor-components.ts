import { labelRegions, neighbours, paint, paletteIndex, pickColor, usedColors } from "./regions.ts";
import type { ProcessContext, ProcessInput, ProcessStrategy } from "./strategy.ts";

export const RECOLOR = {
  /** 碎块占全部珠子的下限。 */
  piece: 0.02,
  delta: [8, 25] as const,
  lightness: 10,
  apart: 15,
} as const;

export const recolorComponents: ProcessStrategy = {
  key: "recolor_components",
  version: 1,
  title: "分块换色",
  variable: true,
  focusable: false,
  apply({ grid, size }: ProcessInput, { rng }: ProcessContext) {
    const regions = labelRegions(grid);
    const beads = regions.blocks.reduce((sum, b) => sum + b.size, 0);
    const byColor = new Map<string, number[]>();
    regions.blocks.forEach((b, id) => {
      if (b.edges === 0 || b.size < RECOLOR.piece * beads) return;
      byColor.set(b.color, [...(byColor.get(b.color) ?? []), id]);
    });
    const used = new Set(usedColors(grid));
    const changes = new Map<number, string>();
    const notes: string[] = [];
    for (const color of [...byColor.keys()].sort((a, b) => paletteIndex(a) - paletteIndex(b))) {
      const pieces = (byColor.get(color) as number[]).sort(
        (a, b) => (regions.blocks[b]?.size as number) - (regions.blocks[a]?.size as number) || a - b,
      );
      if (pieces.length < 2) continue;
      const given: string[] = [];
      for (const id of pieces.slice(1)) {
        const around = neighbours(regions, grid, id).map(
          (n) => (changes.get(regions.blocks[n]?.cells[0] as number) ?? regions.blocks[n]?.color) as string,
        );
        const next = pickColor({
          from: color,
          neighbours: [...around, ...given],
          used,
          max: size.colors.max,
          lo: RECOLOR.delta[0],
          hi: RECOLOR.delta[1],
          target: 10 + rng.below(13),
          apart: RECOLOR.apart,
          lightness: RECOLOR.lightness,
        });
        if (next === null) continue;
        given.push(next);
        used.add(next);
        for (const p of regions.blocks[id]?.cells ?? []) changes.set(p, next);
      }
      if (given.length > 0) notes.push(`${color} 的 ${given.length} 块碎块换成 ${given.join("、")}`);
    }
    return {
      grid: paint(grid, changes),
      changed: changes.size,
      note: notes.length === 0 ? "没有可换色的碎块" : notes.join("；"),
    };
  },
};
