// 出关的登记表（ADR-0027 §9，B2-0010 §3）：项的实现在共用代码（`src/shared`，两端都用、不得引用 SDK），表在这里声明；
// 骨架按名取出后把实现对象传给共用算法。出画的表在 `art/` 下各自的文件里；全部表经 `module.ts` 的 `registries` 列出。
import { defineRegistry } from "@erp4/sdk";
import { l2 } from "../shared/index.ts";

/**
 * 难度模型（B2-0008 §7）：尺子——模型名决定胜率能否互比，规格 `difficulty.model` 按名选用，所以只有一项也登记
 * （ADR-0027 §10 ②）；属性 `difficulty_model` 的 ENUM 值由它生成。
 */
export const DIFFICULTY_MODELS = defineRegistry({ kind: "difficulty_model", title: "难度模型", entries: [l2] });
