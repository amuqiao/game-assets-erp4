// 分开出图（B2-0017 §4）：先抽卡、写一次故事，再同一个种子、各一张地提交角色层与背景（非必需，带完整的卡与同一
// 份故事），两样都落件后提交合成（参数带两件 id），结果列出三件 id；写故事失败或不合格以 WRITE_* 失败；角色或背景没出来、合成失败都以 BEAD_BUS2_NO_CANDIDATE 失败并写明已落的件。子任务用
// 替身（各自的测试另有）。
import { type ChildCall, runJob, type StubOutcome } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { beadBus2Game } from "../../../../module.ts";
import { CARDS } from "../../../../src/server/card/index.ts";
import { PIXEL_STORY, textsResult } from "../../support/plans.ts";

const SPRITE = "bead_bus2.sprite_openai";
const BACKDROP = "bead_bus2.backdrop_openai";
const COMPOSE = "bead_bus2.art_compose";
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
  runJob(beadBus2Game, "bead_bus2.art_split_openai", { seed: 11, ...params }, { stubs: stubs(fail, story) });

describe("art_split_openai", () => {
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
  });

  test("a failed story is BEAD_BUS2_WRITE_FAILED and an unusable one BEAD_BUS2_WRITE_INVALID, before any layer", async () => {
    await expect(run({}, { "texts.generate": "TEXT_PROVIDER_UNAVAILABLE" })).rejects.toMatchObject({
      code: "BEAD_BUS2_WRITE_FAILED",
    });
    await expect(run({}, {}, { ...PIXEL_STORY, subject: "" })).rejects.toMatchObject({
      code: "BEAD_BUS2_WRITE_INVALID",
      detail: expect.stringContaining("subject"),
    });
  });

  test("a missing layer fails before composing with the layer's code and names the item that did land", async () => {
    const failed = run({}, { [BACKDROP]: "BEAD_BUS2_ASSET_NOT_ADMITTED" });
    await expect(failed).rejects.toMatchObject({
      code: "BEAD_BUS2_ASSET_NOT_ADMITTED",
      detail: expect.stringMatching(/背景失败（BEAD_BUS2_ASSET_NOT_ADMITTED）[\s\S]*角色 sp-1/),
    });
    // 买图失败（可重试）仍记「没买到图」。
    await expect(run({}, { [BACKDROP]: "BEAD_BUS2_NO_CANDIDATE" })).rejects.toMatchObject({
      code: "BEAD_BUS2_NO_CANDIDATE",
    });
  });

  test("a failed compose fails the job with the compose code (not retryable) and names both layers", async () => {
    await expect(run({}, { [COMPOSE]: "BEAD_BUS2_ARTWORK_NOT_ADMITTED" })).rejects.toMatchObject({
      code: "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
      detail: expect.stringContaining("角色 sp-1、背景 bd-1"),
    });
  });
});
