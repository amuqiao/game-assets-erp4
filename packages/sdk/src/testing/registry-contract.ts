// `describeRegistryContract(game)`（ADR-0027 §9）：对游戏声明里每张策略模板的表，按合同的 `examples` × 种子 [1, 2] 生成
// 测试——每一项经统一入口 `run` 跑通（交付合格式、守约束），同入参同种子再跑一次结果相同。示例在合同里，增删项不用改测试。
import { describe, expect, test } from "vitest";
import type { GameDeclaration } from "../game.ts";
import { isStrategyRegistry } from "../registry.ts";

const SEEDS = [1, 2] as const;

export function describeRegistryContract(game: GameDeclaration): void {
  describe(`${game.id} registry contract`, () => {
    for (const registry of game.registries ?? []) {
      if (!isStrategyRegistry(registry)) continue;
      const { contract } = registry;
      for (const key of registry.keys)
        contract.examples.forEach((example, index) => {
          for (const seed of SEEDS)
            test(`${registry.ref(key)} example ${index + 1} seed ${seed}: fits the contract and is deterministic`, () => {
              const entry = registry.get(key);
              const input = contract.input.parse(example);
              const first = entry.run(input, contract.context(seed));
              expect(entry.run(contract.input.parse(example), contract.context(seed))).toEqual(first);
            });
        });
    }
  });
}
