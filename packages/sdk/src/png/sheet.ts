// 组图切分（ADR-0042 §6，M11 阶段 2a++）：一张透明底大图按网格画了若干物体，切成一块一件。不按格硬切，按连通域归格：
// 1. `cleanAlpha`：清掉 alpha 雾（很淡的像素，以及离实心区太远的半透明像素），实心区里几乎不透明的抬成不透明；
// 2. 实心像素做 8 连通标号；
// 3. 按重心归格；在两格里都占足面积的粘连块在格线处劈开，格内重新标号；
// 4. 每格丢掉贴格边的小碎片（邻格溢出）与噪点，校验件数（空格、多出物体都是问题）；
// 5. 按包围盒裁切并留边（只留本块与它的抗锯齿边），整张一个缩放系数。
// 全部纯 TS、确定性；问题全部列出，由调用方决定失败。
import { type Box, blankImage, type FitAnchor, type ProcessIdentity, type RgbaImage, resizeRgba } from "./frames.ts";

export const SHEET_SLICE_PROCESS: ProcessIdentity = Object.freeze({ id: "sheet_slice", version: 1 });

export interface SheetOptions {
  /** alpha 不高于它的像素是雾，清掉。 */
  readonly haze_alpha: number;
  /** alpha 不低于它算实心（参与连通域）。 */
  readonly solid_alpha: number;
  /** 不实心的像素离实心区超过它（像素，切比雪夫距离）就清掉；裁切时本块也按它向外带上抗锯齿边。 */
  readonly edge_radius: number;
  /** alpha 不低于它的抬成 255。 */
  readonly opaque_alpha: number;
  /** 面积小于它（像素数）的块是噪点。 */
  readonly min_area: number;
  /** 贴格边且小于本格主体这个比例的块是邻格溢出的碎片；一块在至少两格里的面积都不低于它乘最大一格的面积时算粘连、劈开。 */
  readonly fragment_ratio: number;
  /** 裁切时包围盒外留的边（像素，缩放前）。 */
  readonly padding: number;
  /** 整张一个缩放系数。 */
  readonly scale: number;
}

export const SHEET_DEFAULTS: SheetOptions = Object.freeze({
  haze_alpha: 15,
  solid_alpha: 64,
  edge_radius: 2,
  opaque_alpha: 240,
  min_area: 500,
  fragment_ratio: 0.3,
  padding: 12,
  scale: 1,
});

export interface CleanReadings {
  /** 清掉的雾像素数。 */
  readonly haze_cleared: number;
  /** 抬成不透明的像素数。 */
  readonly lifted: number;
  /** 全透明像素的占比（清理后）。 */
  readonly transparent_share: number;
}

/** 以 `radius` 为半径（切比雪夫距离）向外扩的掩码。 */
function dilate(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  if (radius <= 0) return mask.slice();
  const pass = (src: Uint8Array, dx: number, dy: number) => {
    const out = new Uint8Array(src.length);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        if (src[y * width + x] === 0) continue;
        for (let d = -radius; d <= radius; d++) {
          const [nx, ny] = [x + d * dx, y + d * dy];
          if (nx >= 0 && nx < width && ny >= 0 && ny < height) out[ny * width + nx] = 1;
        }
      }
    return out;
  };
  return pass(pass(mask, 1, 0), 0, 1);
}

/** 清 alpha 雾并把实心区抬成不透明（返回新图）。 */
export function cleanAlpha(
  image: RgbaImage,
  options: Partial<SheetOptions> = {},
): { image: RgbaImage; readings: CleanReadings } {
  const o = { ...SHEET_DEFAULTS, ...options };
  const count = image.width * image.height;
  const solid = new Uint8Array(count);
  for (let i = 0; i < count; i++) if ((image.data[i * 4 + 3] as number) >= o.solid_alpha) solid[i] = 1;
  const near = dilate(solid, image.width, image.height, o.edge_radius);
  const out = { width: image.width, height: image.height, data: image.data.slice() };
  let [haze, lifted, transparent] = [0, 0, 0];
  for (let i = 0; i < count; i++) {
    const a = out.data[i * 4 + 3] as number;
    if (a > 0 && (a <= o.haze_alpha || (solid[i] === 0 && near[i] === 0))) {
      out.data.fill(0, i * 4, i * 4 + 4);
      haze++;
    } else if (a >= o.opaque_alpha && a < 255) {
      out.data[i * 4 + 3] = 255;
      lifted++;
    }
    if (out.data[i * 4 + 3] === 0) transparent++;
  }
  return { image: out, readings: { haze_cleared: haze, lifted, transparent_share: transparent / count } };
}

