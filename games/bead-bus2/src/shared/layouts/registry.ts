// 排布策略登记表（R33，B2-0007 §2）：规格 `structure.layout` 按名选用，缺省 `peel_round_robin`；关卡属性 `layout`
// 与报告记录所用策略。新增策略 = 新增一个实现 + 在这里登记 + `layout` ENUM 值 + 单元测试，不改出关流程。
import { peelCluster, peelRoundRobin, peelSeeded } from "./strategies.ts";
import type { LayoutStrategy } from "./types.ts";

export const LAYOUTS: Readonly<Record<string, LayoutStrategy>> = {
  peel_round_robin: peelRoundRobin,
  peel_cluster: peelCluster,
  peel_seeded: peelSeeded,
};

export const LAYOUT_KEYS: readonly string[] = Object.keys(LAYOUTS);

export const DEFAULT_LAYOUT = "peel_round_robin";

export const isLayoutKey = (key: string): boolean => Object.hasOwn(LAYOUTS, key);

export function layoutStrategy(key: string): LayoutStrategy {
  const strategy = LAYOUTS[key];
  if (strategy === undefined) throw new RangeError(`layout ${key} is not registered`);
  return strategy;
}
