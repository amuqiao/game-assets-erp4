// 难度模型登记表（B2-0008 §7）：规格 `difficulty.model` 按名选用；属性 `difficulty_model` 的 ENUM 值由它生成。
import { registry } from "../registry.ts";
import { l2 } from "./l2.ts";
import type { DifficultyModel } from "./types.ts";

export * from "./l2.ts";
export * from "./types.ts";

export const DIFFICULTY_MODELS = registry<DifficultyModel>("difficulty model", [l2]);
