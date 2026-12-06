// 登记表（ADR-0027 §9）：表构造时一次报全问题、按名取与身份、策略统一入口的三种失败与业务错误透传、合同测试辅助。
import { describe, expect, test } from "vitest";
import {
  defineRegistry,
  defineStrategyRegistry,
  GameFailure,
  isRegistry,
  RegistryContractError,
  RegistryDefinitionError,
  strategyContract,
  z,
} from "../../src/index.ts";
import { describeRegistryContract } from "../../src/testing/index.ts";

function definitionProblems(run: () => unknown): readonly string[] {
  try {
    run();
  } catch (error) {
    if (error instanceof RegistryDefinitionError) return error.problems;
    throw error;
  }
  throw new Error("expected a RegistryDefinitionError");
}

describe("data registries", () => {
  const picks = defineRegistry({
    kind: "final_pick",
    title: "最终挑选",
    entries: [
      { key: "loss", version: 2, title: "损失小", weight: 1 },
      { key: "fidelity", version: 1, title: "保真分高", weight: 2 },
    ],
  });

  test("entries keep the registration order and are taken by name with their identity", () => {
    expect(picks.keys).toEqual(["loss", "fidelity"]);
    expect(picks.get("fidelity").weight).toBe(2);
    expect(picks.ref("loss")).toBe("final_pick/loss@2");
    expect(picks.ref("loss", 1)).toBe("final_pick/loss@1");
    expect(picks.has("missing")).toBe(false);
    expect(isRegistry(picks)).toBe(true);
    expect(isRegistry({ ...picks, kind: "copy" })).toBe(true);
    expect(isRegistry({ kind: "final_pick", entries: [] })).toBe(false);
  });

  test("an unregistered name throws with the registered names", () => {
    expect(() => picks.get("missing")).toThrow("final_pick missing is not registered (registered: loss, fidelity)");
  });

  test("choice() and enumValues() carry the titles in order", () => {
    expect(picks.choice().parse("fidelity")).toBe("fidelity");
    expect(picks.choice().safeParse("missing").success).toBe(false);
    expect(picks.enumValues()).toEqual([
      { value: "loss", title: "损失小" },
      { value: "fidelity", title: "保真分高" },
    ]);
  });

  test("the table is frozen", () => {
    expect(Object.isFrozen(picks)).toBe(true);
    expect(Object.isFrozen(picks.entries)).toBe(true);
  });

  test("names, versions, titles, duplicates, meta and refs are checked together at construction", () => {
    expect(
      definitionProblems(() =>
        defineRegistry({
          kind: "Bad-Kind",
          title: "",
          meta: z.object({ steps: z.array(z.string()), apply: z.custom((v) => typeof v === "function") }),
          refs: { steps: "process_strategy", other: "x" },
          entries: [
            { key: "a", version: 1, title: "甲", steps: ["p"], apply: () => 0 },
            { key: "a", version: 0, title: " ", steps: "p", apply: 1 },
            { key: `k${"_x".repeat(20)}`, version: 1.5, title: "长", steps: [], apply: () => 0 },
          ],
        }),
      ),
    ).toEqual([
      "kind Bad-Kind must be snake_case",
      "has no title",
      "entry a: version 0 must be a positive integer",
      "entry a: has no title",
      "entry a: steps Invalid input: expected array, received string",
      "entry a: apply Invalid input",
      "entry a: registered twice",
      `entry k${"_x".repeat(20)}: key k${"_x".repeat(20)} is longer than 40 characters`,
      `entry k${"_x".repeat(20)}: version 1.5 must be a positive integer`,
      "refs.other is not a meta field",
    ]);
  });

  test("meta reads only its declared keys, so entries may carry more", () => {
    expect(() =>
      defineRegistry({
        kind: "layout",
        title: "布局",
        meta: z.strictObject({ size: z.int() }),
        entries: [{ key: "ring", version: 1, title: "环", size: 3, extra: true }],
      }),
    ).not.toThrow();
  });

  test("a table needs at least one entry", () => {
    expect(definitionProblems(() => defineRegistry({ kind: "empty", title: "空", entries: [] }))).toEqual([
      "has no entries",
    ]);
  });
});

