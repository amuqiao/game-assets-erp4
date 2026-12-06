// 合成（B2-0016 §7）：背景 + 主体 + 明暗 + 描边 → 一张铺满的网格。描边照 Aseprite 的 Outline 滤镜（`outline_filter.cpp`）：
// 「外描」——本身不属于图形、四邻（circle 矩阵）里有图形格的格改成描边色，所以描边不吃掉图形本身（1 格的眼睛还在）；
// 主体外缘一律描（「主体外缘深色描边」），部件之间只给标了 `outline` 的部件描，描在它压住的下层部件上。
// 部件之间的描边色可选统一深色，或像素画的选择性描边（selout：用被描部件自己暗一档的颜色，描在它外侧）。
// 明暗：光从左上来，部件自己的右下内缘（下邻或右邻露出部件外、且不是被上层压住）涂暗一档；面积够大的部件在
// 左上约 30% 处点 2 格亮一档的高光。纯函数、确定。
import { darkerOf, lighterOf, OUTLINE_KEY } from "./shade.ts";

export type OutlineStyle = "dark" | "selout";

/** 一个部件（按绘制顺序排好）：填充色、是否描边、是否参与明暗（线段不参与）。 */
export interface Part {
  readonly fill: string;
  readonly outline: boolean;
  readonly shaded: boolean;
}

export interface ComposeOptions {
  readonly outline: OutlineStyle;
  readonly shading: boolean;
}

/** 参与暗部与高光的最小面积（格）：太小的部件（眼睛、纽扣）保持单色。 */
export const SHADOW_MIN_AREA = 10;
export const HIGHLIGHT_MIN_AREA = 30;
/** 面积到这么大的部件，暗部加宽到 2 格（大块单色在竞品里很少）。 */
export const WIDE_SHADOW_AREA = 120;

const NEIGHBORS = [
  [0, -1],
  [-1, 0],
  [1, 0],
  [0, 1],
] as const;

/** 主体外缘描边（外描、四邻）：不是主体、四邻有主体格的格涂 `key`。原地改 `cells`。 */
export function outlineSilhouette(
  cells: string[],
  subject: Uint8Array,
  width: number,
  height: number,
  key = OUTLINE_KEY,
): void {
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (subject[y * width + x] === 1) continue;
      for (const [dx, dy] of NEIGHBORS) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx >= 0 && nx < width && ny >= 0 && ny < height && subject[ny * width + nx] === 1) {
          cells[y * width + x] = key;
          break;
        }
      }
    }
}

/**
 * 背景格（长 W×H 的调色板键）上画主体：`owner` 是每格的部件名次（-1 为背景），`parts` 按名次给出。返回行字符串。
 */
export function compose(
  background: readonly string[],
  owner: Int16Array,
  parts: readonly Part[],
  width: number,
  height: number,
  options: ComposeOptions,
): string[] {
  const n = width * height;
  if (background.length !== n || owner.length !== n) throw new RangeError("compose: size mismatch");
  const cells = [...background];
  const at = (x: number, y: number) =>
    x < 0 || x >= width || y < 0 || y >= height ? -1 : (owner[y * width + x] as number);
  for (let i = 0; i < n; i++) if ((owner[i] as number) >= 0) cells[i] = (parts[owner[i] as number] as Part).fill;

  if (options.shading) {
    const area = new Int32Array(parts.length);
    const box = parts.map(() => ({ x0: width, y0: height, x1: -1, y1: -1 }));
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const r = at(x, y);
        if (r < 0) continue;
        area[r] = (area[r] as number) + 1;
        const b = box[r] as { x0: number; y0: number; x1: number; y1: number };
        b.x0 = Math.min(b.x0, x);
        b.y0 = Math.min(b.y0, y);
        b.x1 = Math.max(b.x1, x);
        b.y1 = Math.max(b.y1, y);
      }
    // 暗部：右下内缘，邻格不属于本部件且不在本部件之上（被上层压住的边不是受光面的背面）。
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const r = at(x, y);
        if (r < 0) continue;
        const part = parts[r] as Part;
        if (!part.shaded || (area[r] as number) < SHADOW_MIN_AREA) continue;
        const reach = (area[r] as number) >= WIDE_SHADOW_AREA ? 2 : 1;
        const exposed = [1, 2]
          .filter((d) => d <= reach)
          .some((d) => [at(x + d, y), at(x, y + d)].some((o) => o !== r && o < r));
        const dark = darkerOf(part.fill);
        if (exposed && dark !== null) cells[y * width + x] = dark;
      }
    // 高光：左上约 30% 处，离锚点最近、四邻都在本部件内的格，横向两格。
    parts.forEach((part, r) => {
      const light = lighterOf(part.fill);
      if (!part.shaded || light === null || (area[r] as number) < HIGHLIGHT_MIN_AREA) return;
      const b = box[r] as { x0: number; y0: number; x1: number; y1: number };
      const ax = b.x0 + (b.x1 - b.x0) * 0.3;
      const ay = b.y0 + (b.y1 - b.y0) * 0.3;
      let best: { x: number; y: number; d: number } | null = null;
      for (let y = b.y0; y <= b.y1; y++)
        for (let x = b.x0; x <= b.x1; x++) {
          if (at(x, y) !== r || at(x + 1, y) !== r) continue;
          if (NEIGHBORS.some(([dx, dy]) => at(x + dx, y + dy) !== r || at(x + 1 + dx, y + dy) !== r)) continue;
          const d = Math.hypot(x + 1 - ax, y + 0.5 - ay);
          if (best === null || d < best.d) best = { x, y, d };
        }
      if (best === null) return;
      const { x, y } = best as { x: number; y: number };
      cells[y * width + x] = light;
      cells[y * width + x + 1] = light;
    });
  }

  // 部件之间的描边：不属于标了描边的部件 s、四邻里有 s 的格，若它属于 s 之下的部件，涂描边色（取最上层的 s）。
  const inner = new Map<number, string>();
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const mine = at(x, y);
      if (mine < 0) continue;
      let top = -1;
      for (const [dx, dy] of NEIGHBORS) {
        const o = at(x + dx, y + dy);
        if (o > mine && o > top && (parts[o] as Part).outline) top = o;
      }
      if (top < 0) continue;
      const drawn = parts[top] as Part;
      inner.set(y * width + x, options.outline === "selout" ? (darkerOf(drawn.fill) ?? OUTLINE_KEY) : OUTLINE_KEY);
    }
  for (const [i, key] of inner) cells[i] = key;

  const subject = Uint8Array.from(owner, (r) => (r >= 0 ? 1 : 0));
  outlineSilhouette(cells, subject, width, height);
  return Array.from({ length: height }, (_, y) => cells.slice(y * width, (y + 1) * width).join(""));
}
