// Artwork rules of the test algorithm (ADR-0030): a fixed palette, a grid of beads (one character per cell), block-mode
// pixelisation of an RGBA image, admission, and the PNG-pixel view of a grid. Integer arithmetic only, so the server
// and the browser agree on every cell.

/** A grid row is a string of cells: `.` is empty, `1`–`8` a palette index. All rows have the same length. */
export type Grid = readonly string[];

export const EMPTY_CELL = ".";

export interface PaletteColor {
  readonly title: string;
  readonly rgb: readonly [number, number, number];
}

/** The fixed palette: index `i` (1-based) is `PALETTE[i - 1]`. */
export const PALETTE: readonly PaletteColor[] = [
  { title: "红", rgb: [220, 50, 47] },
  { title: "橙", rgb: [245, 150, 30] },
  { title: "黄", rgb: [250, 220, 40] },
  { title: "绿", rgb: [60, 170, 70] },
  { title: "青", rgb: [40, 190, 200] },
  { title: "蓝", rgb: [50, 90, 200] },
  { title: "紫", rgb: [140, 70, 180] },
  { title: "粉", rgb: [240, 130, 180] },
];

/** Pixels with alpha below this, or with every channel at or above `BACKGROUND_FLOOR`, are empty cells. */
export const ALPHA_THRESHOLD = 128;
export const BACKGROUND_FLOOR = 235;

/** Admission limits (ADR-0030: all of these are example values of the test algorithm). */
export const ART_LIMITS = {
  minSide: 6,
  maxSide: 24,
  minColors: 2,
  maxColors: 6,
  /** Whole percent of cells that hold a bead. */
  minFillPercent: 40,
  minBeadsPerColor: 3,
} as const;

export interface RgbaPixels {
  readonly width: number;
  readonly height: number;
  /** RGBA8, row-major. */
  readonly data: Uint8Array;
}

/** The palette index (1-based) nearest to a colour; ties go to the lower index. */
export function nearestColor(r: number, g: number, b: number): number {
  let best = 1;
  let bestDistance = Number.MAX_SAFE_INTEGER;
  PALETTE.forEach((color, i) => {
    const [pr, pg, pb] = color.rgb;
    const distance = (r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = i + 1;
    }
  });
  return best;
}

/**
 * Maps an image onto a `width`×`height` grid: each cell takes the most frequent class among the pixels of its block
 * (class 0 = empty, otherwise the nearest palette colour); ties go to the lower class, so empty wins a tie.
 */
export function pixelize(image: RgbaPixels, width: number, height: number): Grid {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1)
    throw new RangeError(`pixelize: ${width}×${height} is not a grid size`);
  if (width > image.width || height > image.height)
    throw new RangeError(`pixelize: ${image.width}×${image.height} is smaller than ${width}×${height}`);
  if (image.data.length !== image.width * image.height * 4) throw new RangeError("pixelize: data length mismatch");
  // The class of each pixel, computed once per distinct colour would need a map; the palette is tiny, so just compute.
  const rows: string[] = [];
  for (let by = 0; by < height; by++) {
    const y0 = Math.floor((by * image.height) / height);
    const y1 = Math.floor(((by + 1) * image.height) / height);
    let row = "";
    for (let bx = 0; bx < width; bx++) {
      const x0 = Math.floor((bx * image.width) / width);
      const x1 = Math.floor(((bx + 1) * image.width) / width);
      const counts = new Array<number>(PALETTE.length + 1).fill(0);
      for (let y = y0; y < y1; y++)
        for (let x = x0; x < x1; x++) {
          const o = (y * image.width + x) * 4;
          const r = image.data[o] as number;
          const g = image.data[o + 1] as number;
          const b = image.data[o + 2] as number;
          const a = image.data[o + 3] as number;
          const empty =
            a < ALPHA_THRESHOLD || (r >= BACKGROUND_FLOOR && g >= BACKGROUND_FLOOR && b >= BACKGROUND_FLOOR);
          const cls = empty ? 0 : nearestColor(r, g, b);
          counts[cls] = (counts[cls] as number) + 1;
        }
      let best = 0;
      counts.forEach((count, cls) => {
        if (count > (counts[best] as number)) best = cls;
      });
      row += best === 0 ? EMPTY_CELL : String(best);
    }
    rows.push(row);
  }
  return rows;
}

export interface GridStats {
  readonly width: number;
  readonly height: number;
  readonly beads: number;
  /** Distinct colours used. */
  readonly colors: number;
  /** Beads per palette index; entry 0 is unused (always 0). */
  readonly perColor: readonly number[];
  /** Whole percent (rounded down) of cells that hold a bead. */
  readonly fillPercent: number;
}

