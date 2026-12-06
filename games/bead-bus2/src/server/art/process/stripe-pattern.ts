// 策略「斜纹」（R65）：竞品常给大片背景铺纹样（斜条、格纹）。斜条穿过每一行，前沿上就多一种颜色；又把一整片背景切成
// 一条条窄带（4 邻接下宽 2 的斜条能把两侧隔开），大块占比随之下降。
// - 目标：背景（`isBackground`）里落点里格数最多的块（不给落点时取这种块里最大的），落点里至少 `STRIPE.min` 格；
// - 斜条：(x ± y) mod 周期 < 条宽 的格换成条纹色，方向、周期（`period` 区间）、相位按种子取；只改目标块落在落点里的格；
// - 条纹色：同色系近色（色相角差 ≤ 40°、色差 [8, 25]、明度差 ≤ 15），找不到时在画里已用色里放宽（色差 ≤ 40、明度差
//   ≤ 30）；颜色数不超尺寸上限。找不到就不动。
import type { SplitMix64 } from "../../../shared/random.ts";
import type { Grid } from "../image.ts";
import type { ArtSize } from "../sizes.ts";
import { isBackground, labelRegions, paint, pickColor, usedColors } from "./regions.ts";
import { inFocus, type ProcessFocus, type ProcessStrategy } from "./strategy.ts";

export const STRIPE = {
  min: 40,
  /** 周期区间（格）与条宽。 */
  period: [6, 9] as const,
  width: 2,
  family: 40,
  delta: [8, 25] as const,
  lightness: 15,
  wide: { hi: 40, lightness: 30 },
} as const;

export const stripePattern: ProcessStrategy = {
  key: "stripe_pattern",
  version: 1,
  title: "斜纹",
  variable: true,
  focusable: true,
  apply(grid: Grid, size: ArtSize, rng: SplitMix64, focus?: ProcessFocus) {
    const { width } = grid;
    const regions = labelRegions(grid);
    let target = -1;
    let most = 0;
    regions.blocks.forEach((b, id) => {
      const n = inFocus(b.cells, focus).length;
      if (n > most && isBackground(b, grid)) [target, most] = [id, n];
    });
    const block = regions.blocks[target];
    if (block === undefined || most < STRIPE.min) return { grid, changed: 0, note: "没有成片的背景可铺纹" };
    const color = pickColor({
      from: block.color,
      neighbours: [],
      used: new Set(usedColors(grid)),
      max: size.colors.max,
      lo: STRIPE.delta[0],
      hi: STRIPE.delta[1],
      target: 10 + rng.below(13),
      apart: 0,
      lightness: STRIPE.lightness,
      family: STRIPE.family,
      wide: STRIPE.wide,
    });
    if (color === null) return { grid, changed: 0, note: "没有合适的条纹色" };
    const period = STRIPE.period[0] + rng.below(STRIPE.period[1] - STRIPE.period[0] + 1);
    const phase = rng.below(period);
    const sign = rng.below(2) === 0 ? 1 : -1;
    const changes = new Map<number, string>();
    for (const p of inFocus(block.cells, focus)) {
      const [x, y] = [p % width, Math.floor(p / width)];
      const k = (((x + sign * y + phase) % period) + period) % period;
      if (k < STRIPE.width) changes.set(p, color);
    }
    if (changes.size === 0) return { grid, changed: 0, note: "条纹落不进这一片" };
    return {
      grid: paint(grid, changes),
      changed: changes.size,
      note: `${block.color} 背景铺${sign > 0 ? "左" : "右"}斜纹 ${color}（周期 ${period}）`,
    };
  },
};
