// 分开出图（B2-0017 §4）：先抽卡、写一次故事，再同一个种子、各一张地提交角色层与背景（非必需，带完整的卡与同一
// 份故事），两样都落件后提交合成（参数带两件 id），结果列出三件 id；写故事失败或不合格以 WRITE_* 失败；角色或背景没出来、合成失败都以 PIXEL_BUS_NO_CANDIDATE 失败并写明已落的件。子任务用
// 替身（各自的测试另有）。
import { type ChildCall, runJob, type StubOutcome } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { pixelBusGame } from "../../../../module.ts";
import { CARDS } from "../../../../src/server/card/index.ts";
import { PIXEL_STORY, textsResult } from "../../support/plans.ts";

const SPRITE = "pixel_bus.sprite_openai";
const BACKDROP = "pixel_bus.backdrop_openai";
const COMPOSE = "pixel_bus.art_compose";
const produced = (id: string): StubOutcome => ({
  result: { items: [{ item_id: id, rank: 1, recommended: true, matched: null }] },
});
const stubs = (fail: Partial<Record<string, string>> = {}, story: unknown = PIXEL_STORY) => ({
  "texts.generate": (_call: ChildCall): StubOutcome =>
    fail["texts.generate"] === undefined
      ? { result: textsResult(story) }
      : { failed: fail["texts.generate"] as string, retryable: true },
  ...Object.fromEntries(
    [
      [SPRITE, "sp-1"],
      [BACKDROP, "bd-1"],
      ["pixel_bus.backdrop_procedural", "local-bg"],
      [COMPOSE, "aw-1"],
    ].map(([type, id]) => [
      type,
      (_call: ChildCall): StubOutcome => {
        const code = fail[type as string];
        return code === undefined ? produced(id as string) : { failed: code, retryable: false };
      },
    ]),
  ),
});
const run = (params: Record<string, unknown> = {}, fail: Partial<Record<string, string>> = {}, story?: unknown) =>
  runJob(pixelBusGame, "pixel_bus.art_split_openai", { seed: 11, ...params }, { stubs: stubs(fail, story) });

