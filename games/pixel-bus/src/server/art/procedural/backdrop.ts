// 有语义的程序背景。按归一化坐标组合远景、侧景和前景，给中间的角色保留低反差空间。
// 图元按 SDF 的并集画圆、云和树冠，所有颜色均来自游戏调色板；不生成后再撒纹理点。
import { SplitMix64 } from "../../../shared/core/random.ts";
import type { Grid } from "../image.ts";
import { mergeToN } from "../merge.ts";
import { unit } from "./knobs.ts";

export const BACKDROP_THEMES = { clouds: "云海", candy: "糖果镇", garden: "花园" } as const;
export type BackdropTheme = keyof typeof BACKDROP_THEMES;

type Paint = (x: number, y: number, color: string) => void;

/** 整张背景，背景件与最终合成各自按自己的尺子评估；颜色数仅作上限。 */
export function generateBackdrop(
  width: number,
  height: number,
  seed: bigint,
  theme: BackdropTheme,
  colors: number,
): Grid {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 8 || height < 8)
    throw new RangeError("backdrop dimensions must be integers of at least 8 cells");
  if (!Number.isSafeInteger(colors) || colors < 3 || colors > 19)
    throw new RangeError("backdrop colors must be between 3 and 19");
  if (!Object.hasOwn(BACKDROP_THEMES, theme)) throw new RangeError(`unknown backdrop theme ${theme}`);
  const rng = new SplitMix64(seed);
  const rows = Array.from({ length: height }, () => new Array<string>(width).fill("G"));
  const put: Paint = (x, y, color) => {
    if (x >= 0 && y >= 0 && x < width && y < height) (rows[y] as string[])[x] = color;
  };
  // 图元坐标以 38×52 为工作画布，缩放后仍以整格着色。
  const shape = (color: string, inside: (x: number, y: number) => boolean) => {
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) if (inside(((x + 0.5) * 38) / width, ((y + 0.5) * 52) / height)) put(x, y, color);
  };
  const rect = (x: number, y: number, w: number, h: number, color: string) =>
    shape(color, (px, py) => px >= x && px < x + w && py >= y && py < y + h);
  const ellipse = (x: number, y: number, rx: number, ry: number, color: string) =>
    shape(color, (px, py) => ((px - x) / rx) ** 2 + ((py - y) / ry) ** 2 <= 1);
  const cloud = (x: number, y: number, s: number, color: string) => {
    ellipse(x, y, s * 1.8, s * 0.5, color);
    ellipse(x - s * 0.7, y - s * 0.3, s * 0.8, s * 0.7, color);
    ellipse(x + s * 0.3, y - s * 0.6, s, s * 0.9, color);
  };
  const shift = unit(rng) * 4 - 2;
  // 小画幅只保留天空、地面与两侧的大物件，移除窗芯、星芒和果实等一格装饰。
  if (width < 30) {
    if (theme === "clouds") {
      rect(0, 0, 38, 52, "G");
      ellipse(29 + shift, 8, 5, 6, "w");
      cloud(5 + shift, 16, 6, "f");
      cloud(34 + shift, 27, 7, "f");
      shape("L", (x, y) => y > 35 + 4 * Math.sin(x / 8));
      shape("R", (x, y) => y > 44 + 3 * Math.sin(x / 10 + 2));
    } else if (theme === "candy") {
      rect(0, 0, 38, 52, "T");
      cloud(8 + shift, 8, 6, "f");
      shape("Y", (x, y) => y > 35 + 4 * Math.sin(x / 10));
      rect(0, 23, 11, 18, "w");
      shape("l", (x, y) => y >= 16 && y < 24 && Math.abs(x - 5) < y - 15);
      rect(28, 14, 3, 24, "f");
      ellipse(29, 14, 6, 7, "l");
      ellipse(29, 14, 3, 4, "w");
      shape("R", (x, y) => y > 46 + 2 * Math.sin(x / 8));
    } else {
      rect(0, 0, 38, 52, "E");
      cloud(9 + shift, 8, 6, "f");
      ellipse(31 + shift, 9, 5, 6, "w");
      shape("y", (x, y) => y > 27 + 4 * Math.sin(x / 10));
      rect(3, 23, 3, 23, "u");
      ellipse(4, 23, 8, 11, "B");
      rect(33, 30, 3, 20, "u");
      ellipse(35, 29, 8, 11, "B");
      shape("B", (x, y) => y > 43 + 3 * Math.sin(x / 8));
    }
    return mergeToN({ width, height, rows: rows.map((row) => row.join("")) }, colors).grid;
  }
  if (theme === "clouds") {
    rect(0, 0, 38, 52, "G");
    rect(0, 0, 38, 9, "J");
    ellipse(30 + shift, 7, 5, 5, "w");
    ellipse(29 + shift, 6, 3.2, 3.2, "f");
    cloud(4 + shift, 15, 5, "H");
    cloud(4 + shift, 13, 4, "f");
    cloud(34 + shift, 25, 6, "H");
    cloud(34 + shift, 23, 5, "f");
    shape("L", (x, y) => y > 34 + 3 * Math.sin(x / 6));
    shape("R", (x, y) => y > 42 + 4 * Math.sin(x / 8 + 2));
    cloud(3, 45, 6, "T");
    cloud(35, 49, 7, "Y");
    // 侧边的风筝和绳子提供远景故事，主体区不画细线。
    shape("l", (x, y) => Math.abs(x - (7 + shift)) / 3 + Math.abs(y - 28) / 4 < 1);
    rect(7 + shift, 32, 0.9, 7, "w");
  } else if (theme === "candy") {
    rect(0, 0, 38, 52, "T");
    cloud(9 + shift, 6, 5, "f");
    ellipse(36, 20, 12, 15, "Y");
    shape("L", (x, y) => y > 30 + 3 * Math.sin(x / 9 + shift));
    shape("R", (x, y) => y > 45 + 2 * Math.sin(x / 4));
    // 房屋分布在两侧，屋顶、立柱和窗各有明确的形状和面积。
    for (const [x, y, color] of [
      [-3, 17, "w"],
      [30, 30, "E"],
    ] as const) {
      rect(x, y, 10, 16, color);
      shape("l", (px, py) => py < y + 1 && py > y - 7 && Math.abs(px - x - 5) < (py - y + 7) * 0.9);
      rect(x + 3, y + 3, 4, 4, "f");
      rect(x + 3, y + 11, 4, 5, "R");
    }
    rect(31 + shift, 4, 1.5, 13, "f");
    ellipse(32 + shift, 7, 4.5, 4.5, "l");
    ellipse(32 + shift, 7, 2.5, 2.5, "w");
    ellipse(32 + shift, 7, 1, 1, "l");
    rect(0, 47, 38, 5, "Y");
    for (let x = -2; x < 40; x += 9) ellipse(x + shift, 51, 3, 2.5, "w");
  } else {
    rect(0, 0, 38, 52, "E");
    cloud(8 + shift, 7, 6, "f");
    ellipse(34 + shift, 10, 5, 5, "w");
    shape("y", (x, y) => y > 25 + 5 * Math.sin(x / 10 + shift));
    shape("B", (x, y) => y > 39 + 3 * Math.sin(x / 7));
    // 树冠与树干在两边形成取景，地面小花保持成簇。
    for (const [x, y] of [
      [2 + shift, 21],
      [37 + shift, 31],
    ] as const) {
      rect(x - 1, y, 3, 17, "u");
      ellipse(x, y - 3, 7, 9, "B");
      ellipse(x - 2, y - 6, 5, 6, "y");
      ellipse(x + 2, y - 1, 2, 2, "l");
    }
    shape("D", (x, y) => y > 47 + Math.sin(x / 4));
    for (const x of [3, 10, 30, 36]) {
      const y = 46 + unit(rng) * 5;
      rect(x, y, 1, 5, "B");
      ellipse(x, y, 2.5, 2.5, "Y");
      rect(x - 0.8, y - 0.8, 1.6, 1.6, "w");
    }
  }
  // 角色常覆盖中间三分之二。将短小的环境线索留在两侧，避免裁掉主体后只剩单色天空。
  for (const side of [0, 1]) {
    const x = side === 0 ? 2 : 36;
    const y = 5 + rng.below(5);
    if (theme === "garden") {
      // 枝叶与成对的果子
      ellipse(x, 1, 5, 4, "B");
      ellipse(x + (side === 0 ? 3 : -3), 1, 3, 2, "y");
      ellipse(x, 3, 1.5, 1.5, "l");
      ellipse(x + (side === 0 ? 3 : -3), 2, 1, 1, "w");
      ellipse(x, 21 + side * 9, 2, 1.5, "y");
    } else if (theme === "candy") {
      // 弧形彩旗与近处棒棒糖
      for (let n = 0; n < 4; n++) {
        const u = x + (side === 0 ? 1 : -1) * 3 * n;
        const v = y - 3 + Math.round(Math.sin(n) * 2);
        rect(u - 1, v, 3, 1, "R");
        rect(u - 1, v + 1, 2, 2, n % 2 ? "w" : "l");
      }
      const base = side ? 22 : 39;
      rect(x - 1, base, 2, 8, "f");
      ellipse(x, base, 3, 3, "l");
      ellipse(x, base, 2, 2, "w");
      rect(x - 1, base - 1, 2, 2, "f");
    } else {
      // 边缘的星芒和云片
      rect(x - 1, y, 3, 1, "f");
      rect(x, y - 1, 1, 3, "f");
      cloud(x, side ? 36 : 22, 2.5, "H");
      cloud(x, side ? 35 : 21, 2, "f");
    }
  }
  return mergeToN({ width, height, rows: rows.map((r) => r.join("")) }, colors).grid;
}