export function gridStats(grid: Grid): GridStats {
  const width = grid[0]?.length ?? 0;
  const perColor = new Array<number>(PALETTE.length + 1).fill(0);
  let beads = 0;
  for (const row of grid)
    for (const cell of row) {
      if (cell === EMPTY_CELL) continue;
      const index = Number(cell);
      perColor[index] = (perColor[index] as number) + 1;
      beads += 1;
    }
  const cells = width * grid.length;
  return {
    width,
    height: grid.length,
    beads,
    colors: perColor.filter((n) => n > 0).length,
    perColor,
    fillPercent: cells === 0 ? 0 : Math.floor((beads * 100) / cells),
  };
}

export interface ArtProblem {
  readonly code: "SIZE" | "COLORS_FEW" | "COLORS_MANY" | "FILL_LOW" | "COLOR_SPARSE";
  readonly message: string;
}

/** Whether a grid is a well-formed rectangle of cells (`.` and `1`–`8`). */
export function gridShapeProblems(grid: Grid): string[] {
  if (grid.length === 0) return ["画作没有行"];
  const width = grid[0]?.length ?? 0;
  const problems: string[] = [];
  grid.forEach((row, y) => {
    if (row.length !== width) problems.push(`第 ${y + 1} 行长度 ${row.length}，应为 ${width}`);
    for (const cell of row)
      if (cell !== EMPTY_CELL && !(cell >= "1" && cell <= String(PALETTE.length)))
        problems.push(`第 ${y + 1} 行有无效格 "${cell}"`);
  });
  return problems;
}

/** Admission (准入): every limit a grid breaks, all at once; empty when the artwork can be made into levels. */
export function admissionProblems(grid: Grid): ArtProblem[] {
  const stats = gridStats(grid);
  const problems: ArtProblem[] = [];
  const { minSide, maxSide } = ART_LIMITS;
  if (stats.width < minSide || stats.width > maxSide || stats.height < minSide || stats.height > maxSide)
    problems.push({
      code: "SIZE",
      message: `尺寸 ${stats.width}×${stats.height} 超出每边 ${minSide}–${maxSide} 格`,
    });
  if (stats.colors < ART_LIMITS.minColors)
    problems.push({ code: "COLORS_FEW", message: `只有 ${stats.colors} 种颜色，至少 ${ART_LIMITS.minColors} 种` });
  if (stats.colors > ART_LIMITS.maxColors)
    problems.push({ code: "COLORS_MANY", message: `有 ${stats.colors} 种颜色，至多 ${ART_LIMITS.maxColors} 种` });
  if (stats.fillPercent < ART_LIMITS.minFillPercent)
    problems.push({
      code: "FILL_LOW",
      message: `珠子只占 ${stats.fillPercent}%，至少 ${ART_LIMITS.minFillPercent}%`,
    });
  stats.perColor.forEach((count, index) => {
    if (count > 0 && count < ART_LIMITS.minBeadsPerColor)
      problems.push({
        code: "COLOR_SPARSE",
        message: `${PALETTE[index - 1]?.title ?? index}色只有 ${count} 颗，至少 ${ART_LIMITS.minBeadsPerColor} 颗`,
      });
  });
  return problems;
}

/** The artwork PNG's pixels: palette colour opaque, empty cells fully transparent. */
export function gridToRgba(grid: Grid): RgbaPixels {
  const width = grid[0]?.length ?? 0;
  const data = new Uint8Array(width * grid.length * 4);
  grid.forEach((row, y) => {
    [...row].forEach((cell, x) => {
      if (cell === EMPTY_CELL) return;
      const [r, g, b] = (PALETTE[Number(cell) - 1] as PaletteColor).rgb;
      data.set([r, g, b, 255], (y * width + x) * 4);
    });
  });
  return { width, height: grid.length, data };
}

const SHOWN_PIXELS = 3;

/** Reads an artwork PNG's pixels back into a grid; every pixel must be a palette colour (opaque) or fully transparent. */
export function gridFromRgba(image: RgbaPixels): { grid: Grid } | { problems: string[] } {
  const rows: string[] = [];
  const bad: string[] = [];
  let badCount = 0;
  for (let y = 0; y < image.height; y++) {
    let row = "";
    for (let x = 0; x < image.width; x++) {
      const o = (y * image.width + x) * 4;
      const [r, g, b, a] = [image.data[o], image.data[o + 1], image.data[o + 2], image.data[o + 3]] as number[];
      if (a === 0) row += EMPTY_CELL;
      else {
        const index = PALETTE.findIndex((c) => a === 255 && c.rgb[0] === r && c.rgb[1] === g && c.rgb[2] === b) + 1;
        if (index === 0) {
          badCount += 1;
          if (bad.length < SHOWN_PIXELS) bad.push(`(${x},${y}) rgba(${r},${g},${b},${a})`);
          row += EMPTY_CELL;
        } else row += String(index);
      }
    }
    rows.push(row);
  }
  if (badCount === 0) return { grid: rows };
  return { problems: [`${badCount} 个像素既不是不透明的调色板颜色，也不是全透明，如 ${bad.join("、")}`] };
}
