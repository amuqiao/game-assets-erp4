// 测试与对标用的「仿生图」：把已知网格按不均匀的格宽放大（格宽在周期附近抖动），再加抗锯齿（盒式模糊）、每格轻微色偏
// 与逐像素噪声——模拟 gpt-image 画出的像素画：格子不对齐、边缘发虚、颜色不纯。确定：只用 SplitMix64。
import type { RgbaImage } from "@erp4/sdk/png";
import { EMPTY_CELL, paletteColor } from "../../../../src/shared/core/palette.ts";
import { SplitMix64 } from "../../../../src/shared/core/random.ts";

export interface FakeAiOptions {
  /** 每格的平均像素数。 */
  readonly scale: number;
  /** 格宽抖动（以周期计，每格在 ±jitter 内均匀取）。 */
  readonly jitter: number;
  /** 盒式模糊半径（像素，0 = 不模糊）。 */
  readonly blur: number;
  /** 每格颜色的随机偏移幅度（RGB 各通道 ±）。 */
  readonly shift: number;
  /** 逐像素噪声幅度（RGB 各通道 ±）。 */
  readonly noise: number;
  readonly seed: bigint;
}

const unit = (rng: SplitMix64) => Number(rng.next() >> 11n) / 2 ** 53;

/** 抖动的格宽，累加成格界（整数像素，首 0 末 total）。 */
export function jitteredBounds(cells: number, scale: number, jitter: number, rng: SplitMix64): number[] {
  const widths = Array.from({ length: cells }, () => scale * (1 + jitter * (2 * unit(rng) - 1)));
  const total = Math.round(cells * scale);
  const sum = widths.reduce((a, b) => a + b, 0);
  const bounds = [0];
  let acc = 0;
  for (const w of widths) {
    acc += (w * total) / sum;
    bounds.push(Math.round(acc));
  }
  return bounds;
}

/** 渲染：空格（`.`）为透明像素。返回图与真实格界。 */
export function renderFakeAi(
  grid: { width: number; height: number; rows: readonly string[] },
  o: FakeAiOptions,
): { image: RgbaImage; xBounds: number[]; yBounds: number[] } {
  const rng = new SplitMix64(o.seed);
  const xBounds = jitteredBounds(grid.width, o.scale, o.jitter, rng);
  const yBounds = jitteredBounds(grid.height, o.scale, o.jitter, rng);
  const [w, h] = [xBounds[grid.width] as number, yBounds[grid.height] as number];
  const cellColor = grid.rows.map((row) =>
    [...row].map((k) => {
      if (k === EMPTY_CELL) return [0, 0, 0, 0];
      const [r, g, b] = paletteColor(k).rgb;
      const d = () => Math.round((2 * unit(rng) - 1) * o.shift);
      return [r + d(), g + d(), b + d(), 255];
    }),
  );
  const colOf = new Int32Array(w);
  for (let c = 0; c < grid.width; c++)
    for (let x = xBounds[c] as number; x < (xBounds[c + 1] as number); x++) colOf[x] = c;
  const rowOf = new Int32Array(h);
  for (let r = 0; r < grid.height; r++)
    for (let y = yBounds[r] as number; y < (yBounds[r + 1] as number); y++) rowOf[y] = r;
  // 锐利图（浮点、预乘 alpha），再按半径做可分离盒式模糊。
  let px = new Float64Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = cellColor[rowOf[y] as number]?.[colOf[x] as number] as number[];
      const a = (c[3] as number) / 255;
      const o4 = (y * w + x) * 4;
      px[o4] = (c[0] as number) * a;
      px[o4 + 1] = (c[1] as number) * a;
      px[o4 + 2] = (c[2] as number) * a;
      px[o4 + 3] = c[3] as number;
    }
  const r = Math.round(o.blur);
  if (r > 0)
    for (const horizontal of [true, false]) {
      const out = new Float64Array(px.length);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          let n = 0;
          const acc = [0, 0, 0, 0];
          for (let k = -r; k <= r; k++) {
            const [sx, sy] = horizontal ? [x + k, y] : [x, y + k];
            if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
            n++;
            for (let ch = 0; ch < 4; ch++) acc[ch] = (acc[ch] as number) + (px[(sy * w + sx) * 4 + ch] as number);
          }
          for (let ch = 0; ch < 4; ch++) out[(y * w + x) * 4 + ch] = (acc[ch] as number) / n;
        }
      px = out;
    }
  const data = new Uint8Array(w * h * 4);
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  for (let p = 0; p < w * h; p++) {
    const a = px[p * 4 + 3] as number;
    const n = () => (2 * unit(rng) - 1) * o.noise;
    for (let ch = 0; ch < 3; ch++) data[p * 4 + ch] = a > 0 ? clamp(((px[p * 4 + ch] as number) * 255) / a + n()) : 0;
    data[p * 4 + 3] = clamp(a);
  }
  return { image: { width: w, height: h, data }, xBounds, yBounds };
}

