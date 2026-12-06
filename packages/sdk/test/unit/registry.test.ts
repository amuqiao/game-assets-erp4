// 登记表（ADR-0027 §9）：合同（kind 后缀、示例）、定义项时一次报全问题（名字、版本、标题、meta 纯数据）、造表（项出自
// 本合同、不重名）、按名取与身份、项即带校验的函数（三种失败与业务错误透传）、合同测试辅助。
import { describe, expect, test } from "vitest";
import {
  defineRegistry,
  GameFailure,
  isRegistry,
  RegistryContractError,
  RegistryDefinitionError,
  registryContract,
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

const sortContract = registryContract({
  kind: "sort_craft",
  meta: z.strictObject({ stable: z.boolean() }),
  input: z.object({ values: z.array(z.int()) }),
  output: z.array(z.int()),
  invariants: (input, output) =>
    output.length === input.values.length ? [] : [`length ${output.length} differs from ${input.values.length}`],
  context: (seed: number) => ({ seed }),
  examples: [{ values: [3, 1, 2] }],
});
const asc = sortContract.define({ key: "asc", version: 2, title: "升序", meta: { stable: true } }, ({ values }) =>
  [...values].sort((a, b) => a - b),
);
const desc = sortContract.define({ key: "desc", version: 1, title: "降序", meta: { stable: false } }, ({ values }) =>
  [...values].sort((a, b) => b - a),
);
const sorts = defineRegistry({ title: "排序", contract: sortContract, entries: [asc, desc] });

describe("tables", () => {
  test("entries keep the registration order and are taken by name with their identity and meta", () => {
    expect(sorts.kind).toBe("sort_craft");
    expect(sorts.keys).toEqual(["asc", "desc"]);
    expect(sorts.get("desc")).toBe(desc);
    expect(sorts.get("asc").meta).toEqual({ stable: true });
    expect([asc.key, asc.version, asc.title]).toEqual(["asc", 2, "升序"]);
    expect(sorts.ref("asc")).toBe("sort_craft/asc@2");
    expect(sorts.ref("asc", 1)).toBe("sort_craft/asc@1");
    expect(sorts.has("missing")).toBe(false);
    expect(isRegistry(sorts)).toBe(true);
    expect(isRegistry({ kind: "sort_craft", entries: [] })).toBe(false);
  });

  test("an unregistered name throws with the registered names", () => {
    expect(() => sorts.get("missing")).toThrow("sort_craft missing is not registered (registered: asc, desc)");
  });

  test("choice() and enumValues() carry the titles in order", () => {
    expect(sorts.choice().parse("desc")).toBe("desc");
    expect(sorts.choice().safeParse("missing").success).toBe(false);
    expect(sorts.enumValues()).toEqual([
      { value: "asc", title: "升序" },
      { value: "desc", title: "降序" },
    ]);
  });

  test("the table, its entries and their meta are frozen", () => {
    expect(Object.isFrozen(sorts)).toBe(true);
    expect(Object.isFrozen(sorts.entries)).toBe(true);
    expect(Object.isFrozen(asc)).toBe(true);
    expect(Object.isFrozen(asc.meta)).toBe(true);
  });

  test("a table takes only entries of its own contract, each once, and at least one", () => {
    const other = registryContract({
      kind: "other_craft",
      input: z.object({ values: z.array(z.int()) }),
      output: z.array(z.int()),
      examples: [{ values: [] }],
    });
    const stray = other.define({ key: "same", version: 1, title: "原样" }, ({ values }) => values);
    expect(
      definitionProblems(() =>
        defineRegistry({ title: "", contract: sortContract, entries: [asc, asc, stray as never] }),
      ),
    ).toEqual(["has no title", "entry asc: registered twice", "entry same: is not defined by this contract"]);
    expect(definitionProblems(() => defineRegistry({ title: "空", contract: sortContract, entries: [] }))).toEqual([
      "has no entries",
    ]);
  });
});

describe("contracts and entries", () => {
  test("a kind is snake_case and ends with _craft or _ruler; a contract needs examples", () => {
    const base = { input: z.int(), output: z.int(), examples: [1] as [number] };
    expect(definitionProblems(() => registryContract({ ...base, kind: "Bad-Kind" }))).toEqual([
      "kind Bad-Kind must be snake_case",
      "kind Bad-Kind must end with _craft or _ruler",
    ]);
    expect(definitionProblems(() => registryContract({ ...base, kind: "final_pick" }))).toEqual([
      "kind final_pick must end with _craft or _ruler",
    ]);
    expect(definitionProblems(() => registryContract({ ...base, kind: "size_ruler", examples: [] as never }))).toEqual([
      "contract has no examples",
    ]);
    expect(() => registryContract({ ...base, kind: "size_ruler" })).not.toThrow();
  });

  test("names, versions, titles and meta are checked together when an entry is defined", () => {
    expect(
      definitionProblems(() =>
        sortContract.define(
          { key: `K${"_x".repeat(20)}`, version: 1.5, title: " ", meta: { stable: 1 as never } },
          (i) => i.values,
        ),
      ),
    ).toEqual([
      `entry K${"_x".repeat(20)}: key K${"_x".repeat(20)} must be snake_case`,
      `entry K${"_x".repeat(20)}: version 1.5 must be a positive integer`,
      `entry K${"_x".repeat(20)}: has no title`,
      `entry K${"_x".repeat(20)}: meta.stable Invalid input: expected boolean, received number`,
    ]);
  });

  test("meta is plain data: functions anywhere in it are rejected", () => {
    const withData = registryContract({
      kind: "model_ruler",
      meta: z.object({ plan: z.object({ games: z.int() }).passthrough() }),
      input: z.int(),
      output: z.int(),
      examples: [1],
    });
    expect(
      definitionProblems(() =>
        withData.define({ key: "m", version: 1, title: "模型", meta: { plan: { games: 3, make: () => 0 } } }, (n) => n),
      ),
    ).toEqual(["entry m: meta.plan.make is a function (meta is data)"]);
  });

  test("an entry without declared meta must not carry meta", () => {
    const plain = registryContract({ kind: "plain_ruler", input: z.int(), output: z.int(), examples: [1] });
    expect(
      definitionProblems(() => plain.define({ key: "p", version: 1, title: "普通", meta: {} as never }, (n) => n)),
    ).toEqual(["entry p: has meta but the contract declares none"]);
    // 没有上下文的合同：项只收一个参数。
    expect(plain.define({ key: "p", version: 1, title: "普通" }, (n) => n * 2)(4)).toBe(8);
  });
});

describe("calling an entry", () => {
  const craft = (key: string, fn: (values: number[]) => unknown) =>
    sortContract.define(
      { key, version: 3, title: key, meta: { stable: true } },
      ({ values }) => fn(values) as number[],
    );

  test("an entry is the validated function itself", () => {
    expect(asc({ values: [3, 1, 2] }, { seed: 1 })).toEqual([1, 2, 3]);
    expect(sorts.get("asc")({ values: [3, 1, 2] }, { seed: 1 })).toEqual([1, 2, 3]);
  });

  test("a delivery that breaks the schema, an invariant or throws becomes a RegistryContractError with its stage", () => {
    const failure = (entry: (input: { values: number[] }, ctx: { seed: number }) => unknown) => {
      try {
        entry({ values: [3, 1, 2] }, { seed: 1 });
      } catch (error) {
        if (!(error instanceof RegistryContractError)) throw error;
        return { identity: error.identity, stage: error.stage, message: error.message };
      }
      throw new Error("expected a failure");
    };
    expect(failure(craft("drop", (v) => v.slice(1)))).toEqual({
      identity: "sort_craft/drop@3",
      stage: "INVARIANT_VIOLATED",
      message: "sort_craft/drop@3 INVARIANT_VIOLATED: length 2 differs from 3",
    });
    expect(failure(craft("text", (v) => v.map(String))).stage).toBe("OUTPUT_INVALID");
    expect(
      failure(
        craft("boom", () => {
          throw new TypeError("bad index");
        }),
      ),
    ).toEqual({
      identity: "sort_craft/boom@3",
      stage: "FAILED",
      message: "sort_craft/boom@3 FAILED: TypeError: bad index",
    });
  });

  test("business failures pass through unchanged", () => {
    const business = craft("business", () => {
      throw new GameFailure("SORT_EMPTY", "nothing to sort");
    });
    expect(() => business({ values: [] }, { seed: 1 })).toThrow(GameFailure);
  });
});

// 合同测试辅助：一张带上下文的工艺表（随机数由上下文按种子给出，同种子结果相同）+ 一张没有上下文的尺子表。
const shuffleContract = registryContract({
  kind: "shuffle_craft",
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
const lengthContract = registryContract({
  kind: "length_ruler",
  input: z.array(z.int()),
  output: z.int(),
  examples: [[1, 2]],
});
describeRegistryContract({
  id: "sort-lab",
  title: "排序实验",
  errorPrefix: "SORT_LAB",
  products: [],
  jobs: [],
  registries: [
    defineRegistry({
      title: "洗牌",
      contract: shuffleContract,
      entries: [
        shuffleContract.define({ key: "rotate", version: 1, title: "按种子轮转" }, ({ values }, ctx) => {
          const n = values.length === 0 ? 0 : ctx.next() % values.length;
          return [...values.slice(n), ...values.slice(0, n)];
        }),
      ],
    }),
    defineRegistry({
      title: "长度",
      contract: lengthContract,
      entries: [lengthContract.define({ key: "count", version: 1, title: "个数" }, (values) => values.length)],
    }),
  ],
});
