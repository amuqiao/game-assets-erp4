// 难度模型（B2-0008 §7）：模型的实现与类型。登记表 `difficulty_model` 在服务端（`src/server/registries.ts`），
// 共用代码不按名查表，由调用方传入模型或表（ADR-0027 §9.4）。
import type { DifficultyModel } from "./types.ts";

export * from "./l2.ts";
export * from "./types.ts";

/** 按名取模型的表（服务端登记表满足这个形状）；规格检查与解析用它。 */
export interface DifficultyModels {
  readonly keys: readonly string[];
  has(key: string): boolean;
  get(key: string): DifficultyModel;
}