/** 8 连通标号：`labels` 里 0 为背景，1…count 为各块（按扫描顺序编号）。 */
export function labelComponents(
  mask: Uint8Array,
  width: number,
  height: number,
): { labels: Int32Array; count: number } {
  const labels = new Int32Array(mask.length);
  const stack: number[] = [];
  let count = 0;
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] === 0 || labels[start] !== 0) continue;
    count++;
    labels[start] = count;
    stack.push(start);
    while (stack.length > 0) {
      const p = stack.pop() as number;
      const [x, y] = [p % width, Math.floor(p / width)];
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const [nx, ny] = [x + dx, y + dy];
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
          const q = ny * width + nx;
          if (mask[q] === 1 && labels[q] === 0) {
            labels[q] = count;
            stack.push(q);
          }
        }
    }
  }
  return { labels, count };
}

/** 一块：像素下标与统计。 */
interface Unit {
  readonly pixels: number[];
  readonly box: Box;
  readonly cx: number;
  readonly cy: number;
  readonly split: boolean;
}

function unitOf(pixels: number[], width: number, split: boolean): Unit {
  let [x0, y0, x1, y1, sx, sy] = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, -1, -1, 0, 0];
  for (const p of pixels) {
    const [x, y] = [p % width, Math.floor(p / width)];
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
    sx += x;
    sy += y;
  }
  return {
    pixels,
    box: { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 },
    cx: sx / pixels.length,
    cy: sy / pixels.length,
    split,
  };
}

export interface SlicePiece {
  /** 第几格（从 0 起，先行后列）。 */
  readonly cell: number;
  /** 裁好（并按整张系数缩放）的块。 */
  readonly image: RgbaImage;
  /** 实心像素的包围盒（组图坐标）。 */
  readonly content: Box;
  /** 裁切框（组图坐标，含留边）。 */
  readonly crop: Box;
  /** 实心像素数。 */
  readonly area: number;
  /** 伸出了本格。 */
  readonly crosses: boolean;
  /** 是从粘连块在格线处劈出来的。 */
  readonly split: boolean;
}

export interface SliceCell {
  readonly cell: number;
  /** 留下的块数。 */
  readonly pieces: number;
  /** 丢掉的碎片面积（贴格边且小于主体的一定比例）。 */
  readonly dropped: readonly number[];
  /** 丢掉的噪点数（小于最小面积）。 */
  readonly noise: number;
}

export interface SheetSliceResult {
  readonly pieces: readonly SlicePiece[];
  readonly cells: readonly SliceCell[];
  /** 空格、件数不符；为空时 `pieces` 一格一块（每格 `expected` 块）。 */
  readonly problems: readonly string[];
  readonly clean: CleanReadings;
  readonly options: SheetOptions;
}

/** 一个跨格的区域：左上角在第 `cell` 格（从 0 起，先行后列），横跨 `columns` 列、纵跨 `rows` 行（像电子表格的合并单元格）。 */
export interface GridSpan {
  readonly cell: number;
  readonly columns: number;
  readonly rows: number;
}

/**
 * 按网格切组图：每格应有 `expected` 块（一个数对所有格，或逐格给；默认 1；0 表示该格应空着）。`spans` 声明跨格的宽件
 * （底条、长车）：区域内按一格算（块不在格线处劈开，期望块数按区域左上角那格给，被并入的格不判），越格也按整个区域算。
 */