/** 两张同尺寸网格逐格一致的比例。 */
export function gridAgreement(a: { rows: readonly string[] }, b: { rows: readonly string[] }): number {
  const [x, y] = [a.rows.join(""), b.rows.join("")];
  if (x.length !== y.length) throw new Error(`grids differ in size: ${x.length} vs ${y.length}`);
  let same = 0;
  for (let i = 0; i < x.length; i++) if (x[i] === y[i]) same++;
  return same / x.length;
}

/**
 * 像素画风格的测试网格：横向游程（1–4 格）随机取色，每隔几行一条 1 格宽的黑线、每隔几列一条 1 格宽的竖线——细线
 * 是还原最容易丢的东西。
 */
export function pixelArtGrid(
  width: number,
  height: number,
  seed: bigint,
  keys = "jouqwdKB",
): {
  width: number;
  height: number;
  rows: string[];
} {
  const rng = new SplitMix64(seed);
  const rows: string[] = [];
  for (let y = 0; y < height; y++) {
    let row = "";
    while (row.length < width) {
      const run = 1 + rng.below(4);
      row += (keys[rng.below(keys.length)] as string).repeat(run);
    }
    rows.push([...row.slice(0, width)].map((k, x) => (y % 7 === 3 || x % 9 === 4 ? "a" : k)).join(""));
  }
  return { width, height, rows };
}

/** 明度接近的四色拼块（5×5 一块）：安静、合格的背景（B2-0017 §3）。 */
export function calmBackdropGrid(width = 38, height = 52): { width: number; height: number; rows: string[] } {
  const rows = Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => "jouq"[(Math.floor(x / 5) + 2 * Math.floor(y / 5)) % 4]).join(""),
  );
  return { width, height, rows };
}

/**
 * 透明底上一个有闭合黑描边的 Q 版小人（B2-0017 §2）：椭圆身子，上半肤色、下半红衣，两只 2×2 黑眼各带 1 格白高光。
 * 宽 `width`、高 `height` 格，四周各留 2 格空。
 */
export function outlinedSpriteGrid(width = 28, height = 44): { width: number; height: number; rows: string[] } {
  const [w, h] = [width - 4, height - 4];
  const inside = (x: number, y: number) => {
    const [u, v] = [(x - w / 2 + 0.5) / (w / 2), (y - h / 2 + 0.5) / (h / 2)];
    return u * u + v * v <= 1;
  };
  const eye = (x: number, y: number) => y >= 12 && y <= 13 && ((x >= 7 && x <= 8) || (x >= w - 9 && x <= w - 8));
  const body = Array.from({ length: h }, (_, y) =>
    Array.from({ length: w }, (_, x) => {
      if (!inside(x, y)) return ".";
      const edge = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ].some(([dx, dy]) => !inside(x + (dx as number), y + (dy as number)));
      if (edge) return "a";
      if (eye(x, y)) return y === 12 && (x === 7 || x === w - 9) ? "f" : "a";
      return y > h * 0.55 ? "j" : "r";
    }).join(""),
  );
  const pad = ".".repeat(width);
  return { width, height, rows: [pad, pad, ...body.map((r) => `..${r}..`), pad, pad] };
}
