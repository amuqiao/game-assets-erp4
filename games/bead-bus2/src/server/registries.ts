// 出关的登记表（ADR-0027 §9，B2-0010 §3）：项的实现在共用代码（`src/shared`，两端都用、不得引用 SDK），表在这里声明；
// 骨架按名取出后把实现对象传给共用算法。出画的表在 `art/` 下各自的文件里；全部表经 `module.ts` 的 `registries` 列出。
import { defineRegistry } from "@erp4/sdk";
import { l2, peelCluster, peelRoundRobin, peelSeeded, priority, weighted } from "../shared/index.ts";

/** 难度模型（B2-0008 §7）：规格 `difficulty.model` 按名选用；属性 `difficulty_model` 的 ENUM 值由它生成。 */
export const DIFFICULTY_MODELS = defineRegistry({ kind: "difficulty_model", title: "难度模型", entries: [l2] });

/** 排布（R33，B2-0007 §2）：出关配置 `layout.name` 按名选用；关卡属性 `layout` 与报告记录所用排布。 */
export const LAYOUTS = defineRegistry({
  kind: "layout",
  title: "排布",
  entries: [peelRoundRobin, peelCluster, peelSeeded],
});

export const DEFAULT_LAYOUT = "peel_round_robin";

/** 加难选择（B2-0007 §4）：出关配置 `search.name` 按名选用。 */
export const SEARCH_STRATEGIES = defineRegistry({
  kind: "search_strategy",
  title: "加难选择",
  entries: [priority, weighted],
});

export const DEFAULT_SEARCH = "priority";
