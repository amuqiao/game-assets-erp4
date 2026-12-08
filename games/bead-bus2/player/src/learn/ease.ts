// 缓动（B2-0018 §4）：只用 ADR 列出的标准曲线名。输入输出都在 [0, 1] 附近（back-out 会略超过 1）。
import type { EaseName } from "../../../src/shared/index.ts";

const BACK = 1.70158;

const EASES: Record<EaseName, (t: number) => number> = {
  linear: (t) => t,
  "ease-out": (t) => 1 - (1 - t) ** 3,
  "ease-in": (t) => t ** 3,
  "ease-in-out": (t) => -(Math.cos(Math.PI * t) - 1) / 2,
  "back-out": (t) => 1 + (BACK + 1) * (t - 1) ** 3 + BACK * (t - 1) ** 2,
  "bounce-out": (t) => {
    const n = 7.5625;
    const d = 2.75;
    if (t < 1 / d) return n * t * t;
    if (t < 2 / d) return n * (t - 1.5 / d) ** 2 + 0.75;
    if (t < 2.5 / d) return n * (t - 2.25 / d) ** 2 + 0.9375;
    return n * (t - 2.625 / d) ** 2 + 0.984375;
  },
  // 一个正弦驼峰（0 → 1 → 0）；要振荡几次的槽自己乘频率。
  sine: (t) => Math.sin(Math.PI * t),
};

export const easeOf = (name: EaseName, t: number): number => (EASES[name] as (t: number) => number)(t);
