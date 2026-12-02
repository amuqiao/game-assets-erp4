// The example's image Jobs with the SDK's fake contexts (no platform, no provider): buy 2 pick 1 picks the brighter
// candidate and still produces when one child failed; no candidate is EXAMPLE_ART_NOT_DRAWN, or IMAGE_PURCHASE_HALTED
// when a child's spending is unknown or the breaker refused it; picking again reads the evidence only; the batch plan.
import type { ChildOutcome, Evidence } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { createFakeContext, createFakeOrchestrationContext } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { artDraw, artPick, artsDraw } from "../../module.ts";
import { brightest, brightnessOf } from "../../src/server/art.ts";

const solid = (rgb: readonly [number, number, number]) => {
  const data = new Uint8Array(4 * 4 * 3);
  for (let at = 0; at < data.length; at += 3) data.set(rgb, at);
  return encodePng({ width: 4, height: 4, data, channels: 3 });
};
const dark = solid([10, 20, 30]);
const light = solid([200, 200, 200]);
const evidence: Evidence[] = [
  { id: "e-dark", media_type: "image/png", content: dark },
  { id: "e-light", media_type: "image/png", content: light },
];
const bought = (id: string): ChildOutcome => ({ state: "SUCCEEDED", job_id: `job-${id}`, result: { evidence_id: id } });
const failed = (code: string): ChildOutcome => ({ state: "FAILED", job_id: "job-x", code, retryable: true });

function draw(children: Record<string, ChildOutcome>) {
  if (artDraw.kind !== "PRODUCTION" || artDraw.execution !== "ORCHESTRATED") throw new Error("orchestrated expected");
  const params = artDraw.params.parse({ title: "海", prompt: "大海" });
  const ctx = createFakeOrchestrationContext({ params, evidence, children });
  return { run: artDraw.run(ctx, params), ctx };
}

test("brightness is the mean R + G + B; the brightest wins, the earlier on a tie", () => {
  expect(brightnessOf(dark)).toBe(60);
  expect(brightnessOf(light)).toBe(600);
  expect(
    brightest([
      { id: "x", brightness: 5 },
      { id: "y", brightness: 9 },
      { id: "z", brightness: 9 },
    ]),
  ).toEqual({ id: "y", brightness: 9 });
});

describe("art.draw", () => {
  test("submits two optional image children with their own prompts and keeps the brighter image", async () => {
    const { run, ctx } = draw({ a: bought("e-dark"), b: bought("e-light") });
    const out = await run;
    expect(ctx.submitted).toEqual([
      {
        callKey: "a",
        type: "images.generate",
        params: { prompt: "大海（候选 a）", size: "1024x1024", quality: "low" },
        required: false,
      },
      {
        callKey: "b",
        type: "images.generate",
        params: { prompt: "大海（候选 b）", size: "1024x1024", quality: "low" },
        required: false,
      },
    ]);
    expect(ctx.steps).toEqual(["pick"]);
    expect(out.items).toHaveLength(1);
    expect(out.items[0]?.attributes).toEqual({ title: "海", brightness: 600 });
    expect(out.items[0]?.content).toEqual({ bytes: light, media_type: "image/png" });
  });

  test("one candidate failed: the other one becomes the picture", async () => {
    const out = await draw({ a: failed("IMAGE_PROVIDER_REJECTED"), b: bought("e-dark") }).run;
    expect(out.items[0]?.attributes).toEqual({ title: "海", brightness: 60 });
  });

  test("no candidate: EXAMPLE_ART_NOT_DRAWN with both codes", async () => {
    await expect(draw({ a: failed("IMAGE_PROVIDER_REJECTED"), b: failed("IMAGE_CORRUPT") }).run).rejects.toMatchObject({
      code: "EXAMPLE_ART_NOT_DRAWN",
      detail: "a IMAGE_PROVIDER_REJECTED；b IMAGE_CORRUPT",
    });
  });

  test("no candidate after unknown spending or the breaker: IMAGE_PURCHASE_HALTED", async () => {
    await expect(draw({ a: failed("COST_UNKNOWN"), b: failed("IMAGE_PURCHASE_HALTED") }).run).rejects.toMatchObject({
      code: "IMAGE_PURCHASE_HALTED",
      detail: "a COST_UNKNOWN；b IMAGE_PURCHASE_HALTED",
    });
  });
});

describe("art.pick", () => {
  test("makes the picture from the evidence alone", async () => {
    if (artPick.kind !== "PRODUCTION" || artPick.execution !== "LEAF") throw new Error("leaf expected");
    const params = artPick.params.parse({ title: "暗海", evidence: "e-dark" });
    const out = await artPick.execute(createFakeContext({ params, evidence }), params);
    expect(out.items[0]).toEqual({
      attributes: { title: "暗海", brightness: 60 },
      content: { bytes: dark, media_type: "image/png" },
    });
  });

  test("evidence that is gone ends it with EVIDENCE_EXPIRED", async () => {
    if (artPick.kind !== "PRODUCTION" || artPick.execution !== "LEAF") throw new Error("leaf expected");
    const params = artPick.params.parse({ title: "无", evidence: "e-gone" });
    await expect(artPick.execute(createFakeContext({ params, evidence }), params)).rejects.toMatchObject({
      code: "EVIDENCE_EXPIRED",
    });
  });
});

test("arts.draw plans one art.draw per title, each with its own prompt", () => {
  if (artsDraw.kind !== "BATCH") throw new Error("batch expected");
  expect(artsDraw.entry_type).toBe("art.draw");
  expect(artsDraw.plan(artsDraw.params.parse({ titles: ["春", "秋"], prompt: "山" }))).toEqual([
    { title: "春", prompt: "山·春" },
    { title: "秋", prompt: "山·秋" },
  ]);
});