describe("strategy registries", () => {
  const contract = strategyContract({
    input: z.object({ values: z.array(z.int()) }),
    output: z.array(z.int()),
    invariants: (input, output) =>
      output.length === input.values.length ? [] : [`length ${output.length} differs from ${input.values.length}`],
    context: (seed: number) => ({ seed }),
    examples: [{ values: [3, 1, 2] }],
  });
  const sorts = defineStrategyRegistry({
    kind: "sort_strategy",
    title: "排序",
    contract,
    entries: [
      contract.define({
        key: "asc",
        version: 1,
        title: "升序",
        apply: ({ values }) => [...values].sort((a, b) => a - b),
      }),
      contract.define({ key: "drop", version: 1, title: "丢一个", apply: ({ values }) => values.slice(1) }),
      contract.define({ key: "text", version: 1, title: "转文字", apply: ({ values }) => values.map(String) as never }),
      contract.define({
        key: "boom",
        version: 3,
        title: "出错",
        apply: () => {
          throw new TypeError("bad index");
        },
      }),
      contract.define({
        key: "business",
        version: 1,
        title: "业务失败",
        apply: () => {
          throw new GameFailure("SORT_EMPTY", "nothing to sort");
        },
      }),
    ],
  });

  test("run validates the delivery and returns it", () => {
    expect(sorts.get("asc").run({ values: [3, 1, 2] }, { seed: 1 })).toEqual([1, 2, 3]);
    expect(sorts.template).toBe("STRATEGY");
  });

  test("a delivery that breaks the schema, an invariant or throws becomes a RegistryContractError with its stage", () => {
    const failure = (key: string) => {
      try {
        sorts.get(key).run({ values: [3, 1, 2] }, { seed: 1 });
      } catch (error) {
        if (!(error instanceof RegistryContractError)) throw error;
        return { identity: error.identity, stage: error.stage, message: error.message };
      }
      throw new Error("expected a failure");
    };
    expect(failure("drop")).toEqual({
      identity: "sort_strategy/drop@1",
      stage: "INVARIANT_VIOLATED",
      message: "sort_strategy/drop@1 INVARIANT_VIOLATED: length 2 differs from 3",
    });
    expect(failure("text").stage).toBe("OUTPUT_INVALID");
    expect(failure("boom")).toEqual({
      identity: "sort_strategy/boom@3",
      stage: "FAILED",
      message: "sort_strategy/boom@3 FAILED: TypeError: bad index",
    });
  });

  test("business failures pass through unchanged", () => {
    expect(() => sorts.get("business").run({ values: [] }, { seed: 1 })).toThrow(GameFailure);
  });

  test("a contract without examples is rejected", () => {
    expect(() =>
      defineStrategyRegistry({
        kind: "none",
        title: "无",
        contract: { ...contract, examples: [] as never },
        entries: [contract.define({ key: "asc", version: 1, title: "升序", apply: ({ values }) => values })],
      }),
    ).toThrow(RegistryDefinitionError);
  });
});

// 合同测试辅助：一张策略表 + 一张数据表（数据表不生成用例），随机数由上下文按种子给出，同种子结果相同。
const shuffleContract = strategyContract({
  input: z.object({ values: z.array(z.int()) }),
  output: z.array(z.int()),
  context: (seed: number) => ({
    next: (() => {
      let s = seed;
      return () => (s = (s * 48271) % 2147483647);
    })(),
  }),
  examples: [{ values: [1, 2, 3] }, { values: [] }],
});
describeRegistryContract({
  id: "sort-lab",
  title: "排序实验",
  errorPrefix: "SORT_LAB",
  products: [],
  jobs: [],
  registries: [
    defineStrategyRegistry({
      kind: "shuffle",
      title: "洗牌",
      contract: shuffleContract,
      entries: [
        shuffleContract.define({
          key: "rotate",
          version: 1,
          title: "按种子轮转",
          apply: ({ values }, ctx) => {
            const n = values.length === 0 ? 0 : ctx.next() % values.length;
            return [...values.slice(n), ...values.slice(0, n)];
          },
        }),
      ],
    }),
    defineRegistry({ kind: "final_pick", title: "最终挑选", entries: [{ key: "loss", version: 1, title: "损失小" }] }),
  ],
});
