// 全游戏调色板（B2-0005 §3）：取自竞品画作的 51 种珠子色（竞品截图逐格取色、精确色合并，按中性色与色相排序）。
// 总色板里有近似色（如两种白），同一张画里的颜色两两 CIEDE2000 ≥ `PICTURE_MIN_DELTA_E`（服务端准入核对）。
// 画作 PNG 的每个不透明像素都是其中一色；关卡内嵌画作的调色板键就是这里的单字母键。只放数据，色差计算在服务端。
import { PALETTE_SIZE } from "./limits.ts";

export interface PaletteColor {
  /** 单字母键（a–z、A–Y），关卡内嵌画作的行字符串用它。 */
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
  // 中性色
  color("a", "黑", "#14101e"),
  color("b", "炭黑", "#37343e"),
  color("c", "深灰", "#6a6772"),
  color("d", "浅灰", "#a7a6b9"),
  color("e", "灰白", "#e9e9e9"),
  color("f", "纯白", "#ffffff"),
  // 红、橙、棕
  color("g", "玫红", "#cf2065"),
  color("h", "西瓜红", "#f2416d"),
  color("i", "豆沙", "#cf7474"),
  color("j", "正红", "#ec2a43"),
  color("k", "浅珊瑚", "#ffa295"),
  color("l", "朱红", "#f8352e"),
  color("m", "红棕", "#973b28"),
  color("n", "大红", "#fe0000"),
  color("o", "深红棕", "#862713"),
  color("p", "珊瑚橙", "#ff6d3b"),
  color("q", "橘红", "#e54900"),
  color("r", "肤色", "#ffbb9a"),
  color("s", "棕", "#9d5630"),
  color("t", "南瓜橙", "#eb7d32"),
  color("u", "土黄", "#bf7e3f"),
  color("v", "橙", "#ffa139"),
  // 黄、绿
  color("w", "金黄", "#ffdb4b"),
  color("x", "柠檬黄", "#fff913"),
  color("y", "浅草绿", "#88e062"),
  color("z", "荧光绿", "#6bf141"),
  color("A", "绿", "#009311"),
  color("B", "草绿", "#3cb539"),
  color("C", "亮绿", "#00ec2c"),
  color("D", "薄荷绿", "#3ce897"),
  // 青、蓝
  color("E", "荧光青", "#4afff2"),
  color("F", "天青", "#38deff"),
  color("G", "天蓝", "#32b3ff"),
  color("H", "雾蓝", "#a9b3de"),
  color("I", "蓝", "#3186ff"),
  color("J", "宝蓝", "#0078ff"),
  color("K", "群青", "#1e30ff"),
  // 紫、粉
  color("L", "薰衣草", "#b7a2d7"),
  color("M", "灰紫", "#bfb2d0"),
  color("N", "蓝紫", "#7400ff"),
  color("O", "浅紫", "#ac63ff"),
  color("P", "深紫", "#730bb2"),
  color("Q", "紫", "#9a00fc"),
  color("R", "葡萄紫", "#9946c1"),
  color("S", "亮紫", "#c219ff"),
  color("T", "淡粉紫", "#ff9bff"),
  color("U", "洋红", "#e14bdc"),
  color("V", "亮洋红", "#ff4ff5"),
  color("W", "品红", "#ff00f0"),
  color("X", "桃红", "#fb50bd"),
  color("Y", "粉", "#ff7dc1"),
];

if (PALETTE.length !== PALETTE_SIZE) throw new Error(`palette has ${PALETTE.length} colors, expected ${PALETTE_SIZE}`);

/** 调色板键的形状：单个字母 a–z 或 A–Y（关卡格式与 Job 参数都按它读）。 */
export const PALETTE_KEY_PATTERN = /^[a-zA-Y]$/;

/** 画作行字符串里的空格。 */
export const EMPTY_CELL = ".";

/** 键对应的颜色；未知键是调用方的错误。 */
export function paletteColor(key: string): PaletteColor {
  const found = PALETTE.find((c) => c.key === key);
  if (found === undefined) throw new RangeError(`unknown palette key ${key}`);
  return found;
}
