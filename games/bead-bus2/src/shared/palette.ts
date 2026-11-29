// 全游戏调色板（B2-0005 §3）：移植 ERP3 的 25 色（`games/bead-bus/src/config/palette.json`），两两 CIEDE2000 ≥ 12。
// 画作 PNG 的每个不透明像素都是其中一色；关卡内嵌画作的调色板键就是这里的单字母键。只放数据，色差计算在服务端。
import { PALETTE_SIZE } from "./limits.ts";

export interface PaletteColor {
  /** 单字母键（a–y），关卡内嵌画作的行字符串用它。 */
  readonly key: string;
  /** 中文名（报告与界面用）。 */
  readonly title: string;
  /** `#rrggbb`，小写。 */
  readonly hex: string;
  readonly rgb: readonly [number, number, number];
}

const color = (key: string, title: string, hex: string): PaletteColor => ({
  key,
  title,
  hex,
  rgb: [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ],
});

export const PALETTE: readonly PaletteColor[] = [
  color("a", "黑", "#1c1c22"),
  color("b", "炭灰", "#4a4a55"),
  color("c", "灰", "#9a9aa3"),
  color("d", "白", "#f5f4ee"),
  color("e", "奶油", "#f3dfae"),
  color("f", "桃", "#f6b48f"),
  color("g", "棕褐", "#be8c58"),
  color("h", "棕", "#8a5530"),
  color("i", "深棕", "#4e2e1c"),
  color("j", "红", "#e0332e"),
  color("k", "栗", "#8c1f2a"),
  color("l", "粉", "#f27ba6"),
  color("m", "浅粉", "#f9c3d3"),
  color("n", "橙", "#f58a1f"),
  color("o", "黄", "#f9d22b"),
  color("p", "黄绿", "#a6d63c"),
  color("q", "绿", "#3caa4a"),
  color("r", "深绿", "#1f6b3a"),
  color("s", "青", "#2bb3a8"),
  color("t", "天蓝", "#69c3f0"),
  color("u", "蓝", "#2f6fd6"),
  color("v", "藏青", "#22327a"),
  color("w", "紫", "#8a4cc4"),
  color("x", "淡紫", "#c4a7e6"),
  color("y", "锈", "#ca6d3c"),
];

if (PALETTE.length !== PALETTE_SIZE) throw new Error(`palette has ${PALETTE.length} colors, expected ${PALETTE_SIZE}`);

/** 画作行字符串里的空格。 */
export const EMPTY_CELL = ".";

/** 键对应的颜色；未知键是调用方的错误。 */
export function paletteColor(key: string): PaletteColor {
  const found = PALETTE.find((c) => c.key === key);
  if (found === undefined) throw new RangeError(`unknown palette key ${key}`);
  return found;
}
