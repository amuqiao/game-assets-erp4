// `describeRegistryContract(game)`（ADR-0027 §9.3）：对游戏声明里每张登记表（工艺与尺子），按合同的 `examples` × 种子
// [1, 2]（合同没有上下文时每份示例跑两次）生成测试——每一项直接调用即走统一校验（交付合格式、守约束），同入参同种子
// 再跑一次结果相同。示例在合同里，增删项不用改测试。
import { describe, expect, test } from "vitest";
import type { GameDeclaration } from "../game.ts";

const SEEDS = [1, 2] as const;

export function describeRegistryContract(game: GameDeclaration): void {
  describe(`${game.id} registry contract`, () => {
    for (const registry of game.registries ?? []) {
      const { contract } = registry;
      for (const key of registry.keys)
        contract.examples.forEach((example, index) => {
          for (const seed of SEEDS)
            test(`${registry.ref(key)} example ${index + 1} seed ${seed}: fits the contract and is deterministic`, () => {
              const entry = registry.get(key) as (input: unknown, ctx?: unknown) => unknown;
              const run = () =>
                contract.context === undefined
                  ? entry(contract.input.parse(example))
                  : entry(contract.input.parse(example), contract.context(seed));
              expect(run()).toEqual(run());
            });
        });
    }
  });
}
