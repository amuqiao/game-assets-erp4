// 示例的生产、编排与批量代码，经 SDK 的 `runJob` 夹具跑（与引擎同形，ADR-0027 §7）：可选与多来源角色、
// 编排步骤、子 Job 替身、偏好与批量计划。
import { jsonSchemaOf } from "@erp4/sdk";
import { type ChildCall, runJob, runProduction, type StubOutcome, type TestInputItem } from "@erp4/sdk/testing";
import { expect, test } from "vitest";
import { exampleGame, longest, notesBatch, notesWrite, shortest } from "../../module.ts";

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const noteItem = (id: string, body: string): TestInputItem => ({
  item_id: id,
  product: "note",
  attributes: { title: id, lines: 1, mood: "CALM" },
  content: new TextEncoder().encode(body),
  media_type: "text/plain",
});

test("example.notes_write writes count notes with growing lines; without previous it starts afresh", async () => {
  const run = await runProduction(exampleGame, "example.notes_write", { title: "早", lines: 2, count: 2 });
  expect(run.output.items.map((i) => i.attributes)).toEqual([
    { title: "早", lines: 2, mood: "CALM" },
    { title: "早", lines: 3, mood: "CALM" },
  ]);
  expect(text(run.output.items[0]?.content.bytes as Uint8Array)).toBe("早 第 1 行\n早 第 2 行");
});

test("example.notes_write continues the previous note when the optional role is bound", async () => {
  const run = await runProduction(
    exampleGame,
    "example.notes_write",
    { title: "晚", lines: 1, previous: "p1" },
    { inputs: { previous: [noteItem("p1", "旧的")] } },
  );
  expect(text(run.output.items[0]?.content.bytes as Uint8Array)).toBe("旧的\n——接上——\n晚 第 1 行");
});

test("example.notes_collect reads the many-role in order", async () => {
  const run = await runProduction(
    exampleGame,
    "example.notes_collect",
    { title: "集", notes: ["a", "b"] },
    { inputs: { notes: [noteItem("a", "甲"), noteItem("b", "乙")] } },
  );
  expect(run.output.items[0]?.attributes).toEqual({ title: "集", count: 2 });
  expect(text(run.output.items[0]?.content.bytes as Uint8Array)).toBe("# 集\n## 1\n甲\n## 2\n乙");
});

test("example.notes_compose outlines in a step and writes one note", async () => {
  const run = await runProduction(exampleGame, "example.notes_compose", { title: "提纲", lines: 2 });
  expect(run.steps).toEqual(["outline"]);
  expect(run.output.items[0]?.attributes).toEqual({ title: "提纲", lines: 2, mood: "CALM" });
});

/** example.notes_write 子 Job 的替身：成功则给一张件，失败给错误码。 */
const writeStub =
  (failing: ReadonlySet<string> = new Set()) =>
  (call: ChildCall): StubOutcome =>
    failing.has(call.callKey)
      ? { failed: "X", retryable: true }
      : { result: { items: [{ item_id: `item-${call.callKey}`, rank: 1, recommended: true, matched: null }] } };

test("example.notes_make submits two required children and gathers their items", async () => {
  const run = await runJob(
    exampleGame,
    "example.notes_make",
    { title: "对", lines: 2 },
    { stubs: { "example.notes_write": writeStub() } },
  );
  expect(run.result).toEqual({ item_ids: ["item-calm", "item-bright"] });
  // 子参数里平台补的默认值（张数、偏好）不锁，只看游戏传的字段。
  expect(run.submitted).toMatchObject([
    { callKey: "calm", type: "example.notes_write", params: { title: "对·静", lines: 2 }, required: true },
    {
      callKey: "bright",
      type: "example.notes_write",
      params: { title: "对·明", lines: 2, mood: "BRIGHT" },
      required: true,
    },
  ]);
});

test("example.notes_make: a required child that failed ends the attempt, as in the engine", async () => {
  await expect(
    runJob(
      exampleGame,
      "example.notes_make",
      { title: "对", lines: 2 },
      { stubs: { "example.notes_write": writeStub(new Set(["calm", "bright"])) } },
    ),
  ).rejects.toMatchObject({ code: "JOB_CHILD_FAILED" });
});

test("example.notes_batch plans one entry per title; preferences rank by lines", () => {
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
