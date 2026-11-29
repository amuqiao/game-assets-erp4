// Game declarations as engine types (no database): kinds, queues and child types; the platform parameters of
// production and batch types; the batch plan check; a composite running the game's code with the SDK's context.
import type { AnyJobType, OrchestrationContext } from "@erp4/jobs";
import { createErrorRegistry, PLATFORM_ERRORS } from "@erp4/platform";
import { defineGame, defineJob, defineProduct, type GameDeclaration, itemRef, z } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { planEntries } from "../../application/plan.ts";
import type { ProductionDeps } from "../../application/ports.ts";
import { productionParams } from "../../contract/shapes.ts";
import { gameJobTypes } from "../../interface/game-jobs.ts";

const card = defineProduct({
  id: "card",
  title: "卡",
  attributes: [{ name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN" }],
  title_attribute: "name",
  media: { content: ["text/plain"] },
  sources: [{ role: "base", title: "底卡", product: "card", required: false }],
});

const noItems = async () => ({ items: [] });
const draw = defineJob({
  type: "card.draw",
  title: "抽卡",
  description: "抽",
  kind: "PRODUCTION",
  execution: "LEAF",
  product: "card",
  inputs: ["base"],
  max_items: 3,
  params: z.strictObject({
    count: z.int().min(1).meta({ title: "张数" }),
    base: itemRef("card").optional().meta({ title: "底卡" }),
  }),
  execute: noItems,
});
const drawMany = defineJob({
  type: "card.draw_many",
  title: "批量抽卡",
  description: "批量",
  kind: "BATCH",
  entry_type: "card.draw",
  select: "MATCHED",
  params: z.strictObject({ counts: z.array(z.int()).min(1).meta({ title: "各次张数" }) }),
  plan: (params) => params.counts.map((count) => ({ count })),
});
const combo = defineJob({
  type: "card.combo",
  title: "组合",
  description: "组合",
  kind: "COMPOSITE",
  execution: "ORCHESTRATED",
  child_types: ["card.draw"],
  params: z.strictObject({}),
  result: z.unknown(),
  async run(ctx) {
    const before = await ctx.step("count", async () => 2);
    await ctx.submitChild("a", "card.draw", { count: 1 }, { required: false });
    const waited = await ctx.awaitChildren(["a"]);
    const child = waited.children.a;
    if (child?.state !== "SUCCEEDED") ctx.fail("LAB_BROKEN", child?.code);
    return { before, waited };
  },
});

const game: GameDeclaration = defineGame({
  id: "lab",
  title: "实验",
  errorPrefix: "LAB",
  products: [card],
  jobs: [draw, drawMany, combo],
});

const deps = {
  items: {} as ProductionDeps["items"],
  database: {} as ProductionDeps["database"],
  registry: {
    games: [game],
    game: (id: string) => (id === "lab" ? game : undefined),
    errors: createErrorRegistry([...PLATFORM_ERRORS]),
  },
} satisfies ProductionDeps;

const types = () => new Map(gameJobTypes(deps).map((t) => [t.type, t]));

describe("game Job types", () => {
  test("every game kind becomes an engine type with hooks where the platform does work", () => {
    expect(
      [...types().values()].map((t) => [
        t.type,
        t.kind,
        t.execution,
        t.queue,
        t.execution === "ORCHESTRATED" ? t.childTypes : null,
        typeof t.admit,
        typeof t.commit,
      ]),
    ).toEqual([
      ["card.draw", "PRODUCTION", "LEAF", "jobs.default", null, "function", "function"],
      ["card.draw_many", "BATCH", "ORCHESTRATED", "jobs.orchestration", ["card.draw"], "function", "function"],
      ["card.combo", "COMPOSITE", "ORCHESTRATED", "jobs.orchestration", ["card.draw"], "undefined", "undefined"],
    ]);
  });

  test("a production type may end with its output and item codes; a batch also with its entry's and its own", () => {
    const all = types();
    expect(all.get("card.draw")?.errors).toEqual([
      "PRODUCTION_OUTPUT_INVALID",
      "PRODUCT_DEACTIVATED",
      "ITEM_ATTRIBUTE_INVALID",
      "MEDIA_TYPE_NOT_ALLOWED",
      "ITEM_CONTENT_MISSING",
      "ITEM_DELETED",
    ]);
    expect(all.get("card.draw_many")?.errors).toContain("JOB_BATCH_ENTRY_FAILED");
  });

  test("a production type takes target_grade; a MATCHED batch requires it", () => {
    const all = types();
    const production = all.get("card.draw") as AnyJobType;
    expect(z.toJSONSchema(production.params, { io: "input" })).toMatchObject({
      properties: { target_grade: { type: "string", "x-ref": { kind: "GRADE", product: "card" } } },
      required: ["count"],
    });
    const batch = all.get("card.draw_many") as AnyJobType;
    expect(batch.params.safeParse({ counts: [1] }).success).toBe(false);
    expect(batch.params.parse({ counts: [1], target_grade: "top" })).toEqual({ counts: [1], target_grade: "top" });
  });

  test("a batch plan gets the platform parameters and is parsed with the entry's; bad plans are refused", () => {
    if (drawMany.kind !== "BATCH" || draw.kind !== "PRODUCTION") throw new Error("fixture kinds");
    expect(planEntries(drawMany, productionParams(draw), { counts: [1, 2], target_grade: "top" })).toEqual([
      { count: 1, target_grade: "top" },
      { count: 2, target_grade: "top" },
    ]);
    expect(() => planEntries(drawMany, productionParams(draw), { counts: [0], target_grade: "top" })).toThrow(
      expect.objectContaining({ code: "VALIDATION_FAILED" }),
    );
    expect(() => planEntries(drawMany, productionParams(draw), { counts: [] })).toThrow(
      expect.objectContaining({ code: "VALIDATION_FAILED" }),
    );
  });

  test("a composite runs the game's code with the SDK's orchestration context", async () => {
    const type = types().get("card.combo");
    if (type?.execution !== "ORCHESTRATED") throw new Error("expected an orchestrated type");
    const submitted: unknown[] = [];
    const outcome = (state: "SUCCEEDED" | "FAILED") =>
      ({
        kind: "DONE",
        children: { a: state === "SUCCEEDED" ? { state, job_id: "c", result: 1 } : { state, job_id: "c", code: "X" } },
      }) as const;
    const engineContext = (state: "SUCCEEDED" | "FAILED") =>
      ({
        job_id: "j",
        params: {},
        step: async (_name: string, work: (signal: AbortSignal) => Promise<unknown>) =>
          work(new AbortController().signal),
        submitChild: async (...args: unknown[]) => {
          submitted.push(args);
        },
        awaitChildren: async () => outcome(state),
      }) as unknown as OrchestrationContext<unknown>;
    await expect(type.run(engineContext("SUCCEEDED"), {})).resolves.toEqual({
      before: 2,
      waited: outcome("SUCCEEDED"),
    });
    expect(submitted).toEqual([["a", "card.draw", { count: 1 }, { required: false }]]);
    await expect(type.run(engineContext("FAILED"), {})).rejects.toMatchObject({
      name: "AppError",
      code: "LAB_BROKEN",
      detail: "X",
    });
  });
});
