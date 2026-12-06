// 同色系的明暗一档（像素画的 hue shifting 与选择性描边 selout 用）：在调色板里找比本色暗（亮）一档、色相最接近的颜色。
// 目标色 = 本色的 L* 降（升）一档、a*b* 不变（变亮时略降彩度，模拟受光发白），取 CIEDE2000 最近且明度确实更暗（更亮）的一色；
// 没有更暗（更亮）的颜色时为 null。纯函数、确定（结果只依赖调色板常量）。
import { PALETTE } from "../../../../shared/palette.ts";
import { deltaE2000, PALETTE_LAB } from "../../color.ts";

/** 一档的明度差（L*）。 */
const STEP = 22;
/** 至少要差这么多明度才算「另一档」。 */
const MIN_GAP = 8;

function nearestShade(index: number, direction: -1 | 1): string | null {
  const [L, a, b] = PALETTE_LAB[index] as readonly [number, number, number];
  const chroma = direction < 0 ? 1 : 0.6;
  const target = [L + direction * STEP, a * chroma, b * chroma] as const;
  let best: { key: string; d: number } | null = null;
  PALETTE.forEach((c, j) => {
    const Lj = (PALETTE_LAB[j] as readonly number[])[0] as number;
    if (direction < 0 ? Lj > L - MIN_GAP : Lj < L + MIN_GAP) return;
    const d = deltaE2000(PALETTE_LAB[j] as never, target);
    if (best === null || d < best.d) best = { key: c.key, d };
  });
  return (best as { key: string } | null)?.key ?? null;
}

const table = (direction: -1 | 1) => new Map(PALETTE.map((c, i) => [c.key, nearestShade(i, direction)]));
const DARKER = table(-1);
const LIGHTER = table(1);

/** 暗一档；没有更暗的为 null。未知键是调用方的错误。 */
export function darkerOf(key: string): string | null {
  if (!DARKER.has(key)) throw new RangeError(`unknown palette key ${key}`);
  return DARKER.get(key) ?? null;
}

/** 亮一档；没有更亮的为 null。 */
export function lighterOf(key: string): string | null {
  if (!LIGHTER.has(key)) throw new RangeError(`unknown palette key ${key}`);
  return LIGHTER.get(key) ?? null;
}

/** 主体外缘描边色：调色板里最暗的一色（黑）。 */
export const OUTLINE_KEY = "a";
