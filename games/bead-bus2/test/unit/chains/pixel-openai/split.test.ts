// 分开出图（B2-0017 §4）：同一个种子、每样一张候选地提交角色层与背景（非必需，同卡配对），两样都落件后提交合成（参数
// 带两件 id），结果列出三件 id；角色或背景没出来、合成失败都以 BEAD_BUS2_NO_CANDIDATE 失败并写明已落的件。子任务用
// 替身（各自的测试另有）。
import { type ChildCall, runJob, type StubOutcome } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { beadBus2Game } from "../../../../module.ts";

const SPRITE = "bead_bus2.sprite_openai";
const BACKDROP = "bead_bus2.backdrop_openai";
const COMPOSE = "bead_bus2.art_compose";
const produced = (id: string): StubOutcome => ({
  result: { items: [{ item_id: id, rank: 1, recommended: true, matched: null }] },
});
const stubs = (fail: Partial<Record<string, string>> = {}) =>
  Object.fromEntries(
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
  );
const run = (params: Record<string, unknown> = {}, fail: Partial<Record<string, string>> = {}) =>
  runJob(beadBus2Game, "bead_bus2.art_split_openai", { seed: 11, ...params }, { stubs: stubs(fail) });

describe("art_split_openai", () => {
  test("a sprite layer and a backdrop on one seed and one candidate each, then the compose with both ids", async () => {
    const { submitted, result } = await run({ subject_en: "a happy cat", framing: "head" });
    expect(submitted.map((c) => [c.callKey, c.type, c.required])).toEqual([
      ["sprite", SPRITE, false],
      ["backdrop", BACKDROP, false],
      ["compose", COMPOSE, false],
    ]);
    const [sprite, backdrop, compose] = submitted.map((c) => c.params);
    expect(sprite).toMatchObject({ seed: 11, candidates: 1, count: 1, subject_en: "a happy cat", framing: "head" });
    expect(backdrop).toMatchObject({ seed: 11, candidates: 1, count: 1 });
    expect(compose).toMatchObject({ sprite: "sp-1", backdrop: "bd-1" });
    expect(result).toEqual({ artwork: "aw-1", sprite: "sp-1", backdrop: "bd-1" });
  });

  test("replay: bought images are handed to their layer, which then buys nothing", async () => {
    const { submitted } = await run({ sprite_evidence: "ev-s", backdrop_evidence: "ev-b" });
    expect(submitted[0]?.params).toMatchObject({ evidence: ["ev-s"], candidates: 1 });
    expect(submitted[1]?.params).toMatchObject({ evidence: ["ev-b"], candidates: 1 });
    // 不给的那层照常买图：不带 evidence。
    const half = await run({ sprite_evidence: "ev-s" });
    expect(half.submitted[1]?.params).not.toHaveProperty("evidence");
  });

  test("a missing layer fails before composing and names the item that did land", async () => {
    const failed = run({}, { [BACKDROP]: "BEAD_BUS2_ASSET_NOT_ADMITTED" });
    await expect(failed).rejects.toMatchObject({
      code: "BEAD_BUS2_NO_CANDIDATE",
      detail: expect.stringMatching(/背景失败（BEAD_BUS2_ASSET_NOT_ADMITTED）[\s\S]*角色 sp-1/),
    });
  });

  test("a failed compose fails the job and names both layers", async () => {
    await expect(run({}, { [COMPOSE]: "BEAD_BUS2_ARTWORK_NOT_ADMITTED" })).rejects.toMatchObject({
      code: "BEAD_BUS2_NO_CANDIDATE",
      detail: expect.stringContaining("角色 sp-1、背景 bd-1"),
    });
  });
});
