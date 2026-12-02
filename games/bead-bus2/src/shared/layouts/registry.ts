// 排布策略登记表（R33，B2-0007 §2）：出关配置 `layout.name` 按名选用，缺省 `peel_round_robin`；关卡属性 `layout`
// 与报告记录所用策略。新增策略 = 新增一个实现 + 在这里登记一行 + 通过合格测试，不改出关流程。
import { registry } from "../registry.ts";
import { peelCluster, peelRoundRobin, peelSeeded } from "./strategies.ts";
import type { LayoutStrategy } from "./types.ts";

export const LAYOUTS = registry<LayoutStrategy>("layout", [peelRoundRobin, peelCluster, peelSeeded]);

export const DEFAULT_LAYOUT = "peel_round_robin";
