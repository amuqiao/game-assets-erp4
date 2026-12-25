import { createHash } from "node:crypto";
import { reportEvidenceIds, reportProblems } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { createFakeOrchestrationContext } from "@erp4/sdk/testing";
import { expect, test } from "vitest";
import { readArtworkPng } from "../../../src/server/art/artwork-file.ts";
import { labReference, referencePrompt } from "../../../src/server/art/chains/lab/reference.ts";
import { pixelArtGrid, renderFakeAi } from "./pixel-openai/render.ts";

const { job } = labReference;
function production() {
  if (job.kind !== "PRODUCTION" || job.execution !== "ORCHESTRATED") throw Error("expected orchestrated production");
  return job;
}
const reference = {
  item_id: "owned-reference",
  product: "reference_image",
  attributes: { name: "自有原画" },
  media_type: "image/png",
  content: encodePng({ width: 2, height: 2, data: new Uint8Array(16).fill(255) }),
};
const original = encodePng(
  renderFakeAi(pixelArtGrid(38, 52, 21n), {
    scale: 4,
    jitter: 0.15,
    blur: 1,
    shift: 6,
    noise: 4,
    seed: 5n,
  }).image,
);
const input = () =>
  job.params.parse({ name: "三明治 · B3", reference: reference.item_id, brief: "保留三角形轮廓、两只眼睛与夹层。" });
const successful = {
  state: "SUCCEEDED" as const,
  job_id: "fake-image-job",
  result: { evidence_id: "new-image", model: "fake-reference-model" },
};
const evidence = [{ id: "new-image", media_type: "image/png", content: original }];

test("reference guidance passes the bound original digest to one paid child and produces the shared artwork report", async () => {
  const p = input();
  const ctx = createFakeOrchestrationContext({
    params: p,
    inputs: { reference: [reference] },
    evidence,
    children: { image: successful },
  });
  const output = await production().run(ctx, p);
  expect(ctx.submitted).toHaveLength(1);
  expect(ctx.submitted[0]).toMatchObject({
    type: "images.generate",
    required: false,
    params: {
      prompt: referencePrompt(p.brief),
      size: "1024x1536",
      quality: p.quality,
      background: "opaque",
      references: [{ sha256: createHash("sha256").update(reference.content).digest("hex") }],
    },
  });
  expect(ctx.steps).toEqual(["reference", "restore"]);
  if (!("items" in output)) throw Error("expected output");
  const item = output.items[0];
  if (!item?.report) throw Error("missing artwork report");
  expect(item.attributes).toMatchObject({
    title: p.name,
    chain: "art_lab_reference",
    size: "s38x52",
    transparent: false,
  });
  expect(item.attributes).not.toHaveProperty("card");
  const image = readArtworkPng(item.content.bytes);
  if ("problems" in image) throw Error(image.problems.join(";"));
  expect([image.grid.width, image.grid.height]).toEqual([38, 52]);
  expect(reportProblems(item.report.bytes)).toEqual([]);
  const report = JSON.parse(new TextDecoder().decode(item.report.bytes));
  expect(reportEvidenceIds(report)).toEqual(["new-image"]);
  expect(JSON.stringify(report)).toContain(reference.item_id);
  expect(JSON.stringify(report)).toContain(createHash("sha256").update(reference.content).digest("hex"));
  expect(JSON.stringify(report)).toContain("fake-reference-model");
});

test("reference input is required and cannot silently switch to evidence replay or another size", () => {
  for (const changes of [
    { reference: undefined },
    { reference: "" },
    { brief: " " },
    { size: "s17x18" },
    { evidence: "old-image" },
    { creative_card: "card" },
    { brief: '"'.repeat(1800) },
  ])
    expect(job.params.safeParse({ ...input(), ...changes }).success).toBe(false);
  expect(referencePrompt(input().brief).length).toBeLessThanOrEqual(4000);
});

test("unusable reference fails before submitting any billable image job", async () => {
  for (const wrong of [
    { ...reference, content: new Uint8Array([1, 2]) },
    { ...reference, product: "artwork" },
    { ...reference, media_type: "image/jpeg" },
  ]) {
    const p = input();
    const ctx = createFakeOrchestrationContext({ params: p, inputs: { reference: [wrong] } });
    await expect(production().run(ctx, p)).rejects.toMatchObject({ code: "PIXEL_BUS_REFERENCE_UNUSABLE" });
    expect(ctx.submitted).toEqual([]);
  }
});

test("image spending uncertainty halts purchase and a provider rejection stays visible", async () => {
  for (const [code, expected] of [
    ["COST_UNKNOWN", "IMAGE_PURCHASE_HALTED"],
    ["IMAGE_PURCHASE_HALTED", "IMAGE_PURCHASE_HALTED"],
    ["IMAGE_PROVIDER_REJECTED", "PIXEL_BUS_NO_CANDIDATE"],
  ]) {
    const p = input();
    const ctx = createFakeOrchestrationContext({
      params: p,
      inputs: { reference: [reference] },
      children: { image: { state: "FAILED", job_id: "bad-image", code: code as string, retryable: false } },
    });
    await expect(production().run(ctx, p)).rejects.toMatchObject({ code: expected });
    expect(ctx.submitted).toHaveLength(1);
  }
});

test("expired or malformed generated evidence never falls back to the reference original", async () => {
  const p = input();
  for (const [receipts, code] of [
    [[], "EVIDENCE_EXPIRED"],
    [[{ id: "new-image", media_type: "image/png", content: new Uint8Array([1]) }], "PIXEL_BUS_ARTWORK_NOT_ADMITTED"],
  ] as const) {
    const ctx = createFakeOrchestrationContext({
      params: p,
      inputs: { reference: [reference] },
      children: { image: successful },
      evidence: receipts,
    });
    await expect(production().run(ctx, p)).rejects.toMatchObject({ code });
    expect(ctx.submitted).toHaveLength(1);
  }
});