describe("art_split_openai", () => {
  test("each diagram forks to the selected background and sprite, then joins at compose", async () => {
    const examples = pixelBusGame.jobs.find((j) => j.type === "pixel_bus.art_split_openai")?.examples ?? [];
    expect(examples.length).toBeGreaterThanOrEqual(2);
    for (const example of examples) {
      const { submitted } = await run({ ...example.params });
      const byKey = Object.fromEntries(submitted.map((c) => [c.callKey, `child:${c.type}`]));
      const edges = example.diagram?.edges;
      expect(edges).toHaveLength(5);
      expect(edges).toContainEqual({ source: "step:draw", target: byKey.story });
      for (const layer of [byKey.sprite, byKey.backdrop]) {
        expect(edges).toContainEqual({ source: byKey.story, target: layer });
        expect(edges).toContainEqual({ source: layer, target: byKey.compose });
      }
    }
  });
  test("one story, then both layers with the full card and that story, then the compose with both ids", async () => {
    const { submitted, result } = await run({ card: { subject: "cat" } });
    expect(submitted.map((c) => [c.callKey, c.type, c.required])).toEqual([
      ["story", "texts.generate", false],
      ["sprite", SPRITE, false],
      ["backdrop", BACKDROP, false],
      ["compose", COMPOSE, false],
    ]);
    const [, sprite, backdrop, compose] = submitted.map((c) => c.params as Record<string, unknown>);
    expect(sprite).toMatchObject({ seed: 11, story: PIXEL_STORY });
    for (const gone of ["candidates", "count", "stories"]) expect(sprite).not.toHaveProperty(gone);
    expect(Object.keys(sprite?.card as object).sort()).toEqual(CARDS.slots.map((s) => s.key).sort());
    expect((sprite?.card as Record<string, unknown> | undefined)?.subject).toBe("cat");
    expect(backdrop).toMatchObject({ seed: 11, story: PIXEL_STORY, card: sprite?.card });
    for (const gone of ["candidates", "count", "stories"]) expect(backdrop).not.toHaveProperty(gone);
    expect(compose).toMatchObject({ sprite: "sp-1", backdrop: "bd-1" });
    expect(result).toEqual({ artwork: "aw-1", sprite: "sp-1", backdrop: "bd-1" });
  });

  test("replay: bought images are handed to their layer; with both bought no story is written", async () => {
    const { submitted } = await run({ sprite_evidence: "ev-s", backdrop_evidence: "ev-b" });
    expect(submitted.map((c) => c.callKey)).toEqual(["sprite", "backdrop", "compose"]);
    expect(submitted[0]?.params).toMatchObject({ evidence: "ev-s" });
    expect(submitted[1]?.params).toMatchObject({ evidence: "ev-b" });
    // 只重放一层：另一层要买图，先写故事；不给的那层不带 evidence。
    const half = await run({ sprite_evidence: "ev-s" });
    expect(half.submitted[0]?.callKey).toBe("story");
    expect(half.submitted[2]?.params).not.toHaveProperty("evidence");
  });

  test("a given story is not written again and goes to both layers as it is", async () => {
    const story = { ...PIXEL_STORY, title: "手写" };
    const { submitted } = await run({ story });
    expect(submitted.map((c) => c.callKey)).toEqual(["sprite", "backdrop", "compose"]);
    expect(submitted[0]?.params).toMatchObject({ story });
    expect(submitted[1]?.params).toMatchObject({ story });
    for (const layer of submitted.slice(0, 2)) expect(layer.params).not.toHaveProperty("card");
  });

  test("a failed story is PIXEL_BUS_WRITE_FAILED and an unusable one PIXEL_BUS_WRITE_INVALID, before any layer", async () => {
    await expect(run({}, { "texts.generate": "TEXT_PROVIDER_UNAVAILABLE" })).rejects.toMatchObject({
      code: "PIXEL_BUS_WRITE_FAILED",
    });
    await expect(run({}, {}, { ...PIXEL_STORY, subject: "" })).rejects.toMatchObject({
      code: "PIXEL_BUS_WRITE_INVALID",
      detail: expect.stringContaining("subject"),
    });
  });

  test("a missing layer fails before composing with the layer's code and names the item that did land", async () => {
    const failed = run({}, { [BACKDROP]: "PIXEL_BUS_ASSET_NOT_ADMITTED" });
    await expect(failed).rejects.toMatchObject({
      code: "PIXEL_BUS_ASSET_NOT_ADMITTED",
      detail: expect.stringMatching(/背景失败（PIXEL_BUS_ASSET_NOT_ADMITTED）[\s\S]*角色 sp-1/),
    });
    // 买图失败（可重试）仍记「没买到图」。
    await expect(run({}, { [BACKDROP]: "PIXEL_BUS_NO_CANDIDATE" })).rejects.toMatchObject({
      code: "PIXEL_BUS_NO_CANDIDATE",
    });
  });

  test("a failed compose fails the job with the compose code (not retryable) and names both layers", async () => {
    await expect(run({}, { [COMPOSE]: "PIXEL_BUS_ARTWORK_NOT_ADMITTED" })).rejects.toMatchObject({
      code: "PIXEL_BUS_ARTWORK_NOT_ADMITTED",
      detail: expect.stringContaining("角色 sp-1、背景 bd-1"),
    });
  });
});

test("a procedural background with a replayed sprite needs no text or background purchase", async () => {
  const { submitted, result } = await run({ sprite_evidence: "ev-1", backdrop_theme: "garden" });
  expect(submitted.map((c) => c.type)).toEqual([SPRITE, "pixel_bus.backdrop_procedural", COMPOSE]);
  expect(submitted[1]?.params).toMatchObject({ theme: "garden", seed: 11 });
  expect(result).toMatchObject({ backdrop: "local-bg" });
});

test("two conflicting sources for a backdrop are rejected before purchase", async () => {
  await expect(run({ backdrop_evidence: "ev-1", backdrop_theme: "garden" })).rejects.toThrow(/背景/);
});
