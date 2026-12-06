// 策略「点缀」（R65）：可选色按层取量后，差的多是天空、草地、纯色身体这种一整片单色——那几层剥到的前沿上只有一两种
// 颜色。插画里同样的地方常画云朵、草丛、斑纹：在这一片里错落放一些 2–5 格宽、2 行高的小斑块，换成 1–2 种同色系近色。
// 斑块沿横向错开排，前沿上就多出颜色；斑块都 ≥ 2 珠且彼此隔开，不造孤点、不连成新的大块；斑块的格不挨着与斑块同色
// 的别的块，不会和邻块并成一块。
// - 只点缀背景（`isBackground`）：点在主体身上像长了斑，不像有意画的（R65 自查）；
// - 目标：落点里格数最多的背景块（不给落点时取最大的背景块），落点里至少 `PATCH.min` 格；
// - 斑块排成交错格阵（横距 `spacing[0]`、纵距 `spacing[1]`，奇数行错开半格），格阵原点与斑块宽度按种子取，只落在
//   目标块与落点里，落进去不足 2 格的斑块不放；
// - 颜色先找近色：同色系（色相角差 ≤ 40°）、与原色 CIEDE2000 色差在 [8, 25]、明度差 ≤ 15、两种斑块色彼此色差
//   ≥ 12，颜色数不超尺寸上限，色差目标按种子在 [10, 22] 取；豆子调色板只有 25 色，白、藏青、天蓝一类常没有近色，
//   这时从画里已用的颜色里按色差从小到大补（色差 ≤ `accent_max`；同色系放宽到 60°，或比底色浅的无彩色——天蓝上的
//   白云、藏青上的灰白星点；不用画里最深的颜色，那多半是描边）。
//   都找不到就不动。
import type { SplitMix64 } from "../../../shared/random.ts";
import type { Grid } from "../image.ts";
import type { ArtSize } from "../sizes.ts";
import {
  isBackground,
  isNeutral,
  keyDistance,
  labelRegions,
  lightness,
  paint,
  pickColor,
  sameFamily,
  usedColors,
} from "./regions.ts";
import { inFocus, type ProcessFocus, type ProcessStrategy } from "./strategy.ts";

export const PATCH = {
  /** 目标块在落点里至少几格。 */
  min: 40,
  /** 斑块格阵的横距、纵距（格）；斑块宽 2–5 格、高 2 行。 */
  spacing: [6, 4] as const,
  width: [2, 5] as const,
  height: 2,
  /** 斑块色几种。 */
  colors: 2,
  family: 40,
  delta: [8, 25] as const,
  lightness: 15,
  apart: 12,
  /** 画里已用色补位时与原色的色差上限、同色系的色相角差上限。 */
  accent_max: 40,
  accent_family: 60,
} as const;

export const scatterPatches: ProcessStrategy = {
  key: "scatter_patches",
  version: 1,
  title: "点缀",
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
    if (block === undefined || most < PATCH.min) return { grid, changed: 0, note: "没有成片的背景可点缀" };

    const used = new Set(usedColors(grid));
    const colors: string[] = [];
    for (let k = 0; k < PATCH.colors; k++) {
      const color = pickColor({
        from: block.color,
        neighbours: colors,
        used,
        max: size.colors.max,
        lo: PATCH.delta[0],
        hi: PATCH.delta[1],
        target: 10 + rng.below(13),
        apart: PATCH.apart,
        lightness: PATCH.lightness,
        family: PATCH.family,
      });
      if (color === null) break;
      colors.push(color);
      used.add(color);
    }
    const darkest = [...used].reduce((a, c) => (lightness(c) < lightness(a) ? c : a));
    const accents = [...used]
      .filter((c) => c !== block.color && c !== darkest && !colors.includes(c))
      .map((c) => ({ c, d: keyDistance(block.color, c) }))
      .filter(({ d }) => d >= PATCH.delta[0] && d <= PATCH.accent_max)
      .filter(
        ({ c }) =>
          sameFamily(block.color, c, PATCH.accent_family) || (isNeutral(c) && lightness(c) > lightness(block.color)),
      )
      .sort((a, b) => a.d - b.d);
    for (const { c } of accents) {
      if (colors.length >= PATCH.colors) break;
      if (colors.every((o) => keyDistance(o, c) >= PATCH.apart)) colors.push(c);
    }
    if (colors.length === 0) return { grid, changed: 0, note: "没有合适的点缀色" };

    const all = grid.rows.join("");
    /** 这一格挨着块外颜色为 c 的格。 */
    const touches = (p: number, c: string) => {
      const x = p % width;
      return [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width].some(
        (q) => q >= 0 && q < all.length && regions.ids[q] !== target && all[q] === c,
      );
    };
    const open = new Set(inFocus(block.cells, focus));
    const xs = [...open].map((p) => p % width);
    const ys = [...open].map((p) => Math.floor(p / width));
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const [dx, dy] = PATCH.spacing;
    const ox = rng.below(dx);
    const oy = rng.below(dy);
    const changes = new Map<number, string>();
    let patches = 0;
    for (let row = 0, y = y0 + oy - dy; y <= y1; row++, y += dy) {
      for (let x = x0 + ox - dx + (row % 2 === 1 ? dx >> 1 : 0); x <= x1; x += dx) {
        const w = PATCH.width[0] + rng.below(PATCH.width[1] - PATCH.width[0] + 1);
        const cells: number[] = [];
        for (let yy = y; yy < y + PATCH.height; yy++)
          for (let xx = x; xx < x + w; xx++) {
            if (xx < 0 || yy < 0 || xx >= width || yy >= grid.height) continue;
            const p = yy * width + xx;
            if (open.has(p)) cells.push(p);
          }
        if (cells.length < 2) continue;
        const color = colors[patches % colors.length] as string;
        const fit = cells.filter((p) => !touches(p, color));
        if (fit.length < 2) continue;
        for (const p of fit) changes.set(p, color);
        patches += 1;
      }
    }
    if (changes.size === 0) return { grid, changed: 0, note: "斑块都落不进这一片" };
    return {
      grid: paint(grid, changes),
      changed: changes.size,
      note: `${block.color} 上点缀 ${patches} 块（${colors.join("、")}）`,
    };
  },
};
