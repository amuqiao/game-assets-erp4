// 批量的平台参数（ADR-0025 §2、ADR-0015 §7）：排名批量自己收 `preference` 与 `recommend`，不交给条目；不排名的批量把
// 条目的 `preference` 交给每个条目。`target_grade` 两种都交。
import { describe, expect, test } from "vitest";
import { batchParams, defineJob, defineProduct, entryPlatformParams, z } from "../../src/index.ts";
import type { BatchJobDeclaration, ProductionJobDeclaration } from "../../src/jobs.ts";

const thing = defineProduct({
  id: "thing",
  title: "东西",
  attributes: [{ name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true }],
  title_attribute: "name",
  media: { content: ["text/plain"] },
});

const entryOf = (preferences?: ProductionJobDeclaration["preferences"]) =>
  defineJob({
    type: "t.make",
    title: "做",
    description: "做一件",
    kind: "PRODUCTION",
    execution: "LEAF",
    product: thing.id,
    max_items: 1,
    ...(preferences === undefined ? {} : { preferences }),
    params: z.strictObject({ name: z.string().meta({ title: "名" }) }),
    execute: async () => ({ items: [] }),
  }) as ProductionJobDeclaration;

const batchOf = (ranking?: BatchJobDeclaration["ranking"]): BatchJobDeclaration =>
  defineJob({
    type: "t.batch",
    title: "批量",
    description: "批量",
    kind: "BATCH",
    entry_type: "t.make",
    select: "ALL",
    ...(ranking === undefined ? {} : { ranking }),
    params: z.strictObject({ n: z.int().min(1).max(3).meta({ title: "数" }) }),
    plan: (p) => Array.from({ length: p.n }, (_, i) => ({ name: `e${i}` })),
  }) as BatchJobDeclaration;

const ranking = { recommend: 2, preferences: { allowed: ["big", "small"], default: "big" } };

describe("排名批量", () => {
  test("takes preference and recommend with the declared defaults", () => {
    const parsed = batchParams(batchOf(ranking), entryOf()).parse({ n: 2 });
    expect(parsed).toEqual({ n: 2, preference: "big", recommend: 2 });
  });

  test("refuses a preference it does not allow and a recommend out of range", () => {
    const schema = batchParams(batchOf(ranking), entryOf());
    expect(() => schema.parse({ n: 1, preference: "odd" })).toThrow();
    expect(() => schema.parse({ n: 1, recommend: 51 })).toThrow();
    expect(() => schema.parse({ n: 1, recommend: -1 })).toThrow();
  });

  test("hands entries only target_grade: the preference stays with the batch", () => {
    const params = { n: 1, preference: "small", recommend: 1, target_grade: "top" };
    expect(entryPlatformParams(batchOf(ranking), params)).toEqual({ target_grade: "top" });
  });
});

describe("不排名的批量", () => {
  test("takes the entry type's preference, has no recommend, and hands the preference to every entry", () => {
    const batch = batchOf();
    const schema = batchParams(batch, entryOf({ allowed: ["big"], default: "big" }));
    const parsed = schema.parse({ n: 1 });
    expect(parsed).toEqual({ n: 1, preference: "big" });
    expect(() => schema.parse({ n: 1, recommend: 1 })).toThrow();
    expect(entryPlatformParams(batch, parsed)).toEqual({ preference: "big" });
  });
});
