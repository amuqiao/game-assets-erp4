// Pixel Bus 的规则核心（B2-0002 §6）：决定结局的全部规则，零依赖、确定；ERP4 的出关与试玩器、Pixel Bus 游戏都只经这里引用。
// 只许引用本目录内的文件（`core-boundary.test.ts`）。
export * from "./attempt.ts";
export * from "./level/format.ts";
export * from "./limits.ts";
export * from "./palette.ts";
export * from "./random.ts";
export * from "./rules/algorithms.ts";
export * from "./rules/board.ts";
export * from "./rules/core.ts";
export * from "./rules/mechanisms.ts";
export * from "./version.ts";
