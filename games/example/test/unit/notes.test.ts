// The example's production, composite and batch code with the SDK's fake contexts (no platform): optional and many
// source roles, the orchestration fake, preferences and the batch plan.
import { type InputItem, jsonSchemaOf } from "@erp4/sdk";
import { createFakeContext, createFakeOrchestrationContext } from "@erp4/sdk/testing";
import { expect, test } from "vitest";
import {
  exampleGame,
  longest,
  notesBatch,
  notesCollect,
  notesCompose,
  notesMake,
  notesWrite,
  shortest,
} from "../../module.ts";

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const noteItem = (id: string, body: string): InputItem => ({
  item_id: id,
  product: "note",
  attributes: { title: id, lines: 1, mood: "CALM" },
  content: new TextEncoder().encode(body),
  media_type: "text/plain",
});

test("notes.write writes count notes with growing lines; without previous it starts afresh", async () => {
  if (notesWrite.kind !== "PRODUCTION" || notesWrite.execution !== "LEAF") throw new Error("leaf production expected");
  const params = notesWrite.params.parse({ title: "早", lines: 2, count: 2 });
  const out = await notesWrite.execute(createFakeContext({ params }), params);
  expect(out.items.map((i) => i.attributes)).toEqual([
    { title: "早", lines: 2, mood: "CALM" },
    { title: "早", lines: 3, mood: "CALM" },
  ]);
  expect(text(out.items[0]?.content.bytes as Uint8Array)).toBe("早 第 1 行\n早 第 2 行");
});

test("notes.write continues the previous note when the optional role is bound", async () => {
  if (notesWrite.kind !== "PRODUCTION" || notesWrite.execution !== "LEAF") throw new Error("leaf production expected");
  const params = notesWrite.params.parse({ title: "晚", lines: 1, previous: "p1" });
  const ctx = createFakeContext({ params, inputs: { previous: [noteItem("p1", "旧的")] } });
  const out = await notesWrite.execute(ctx, params);
  expect(text(out.items[0]?.content.bytes as Uint8Array)).toBe("旧的\n——接上——\n晚 第 1 行");
});

test("readOptionalInput is null for an unbound role, readInput refuses it", async () => {
  const ctx = createFakeContext({ params: {} });
  expect(await ctx.readOptionalInput("previous")).toBeNull();
  await expect(ctx.readInput("previous")).rejects.toThrow(/no input previous/);
});

test("notes.collect reads the many-role in order", async () => {
  if (notesCollect.kind !== "PRODUCTION" || notesCollect.execution !== "LEAF") throw new Error("leaf expected");
  const params = notesCollect.params.parse({ title: "集", notes: ["a", "b"] });
  const ctx = createFakeContext({ params, inputs: { notes: [noteItem("a", "甲"), noteItem("b", "乙")] } });
  const out = await notesCollect.execute(ctx, params);
  expect(out.items[0]?.attributes).toEqual({ title: "集", count: 2 });
  expect(text(out.items[0]?.content.bytes as Uint8Array)).toBe("# 集\n## 1\n甲\n## 2\n乙");
});

test("notes.compose outlines in a step and writes one note", async () => {
  if (notesCompose.kind !== "PRODUCTION" || notesCompose.execution !== "ORCHESTRATED") throw new Error("orchestrated");
  const params = notesCompose.params.parse({ title: "提纲", lines: 2 });
  const ctx = createFakeOrchestrationContext({ params });
  const out = await notesCompose.run(ctx, params);
  expect(ctx.steps).toEqual(["outline"]);
  expect(out.items[0]?.attributes).toEqual({ title: "提纲", lines: 2, mood: "CALM" });
});

test("notes.make submits two required children and gathers their items", async () => {
  if (notesMake.kind !== "COMPOSITE") throw new Error("composite expected");
  const params = notesMake.params.parse({ title: "对", lines: 2 });
  const ctx = createFakeOrchestrationContext({
    params,
    children: (child) => ({
      state: "SUCCEEDED",
      job_id: `job-${child.callKey}`,
      result: { items: [{ item_id: `item-${child.callKey}`, rank: 1, recommended: true, matched: null }] },
    }),
  });
  expect(await notesMake.run(ctx, params)).toEqual({ item_ids: ["item-calm", "item-bright"] });
  expect(ctx.submitted).toEqual([
    { callKey: "calm", type: "notes.write", params: { title: "对·静", lines: 2 }, required: true },
    { callKey: "bright", type: "notes.write", params: { title: "对·明", lines: 2, mood: "BRIGHT" }, required: true },
  ]);
  // A required child that failed ends the attempt, as in the engine.
  const failing = createFakeOrchestrationContext({
    params,
    children: {
      calm: { state: "FAILED", job_id: "j", code: "X", retryable: true },
      bright: { state: "FAILED", job_id: "k", code: "X", retryable: true },
    },
  });
  await expect(notesMake.run(failing, params)).rejects.toMatchObject({ code: "JOB_CHILD_FAILED" });
});

test("notes.batch plans one entry per title; preferences rank by lines", () => {
  if (notesBatch.kind !== "BATCH") throw new Error("batch expected");
  expect(notesBatch.plan(notesBatch.params.parse({ titles: ["a", "b"], lines: 3 }))).toEqual([
    { title: "a", lines: 3, mood: "CALM" },
    { title: "b", lines: 3, mood: "CALM" },
  ]);
  const candidates = [
    { index: 0, attributes: { lines: 2 } },
    { index: 1, attributes: { lines: 5 } },
    { index: 2, attributes: { lines: 2 } },
  ];
  expect(longest.rank(candidates)).toEqual([1, 0, 2]);
  expect(shortest.rank(candidates)).toEqual([0, 2, 1]);
});

test("job parameters show words, not keys: every parameter has a Chinese title, the mood offers its titles", () => {
  for (const job of exampleGame.jobs) {
    const properties = jsonSchemaOf(job.params).properties as Record<string, { title?: string }>;
    for (const [name, schema] of Object.entries(properties))
      expect(schema.title, `${job.type} ${name}`).toMatch(/[一-鿿]/);
  }
  const mood = (jsonSchemaOf(notesWrite.params).properties as Record<string, unknown>).mood;
  expect(mood).toEqual({
    default: "CALM",
    title: "心情",
    type: "string",
    oneOf: [
      { type: "string", const: "CALM", title: "平静" },
      { type: "string", const: "BRIGHT", title: "明快" },
    ],
  });
  expect(notesWrite.params.safeParse({ title: "t", lines: 1, mood: "GLOOMY" }).success).toBe(false);
});
