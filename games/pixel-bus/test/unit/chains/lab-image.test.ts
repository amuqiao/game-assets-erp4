import { reportEvidenceIds, reportProblems } from "@erp4/sdk";
import { encodePng } from "@erp4/sdk/png";
import { expect, test } from "vitest";
import { pixelBusGame } from "../../../module.ts";
import { evidence, failed, runOrchestrated, settleOrchestrated, succeeded } from "../support/jobs.ts";
import { pixelArtGrid, renderFakeAi } from "./pixel-openai/render.ts";

const scene = encodePng(
  renderFakeAi(pixelArtGrid(38, 52, 21n), { scale: 4, jitter: 0.15, blur: 1, shift: 6, noise: 4, seed: 5n }).image,
);
for (const key of ["art_lab_bead", "art_lab_sketch"]) {
  const type = `pixel_bus.${key}`;
  function registered() {
    const job = pixelBusGame.jobs.find((j) => j.type === type);
    if (!job) throw Error(`Missing Job ${type}`);
    return job;
  }
  test(`${type} isolates the experiment, buys one image without a writer, and replays without purchase`, async () => {
    const job = registered();
    expect(pixelBusGame.production_methods?.find((m) => m.type === type)?.purpose).toBe("CALIBRATION");
    const params = job.examples?.[0]?.params;
    const receipt = [evidence("ev-1", scene)];
    const bought = await runOrchestrated(job, params, { children: { image: succeeded("1") }, evidence: receipt });
    expect(bought.submitted.map((c) => c.type)).toEqual(["images.generate"]);
    expect(bought.submitted[0]?.params).toMatchObject({ background: "opaque", size: "1024x1536" });
    const replay = await runOrchestrated(job, { name: "重看原图", evidence: "ev-1" }, { evidence: receipt });
    expect(replay.submitted).toEqual([]);
    for (const output of [bought.output, replay.output]) {
      expect(output.items).toHaveLength(1);
      const item = output.items[0];
      if (!item?.report) throw Error("Missing experiment report");
      expect(item.attributes).toMatchObject({ size: "s38x52", chain: key, transparent: false });
      expect(item.reference_only).not.toBe(true);
      expect(item.attributes).not.toHaveProperty("card");
      expect(reportProblems(item.report.bytes)).toEqual([]);
      expect(reportEvidenceIds(JSON.parse(new TextDecoder().decode(item.report.bytes)))).toEqual(["ev-1"]);
    }
    expect(bought.output.items[0]?.content.bytes).toEqual(replay.output.items[0]?.content.bytes);
  });
  test(`${type} prevents accidental purchase, mixed sources and other sizes`, async () => {
    const job = registered(),
      params = job.examples?.[0]?.params;
    for (const bad of [
      { name: "空白" },
      { ...params, size: "s38x42" },
      { ...params, evidence: "ev-1" },
      { ...params, creative_card: crypto.randomUUID() },
    ])
      expect(job.params.safeParse(bad).success).toBe(false);
    const replay = await settleOrchestrated(
      job,
      { name: "坏原图", evidence: "ev-1" },
      { evidence: [evidence("ev-1", new Uint8Array([1]))] },
    );
    expect(replay.submitted).toEqual([]);
    expect(replay.error).toMatchObject({ code: "PIXEL_BUS_ARTWORK_NOT_ADMITTED" });
    const halted = await settleOrchestrated(job, params, { children: { image: failed("COST_UNKNOWN") } });
    expect(halted.error).toMatchObject({ code: "IMAGE_PURCHASE_HALTED" });
  });
}
