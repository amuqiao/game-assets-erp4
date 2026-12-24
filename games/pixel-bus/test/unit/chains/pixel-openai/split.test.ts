// 分开出图（B2-0017 §4）：先抽卡、写一次设计，再同一个种子、各一张地提交角色层与背景（非必需，只传同一
// 份设计），两样都落件后提交合成（参数带两件 id），结果列出三件 id；美术设计失败或不合格以 WRITE_* 失败；角色或背景没出来、合成失败都以 PIXEL_BUS_NO_CANDIDATE 失败并写明已落的件。子任务用
// 替身（各自的测试另有）。
import { type ChildCall, runJob, type StubOutcome } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { pixelBusGame } from "../../../../module.ts";
import { SIZE_KEYS } from "../../../../src/shared/sizes.ts";
import { BACKDROP_DESIGN, PIXEL_CONCEPT, PIXEL_DESIGN, textsResult } from "../../support/plans.ts";

const SPRITE = "pixel_bus.sprite_openai";
const BACKDROP = "pixel_bus.backdrop_openai";
const COMPOSE = "pixel_bus.art_compose";
const produced = (id: string): StubOutcome => ({
  result: { items: [{ item_id: id, rank: 1, recommended: true, matched: null }] },
});
const stubs = (fail: Partial<Record<string, string>> = {}, design: unknown = PIXEL_DESIGN) => ({
  "texts.generate": (call: ChildCall): StubOutcome =>
    fail["texts.generate"] === undefined
      ? { result: textsResult(call.callKey === "concept" ? PIXEL_CONCEPT : design) }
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
const run = (params: Record<string, unknown> = {}, fail: Partial<Record<string, string>> = {}, design?: unknown) =>
  runJob(
    pixelBusGame,
    "pixel_bus.art_split_openai",
    {
      seed: 11,
      ...(params.design ||
      params.creative_card ||
      (params.sprite_evidence && (params.backdrop_evidence || params.backdrop_theme))
        ? {}
        : { brief: { subject: "fox" } }),
      ...params,
    },
    { stubs: stubs(fail, design) },
  );

describe("art_split_openai", () => {
  test("each diagram forks to the selected background and sprite, then joins at compose", async () => {
    const examples = pixelBusGame.jobs.find((j) => j.type === "pixel_bus.art_split_openai")?.examples ?? [];
    expect(examples.length).toBeGreaterThanOrEqual(2);
    for (const example of examples) {
      const { submitted } = await run({ ...example.params });
      const byKey = Object.fromEntries(submitted.map((c) => [c.callKey, `child:${c.type}`]));
      const edges = example.diagram?.edges;
      expect(edges).toHaveLength(5);
      expect(edges).toContainEqual({ source: "step:draw", target: byKey.design });
      for (const layer of [byKey.sprite, byKey.backdrop]) {
        expect(edges).toContainEqual({ source: byKey.design, target: layer });
        expect(edges).toContainEqual({ source: layer, target: byKey.compose });
      }
    }
  });
  test("one design, then both layers sharing the design without resampling, then the compose with both ids", async () => {
    const { submitted, result } = await run({ brief: { subject: "fox" } });
    expect(submitted.map((c) => [c.callKey, c.type, c.required])).toEqual([
      ["concept", "texts.generate", false],
      ["design", "texts.generate", false],
      ["sprite", SPRITE, false],
      ["backdrop", BACKDROP, false],
      ["compose", COMPOSE, false],
    ]);
    const [, , sprite, backdrop, compose] = submitted.map((c) => c.params as Record<string, unknown>);
    expect(sprite).toMatchObject({ seed: 11, design: PIXEL_DESIGN });
    expect(sprite).not.toHaveProperty("brief");
    expect(backdrop).not.toHaveProperty("brief");
    expect(backdrop).toMatchObject({ seed: 11, design: PIXEL_DESIGN });
    expect(compose).toMatchObject({ sprite: "sp-1", backdrop: "bd-1" });
    expect(result).toMatchObject({
      creative: {
        card: { concept: PIXEL_CONCEPT, ingredients: { subject: "fox" } },
        design: PIXEL_DESIGN,
        messages: submitted[1]?.params.messages,
      },
      artwork: "aw-1",
      sprite: "sp-1",
      backdrop: "bd-1",
    });
  });

  test("replay: bought images are handed to their layer; with both bought no design is written", async () => {
    const { submitted } = await run({ sprite_evidence: "ev-s", backdrop_evidence: "ev-b" });
    expect(submitted.map((c) => c.callKey)).toEqual(["sprite", "backdrop", "compose"]);
    expect(submitted[0]?.params).toMatchObject({ evidence: "ev-s" });
    expect(submitted[1]?.params).toMatchObject({ evidence: "ev-b" });
    // 只重放一层：另一层要买图，先生成美术设计；不给的那层不带 evidence。
    const half = await run({ sprite_evidence: "ev-s" }, {}, BACKDROP_DESIGN);
    expect(half.submitted.slice(0, 2).map((call) => call.callKey)).toEqual(["concept", "design"]);
    expect(half.submitted.find((call) => call.callKey === "sprite")?.params).not.toHaveProperty("design");
    expect(half.submitted.find((call) => call.callKey === "backdrop")?.params).not.toHaveProperty("evidence");
  });

  test("a given design is not written again and goes to both layers as it is", async () => {
    const design = { ...PIXEL_DESIGN, title: "手写" };
    const { submitted } = await run({ design });
    expect(submitted.map((c) => c.callKey)).toEqual(["sprite", "backdrop", "compose"]);
    expect(submitted[0]?.params).toMatchObject({ design });
    expect(submitted[1]?.params).toMatchObject({ design });
    for (const layer of submitted.slice(0, 2)) expect(layer.params).not.toHaveProperty("brief");
  });

  test("a failed design is PIXEL_BUS_WRITE_FAILED and an unusable one PIXEL_BUS_WRITE_INVALID, before any layer", async () => {
    await expect(run({}, { "texts.generate": "TEXT_PROVIDER_UNAVAILABLE" })).rejects.toMatchObject({
      code: "PIXEL_BUS_WRITE_FAILED",
    });
    await expect(run({}, {}, { ...PIXEL_DESIGN, subject: "" })).rejects.toMatchObject({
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

test.each(SIZE_KEYS)("both split paths preserve the selected size %s through composition", async (size) => {
  for (const options of [{}, { backdrop_theme: "garden" }]) {
    const { submitted } = await run({ size, ...options });
    const layers = submitted.filter((c) => c.type !== "texts.generate");
    expect(layers.map((c) => c.callKey)).toEqual(["sprite", "backdrop", "compose"]);
    for (const child of layers) expect(child.params).toMatchObject({ size });
  }
});