export function sliceSheet(
  image: RgbaImage,
  grid: {
    readonly columns: number;
    readonly rows: number;
    readonly expected?: number | readonly number[];
    readonly spans?: readonly GridSpan[];
    /** 显式按格归组，同格的分离部件作为一件。默认严格核对连通域。 */
    readonly mode?: "components" | "grid";
  },
  options: Partial<SheetOptions> = {},
): SheetSliceResult {
  const o = { ...SHEET_DEFAULTS, ...options };
  const { width, height } = image;
  const expectedOf = (c: number) =>
    typeof grid.expected === "object" ? (grid.expected[c] ?? 0) : (grid.expected ?? 1);
  const cleaned = cleanAlpha(image, o);
  const data = cleaned.image.data;
  const solid = new Uint8Array(width * height);
  for (let i = 0; i < solid.length; i++) if ((data[i * 4 + 3] as number) >= o.solid_alpha) solid[i] = 1;
  const [cw, ch] = [width / grid.columns, height / grid.rows];
  const cells = grid.columns * grid.rows;
  // `master[c]`：第 c 格归哪个区域（没有跨格时就是自己）；`extent[c]`：区域左上角那格的跨度。
  const master = Int32Array.from({ length: cells }, (_, c) => c);
  const extent = new Map<number, { columns: number; rows: number }>();
  for (const span of grid.spans ?? []) {
    const [col, row] = [span.cell % grid.columns, Math.floor(span.cell / grid.columns)];
    if (
      !Number.isInteger(span.cell) ||
      span.cell < 0 ||
      span.columns < 1 ||
      span.rows < 1 ||
      col + span.columns > grid.columns ||
      row + span.rows > grid.rows
    )
      throw new RangeError(`span ${JSON.stringify(span)} does not fit the ${grid.columns} × ${grid.rows} grid`);
    for (let r = row; r < row + span.rows; r++)
      for (let c = col; c < col + span.columns; c++) {
        const slot = r * grid.columns + c;
        if (master[slot] !== slot) throw new RangeError(`span ${JSON.stringify(span)} overlaps another span`);
        master[slot] = span.cell;
      }
    extent.set(span.cell, { columns: span.columns, rows: span.rows });
  }
  const cellAt = (x: number, y: number) =>
    master[
      Math.min(grid.rows - 1, Math.floor(y / ch)) * grid.columns + Math.min(grid.columns - 1, Math.floor(x / cw))
    ] as number;
  const units: Unit[][] = Array.from({ length: cells }, () => []);
  const noise = new Array<number>(cells).fill(0);
  if (grid.mode === "grid") {
    const grouped: number[][] = Array.from({ length: cells }, () => []);
    for (let p = 0; p < solid.length; p++) if (solid[p]) grouped[cellAt(p % width, Math.floor(p / width))]?.push(p);
    grouped.forEach((pixels, c) => {
      if (pixels.length >= o.min_area) units[c]?.push(unitOf(pixels, width, false));
      else if (pixels.length) noise[c] = 1;
    });
  } else {
    const { labels, count } = labelComponents(solid, width, height);
    const groups: number[][] = Array.from({ length: count + 1 }, () => []);
    for (let p = 0; p < labels.length; p++) if (labels[p] !== 0) groups[labels[p] as number]?.push(p);
    for (const pixels of groups.slice(1)) {
      const byCell = new Map<number, number[]>();
      for (const p of pixels) {
        const c = cellAt(p % width, Math.floor(p / width));
        const list = byCell.get(c) ?? [];
        list.push(p);
        byCell.set(c, list);
      }
      // 粘连：至少两格各占到最大一格的 `fragment_ratio`（越格一点点的物体不算）。
      const largest = Math.max(...[...byCell.values()].map((list) => list.length));
      const heavy = [...byCell.values()].filter((list) => list.length >= o.fragment_ratio * largest);
      if (heavy.length >= 2) {
        // 粘连：在格线处劈开，格内重新标号。
        for (const [c, list] of byCell) {
          const mask = new Uint8Array(width * height);
          for (const p of list) mask[p] = 1;
          const sub = labelComponents(mask, width, height);
          const parts: number[][] = Array.from({ length: sub.count + 1 }, () => []);
          for (const p of list) parts[sub.labels[p] as number]?.push(p);
          for (const part of parts.slice(1))
            if (part.length < o.min_area) noise[c] = (noise[c] as number) + 1;
            else units[c]?.push(unitOf(part, width, true));
        }
        continue;
      }
      const unit = unitOf(pixels, width, false);
      const c = cellAt(unit.cx, unit.cy);
      if (pixels.length < o.min_area) noise[c] = (noise[c] as number) + 1;
      else units[c]?.push(unit);
    }
  }
  const problems: string[] = [];
  const kept: Unit[][] = [];
  const cellReadings: SliceCell[] = [];
  for (let c = 0; c < cells; c++) {
    if (master[c] !== c) {
      // 被并入跨格区域的格：块都归了区域左上角那格，这里不判。
      kept.push([]);
      cellReadings.push({ cell: c, pieces: 0, dropped: [], noise: 0 });
      continue;
    }
    const [x0, y0] = [(c % grid.columns) * cw, Math.floor(c / grid.columns) * ch];
    const [rw, rh] = [cw * (extent.get(c)?.columns ?? 1), ch * (extent.get(c)?.rows ?? 1)];
    const list = units[c] ?? [];
    const main = Math.max(0, ...list.map((u) => u.pixels.length));
    const touches = (u: Unit) =>
      u.box.x <= x0 + 1 ||
      u.box.y <= y0 + 1 ||
      u.box.x + u.box.width >= x0 + rw - 1 ||
      u.box.y + u.box.height >= y0 + rh - 1;
    const dropped = list.filter((u) => u.pixels.length < o.fragment_ratio * main && touches(u));
    const keep = list.filter((u) => !dropped.includes(u));
    kept.push(keep);
    cellReadings.push({
      cell: c,
      pieces: keep.length,
      dropped: dropped.map((u) => u.pixels.length),
      noise: noise[c] ?? 0,
    });
    const expected = expectedOf(c);
    if (expected === 0) {
      if (keep.length > 0) problems.push(`cell ${c + 1} should be empty, has ${keep.length} pieces`);
    } else if (keep.length === 0) problems.push(`cell ${c + 1} is empty`);
    else if (keep.length !== expected)
      problems.push(
        `cell ${c + 1} has ${keep.length} pieces (expected ${expected}), areas ${keep.map((u) => u.pixels.length).join(", ")}`,
      );
  }
  const owner = new Int32Array(width * height).fill(-1);
  kept.forEach((list, c) => {
    for (const u of list) for (const p of u.pixels) owner[p] = c;
  });
  const pieces: SlicePiece[] = [];
  if (problems.length === 0)
    for (let c = 0; c < cells; c++) {
      const list = kept[c] ?? [];
      if (list.length === 0) continue;
      const mask = new Uint8Array(width * height);
      for (const u of list) for (const p of u.pixels) mask[p] = 1;
      const region = dilate(mask, width, height, o.edge_radius);
      const content = unitOf(
        list.flatMap((u) => u.pixels),
        width,
        false,
      ).box;
      const crop = {
        x: Math.max(0, content.x - o.padding),
        y: Math.max(0, content.y - o.padding),
        width: 0,
        height: 0,
      };
      crop.width = Math.min(width, content.x + content.width + o.padding) - crop.x;
      crop.height = Math.min(height, content.y + content.height + o.padding) - crop.y;
      const out = blankImage(crop.width, crop.height);
      for (let y = 0; y < crop.height; y++)
        for (let x = 0; x < crop.width; x++) {
          const p = (crop.y + y) * width + crop.x + x;
          // 只留本块与它的抗锯齿边；别的块的实心像素不带进来。
          if (
            (grid.mode === "grid" && cellAt(crop.x + x, crop.y + y) !== c) ||
            region[p] === 0 ||
            (owner[p] !== -1 && owner[p] !== c) ||
            (solid[p] === 1 && owner[p] === -1)
          )
            continue;
          out.data.set(data.subarray(p * 4, p * 4 + 4), (y * crop.width + x) * 4);
        }
      const [cx0, cy0] = [(c % grid.columns) * cw, Math.floor(c / grid.columns) * ch];
      const [rw, rh] = [cw * (extent.get(c)?.columns ?? 1), ch * (extent.get(c)?.rows ?? 1)];
      pieces.push({
        cell: c,
        image:
          o.scale === 1
            ? out
            : resizeRgba(
                out,
                Math.max(1, Math.round(out.width * o.scale)),
                Math.max(1, Math.round(out.height * o.scale)),
              ),
        content,
        crop,
        area: mask.reduce((sum, v) => sum + v, 0),
        crosses:
          content.x < cx0 ||
          content.y < cy0 ||
          content.x + content.width > cx0 + rw ||
          content.y + content.height > cy0 + rh,
        split: list.some((u) => u.split),
      });
    }
  return { pieces, cells: cellReadings, problems, clean: cleaned.readings, options: o };
}

/** 等比放进 `width` × `height` 的透明画布（放得下就不放大）：`bottom`（默认）底边对齐、水平居中；`center` 水平垂直居中。 */
export function fitContain(image: RgbaImage, width: number, height: number, anchor: FitAnchor = "bottom"): RgbaImage {
  const scale = Math.min(1, width / image.width, height / image.height);
  const [w, h] = [Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale))];
  const scaled = scale === 1 ? image : resizeRgba(image, w, h);
  const out = blankImage(width, height);
  const [ox, oy] = [Math.floor((width - w) / 2), anchor === "center" ? Math.floor((height - h) / 2) : height - h];
  for (let y = 0; y < h; y++)
    out.data.set(scaled.data.subarray(y * w * 4, (y + 1) * w * 4), ((oy + y) * width + ox) * 4);
  return out;
}
