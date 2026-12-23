import { describe, expect, test } from "vitest";
import { defineJob, evidenceRef, gradeRef, itemRef, jsonSchemaOf, z } from "../../src/index.ts";
import { createFakeContext } from "../../src/testing/index.ts";

describe("references in parameters", () => {
  test("itemRef, gradeRef and evidenceRef keep x-ref in the JSON Schema (2020-12)", () => {
    const params = z.strictObject({
      lead: itemRef("card"),
      extras: z.array(itemRef("card")).max(3),
      target: gradeRef("card").optional(),
      evidence: evidenceRef(),
    });
    const schema = jsonSchemaOf(params);
    expect(schema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(schema.properties).toMatchObject({
      lead: { type: "string", "x-ref": { kind: "ITEM", product: "card" } },
      extras: { type: "array", items: { type: "string", "x-ref": { kind: "ITEM", product: "card" } } },
      target: { type: "string", "x-ref": { kind: "GRADE", product: "card" } },
      evidence: { type: "string", "x-ref": { kind: "IMAGE_EVIDENCE" } },
    });
  });

  test("enum titles use oneOf + const + title, no extension keywords", () => {
    const schema = jsonSchemaOf(
      z.strictObject({ size: z.union([z.literal("S").meta({ title: "小" }), z.literal("L").meta({ title: "大" })]) }),
    );
    expect(JSON.stringify(schema)).toContain('"title":"小"');
  });

  test("schemas JSON Schema cannot express are refused", () => {
    expect(() => jsonSchemaOf(z.strictObject({ at: z.date() }))).toThrow();
  });
});

describe("fake context", () => {
  const job = defineJob({
    type: "card_lab.card_draw",
    title: "抽卡",
    description: "抽一张卡",
    kind: "PLAIN",
    params: z.strictObject({ count: z.int() }),
    result: z.strictObject({ total: z.int() }),
    execution: "LEAF",
    async execute(ctx, params) {
      await ctx.progress(1, 1);
      ctx.log.info("card.drawn", { count: params.count });
      if (params.count > 9) ctx.fail("CARD_LAB_TOO_MANY", "最多 9 张");
      const input = await ctx.readInput("deck");
      return { total: params.count + ctx.seed() + input.content.byteLength };
    },
  });

  test("runs game code with fixed inputs, time and seed, and records progress and logs", async () => {
    const ctx = createFakeContext({
      params: { count: 2 },
      seed: 40,
      inputs: {
        deck: [{ item_id: "i1", product: "deck", attributes: {}, content: new Uint8Array(3), media_type: "x/y" }],
      },
    });
    if (job.kind !== "PLAIN" || job.execution !== "LEAF") throw new Error("leaf job expected");
    expect(await job.execute(ctx, ctx.params)).toEqual({ total: 45 });
    expect(ctx.progressCalls).toEqual([{ done: 1, total: 1 }]);
    expect(ctx.logLines).toEqual([{ level: "info", event: "card.drawn", fields: { count: 2 } }]);
    expect(ctx.now().toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });

  test("fail throws a GameFailure with the code; missing inputs throw", async () => {
    const ctx = createFakeContext({ params: { count: 10 } });
    if (job.kind !== "PLAIN" || job.execution !== "LEAF") throw new Error("leaf job expected");
    await expect(job.execute(ctx, ctx.params)).rejects.toMatchObject({
      name: "GameFailure",
      code: "CARD_LAB_TOO_MANY",
    });
    await expect(createFakeContext({ params: {} }).readInput("deck")).rejects.toThrow("no input deck[0]");
  });

  test("readEvidence returns the given bytes by id; an unknown id fails like cleaned-up evidence", async () => {
    const content = Uint8Array.of(1, 2, 3);
    const ctx = createFakeContext({ params: {}, evidence: [{ id: "e1", media_type: "image/png", content }] });
    const read = await ctx.readEvidence("e1");
    expect(read).toEqual({ id: "e1", media_type: "image/png", content: Uint8Array.of(1, 2, 3) });
    read.content[0] = 9;
    expect([...(await ctx.readEvidence("e1")).content]).toEqual([1, 2, 3]);
    await expect(ctx.readEvidence("e2")).rejects.toMatchObject({ name: "GameFailure", code: "EVIDENCE_EXPIRED" });
  });
});
