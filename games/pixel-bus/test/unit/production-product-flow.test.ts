import { productionFlow } from "@erp4/sdk";
import { expect, test } from "vitest";
import { pixelBusGame } from "../../module.ts";

test("every registered production method has a valid executable-evidence plan", () => {
  for (const method of pixelBusGame.production_methods ?? []) {
    const job = pixelBusGame.jobs.find((j) => j.type === method.type);
    if (!job) throw Error(`unresolved method ${method.type}`);
    const flow = productionFlow(job);
    expect(flow.length).toBeGreaterThan(0);
    const children = job.kind === "BATCH" ? [job.entry_type] : job.execution === "ORCHESTRATED" ? job.child_types : [];
    expect(flow.flatMap((node) => node.child_types ?? []).sort(), job.type).toEqual([...children].sort());
    expect(
      flow
        .filter((node) => node.kind === "STEP")
        .map((node) => node.key)
        .sort(),
      job.type,
    ).toEqual((job.steps ?? []).map((step) => step.key).sort());
  }
});

test("level candidate waves are one aggregate before choosing and optional nearest-candidate handling", () => {
  const flow = pixelBusGame.jobs.find((j) => j.type === "pixel_bus.level_make")?.flow;
  const candidates = flow?.find((n) => n.key === "candidates");
  expect(candidates?.child_types).toEqual(["pixel_bus.level_build", "pixel_bus.level_measure"]);
  expect(flow?.find((n) => n.key === "pick")?.after).toEqual(["candidates"]);
  expect(flow?.find((n) => n.key === "fallback")?.note).toContain("仅在");
});

test("batch audio preserves sequential paid purchase and independent local processing", () => {
  const paid = pixelBusGame.jobs.find((j) => j.type === "pixel_bus.audio_generate_batch");
  expect(paid?.flow?.[0]?.note).toContain("逐件等待");
  expect(paid?.flow?.[0]?.paid).toBe(true);
  const local = pixelBusGame.jobs.find((j) => j.type === "pixel_bus.audio_conform_batch");
  expect(local?.flow?.[0]?.paid).not.toBe(true);
  expect(local?.flow?.[0]?.note).toContain("可并行");
});

test("model appearance and sheet compositions keep their real dependencies", () => {
  const fleet = pixelBusGame.jobs.find((j) => j.type === "pixel_bus.fleet_make");
  expect(fleet?.flow?.find((n) => n.key === "compose")?.after).toEqual(["bake"]);
  const sheet = pixelBusGame.jobs.find((j) => j.type === "pixel_bus.sheet_compose");
  expect(sheet?.flow?.find((n) => n.key === "skin")?.after).toEqual(["generate"]);
  expect(sheet?.flow?.find((n) => n.key === "ui")?.after).toEqual(["generate"]);
  const converted = pixelBusGame.jobs.find((j) => j.type === "pixel_bus.model_ui");
  expect(converted?.flow?.[0]?.kind).toBe("JOB");
  expect(converted?.flow?.[0]?.note).toContain("不重新启动");
});
