import type { GameContext } from "@erp4/sdk";
import { encodeWav } from "@erp4/sdk/audio";
import { createFakeOrchestrationContext, runJob, type TestInputItem } from "@erp4/sdk/testing";
import { expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";
import { AudioConformParams, AudioGenerateParams, audioGenerate, conformWork } from "../../src/server/audio/index.ts";
import { layoutFor, SkinImageGenerateParams, skinImageGenerate } from "../../src/server/skin/index.ts";
import { gridSheet } from "./support/grid-sheet.ts";

const tone = Float32Array.from({ length: 44_100 }, (_, i) => 0.15 * Math.sin((2 * Math.PI * i * 440) / 44_100));
const reference = (samples = tone): TestInputItem => ({
  item_id: "original",
  product: "audio",
  attributes: { production_usage: "production", name: "原件", description: "测试声音", type: "SFX" },
  content: encodeWav({ sampleRate: 44_100, channels: [samples] }),
  media_type: "audio/wav",
});

test("audio processing goes through the compute executor without detaching the original", async () => {
  const input = reference();
  const before = input.content.slice();
  const computed: string[] = [];
  const run = await runJob(
    pixelBusGame,
    "pixel_bus.audio_conform",
    { derived_from: [input.item_id] },
    {
      inputs: { derived_from: [input] },
      observe: { computed: (c) => computed.push(c.jobType) },
    },
  );
  expect(computed).toEqual(["pixel_bus.audio_conform"]);
  expect(run.output?.items[0]?.content.bytes.length).toBeGreaterThan(44);
  expect(run.output?.items[0]?.report?.bytes.length).toBeGreaterThan(0);
  expect(input.content).toEqual(before);
});

test("audio silence remains a domain failure after worker-safe processing", async () => {
  const input = reference(new Float32Array(44_100));
  const params = AudioConformParams.parse({ derived_from: [input.item_id] });
  await expect(conformWork({ source: { ...input, sha256: "0".repeat(64) }, params })).rejects.toMatchObject({
    code: "AUDIO_SILENT",
  });
  await expect(
    runJob(pixelBusGame, "pixel_bus.audio_conform", params, {
      inputs: { derived_from: [input] },
    }),
  ).rejects.toMatchObject({ code: "AUDIO_SILENT" });
});

test("sheet splitting uses a single compute operation and preserves source bytes", async () => {
  const content = gridSheet(128, 64, 2, 1);
  const before = content.slice();
  const input: TestInputItem = {
    item_id: "sheet",
    product: "asset_sheet",
    media_type: "image/png",
    content,
    attributes: {
      production_usage: "production",
      label: "tests",
      columns: 2,
      rows: 1,
      alpha: true,
      cells: ["skin_image:bench.a", "skin_image:bench.b"],
    },
  };
  const computed: string[] = [];
  const result = await runJob(
    pixelBusGame,
    "pixel_bus.asset_sheet_slice",
    { sliced_from: input.item_id },
    {
      inputs: { sliced_from: [input] },
      observe: { computed: (c) => computed.push(c.jobType) },
    },
  );
  expect(computed).toEqual(["pixel_bus.asset_sheet_slice"]);
  expect(result.output?.items.map((i) => i.attributes.target_slot)).toEqual(["bench.a", "bench.b"]);
  expect(content).toEqual(before);
});

test("AI audio keeps the complete provider file without a conformance compute checkpoint", async () => {
  const input = reference();
  const computed: string[] = [];
  const result = await runJob(
    pixelBusGame,
    "pixel_bus.audio_generate",
    {
      name: "测试",
      description: "测试音效",
      prompt: "short soft click",
      type: "SFX",
    },
    {
      stubs: {
        "audio.generate": () => ({
          result: { evidence_id: "bought", model: "FAKE" },
          audio_evidence: [{ id: "bought", content: input.content, media_type: "audio/wav" }],
        }),
      },
      observe: { computed: (c) => computed.push(c.jobType) },
    },
  );
  expect(computed).toEqual([]);
  expect(Buffer.compare(result.output?.items[0]?.content.bytes ?? new Uint8Array(), input.content)).toBe(0);
  expect(result.output?.items[0]?.attributes.model).toBe("FAKE");
  expect(result.steps.some((s) => s.startsWith("compute:"))).toBe(false);
});

const movedCompute: GameContext<unknown>["compute"] = async (task, input) => {
  const cloned = structuredClone(input, { transfer: [...(task.transfer?.(input) ?? [])] });
  const mod = await import(task.file);
  return structuredClone(await mod[task.export](cloned));
};

test("deferred audio materialization can replay without buying again or reading detached evidence", async () => {
  const input = reference();
  const params = AudioGenerateParams.parse({
    name: "测试",
    description: "测试声音",
    prompt: "soft click",
    type: "SFX",
  });
  const ctx = createFakeOrchestrationContext({
    params,
    audio_evidence: [{ id: "e", content: input.content, media_type: input.media_type }],
    children: { audio: { state: "SUCCEEDED", job_id: "j", result: { evidence_id: "e", model: "FAKE" } } },
  });
  if (audioGenerate.kind !== "PRODUCTION" || audioGenerate.execution !== "ORCHESTRATED")
    throw Error("Expected orchestrated production");
  const materialize = await audioGenerate.run(ctx, params);
  if (typeof materialize !== "function") throw Error("Expected deferred output");
  const first = await materialize(movedCompute);
  expect(await materialize(movedCompute)).toEqual(first);
  expect(ctx.submitted).toHaveLength(1);
  expect(input.content.length).toBeGreaterThan(44);
});

test("deferred image materialization keeps the purchased original available on replay", async () => {
  const params = SkinImageGenerateParams.parse({
    target_slot: "bench.test",
    prompt: "toy",
    frame_width: 64,
    frame_height: 64,
  });
  const layout = layoutFor(params);
  const image = gridSheet(layout.canvas.width, layout.canvas.height, layout.columns, layout.rows);
  const ctx = createFakeOrchestrationContext({
    params,
    evidence: [{ id: "e", content: image, media_type: "image/png" }],
    children: { image: { state: "SUCCEEDED", job_id: "j", result: { evidence_id: "e", model: "FAKE" } } },
  });
  if (skinImageGenerate.kind !== "PRODUCTION" || skinImageGenerate.execution !== "ORCHESTRATED")
    throw Error("Expected orchestrated production");
  const materialize = await skinImageGenerate.run(ctx, params);
  if (typeof materialize !== "function") throw Error("Expected deferred output");
  const first = await materialize(movedCompute);
  expect(await materialize(movedCompute)).toEqual(first);
  expect(ctx.submitted).toHaveLength(1);
  expect(image.length).toBeGreaterThan(0);
});
