import { reportProblems } from "@erp4/sdk";
import { createFakeOrchestrationContext } from "@erp4/sdk/testing";
import { expect, test } from "vitest";
import { readArtworkPng } from "../../../src/server/art/artwork-file.ts";
import { drawCommands, INSTRUCT_EXAMPLE } from "../../../src/server/art/chains/lab/instruct-draw.ts";
import { labRefine } from "../../../src/server/art/chains/lab/refine.ts";

const { job } = labRefine;
function production() {
  if (job.kind !== "PRODUCTION" || job.execution !== "ORCHESTRATED") throw Error("expected orchestrated production");
  return job;
}
const receipt = (output: unknown) => ({
  state: "SUCCEEDED" as const,
  job_id: "fake-drawing",
  result: { text: JSON.stringify(output), output, model: "fake-writer", finish: "COMPLETED", usage: null },
});
const params = (revisions = 1) => job.params.parse({ name: "逐轮画作", brief: "在草地晒太阳的小熊", revisions });

test("refinement sends the actual rendered grid and measured feedback to a bounded text child", async () => {
  const p = params(2);
  const ctx = createFakeOrchestrationContext({
    params: p,
    children: (child) =>
      receipt(
        child.callKey === "drawing-0"
          ? INSTRUCT_EXAMPLE
          : { critique: "轮廓已经清楚，保留双耳与眼点。".repeat(30), drawing: INSTRUCT_EXAMPLE },
      ),
  });
  const result = await production().run(ctx, p);
  expect(ctx.submitted).toHaveLength(p.revisions + 1);
  expect(ctx.submitted.map((c) => c.callKey)).toEqual(["drawing-0", "drawing-1", "drawing-2"]);
  for (const child of ctx.submitted.slice(1)) {
    const request = JSON.stringify(child.params);
    expect(request).toContain(JSON.stringify(JSON.stringify(drawCommands(INSTRUCT_EXAMPLE))).slice(1, -1));
    expect(request).toContain("Admission problems");
    expect(request).toContain("target_intervals");
    expect(child.type).toBe("texts.generate");
  }
  if (!("items" in result)) throw Error("missing production output");
  const item = result.items[0];
  if (!item?.report) throw Error("missing artwork");
  expect(reportProblems(item.report.bytes)).toEqual([]);
  const png = readArtworkPng(item.content.bytes);
  if ("problems" in png) throw Error(png.problems.join("；"));
  expect(png.grid).toEqual(drawCommands(INSTRUCT_EXAMPLE));
  const report = new TextDecoder().decode(item.report.bytes);
  expect(report).toContain("选用第 1 次");
  expect(report).toContain("轮廓已经清楚，保留双耳与眼点。".repeat(30));
  expect(item.attributes).toMatchObject({ chain: "art_lab_refine", size: p.size });
});

test("an unadmitted first drawing is measured and can be fixed by the requested revision", async () => {
  const p = params();
  const mono = { background: "a", shapes: [{ kind: "RECT", color: "a", x1: 0, y1: 0, x2: 4, y2: 4 }] };
  const ctx = createFakeOrchestrationContext({
    params: p,
    children: {
      "drawing-0": receipt(mono),
      "drawing-1": receipt({ critique: "增加天空、草地、轮廓和脸部色块。", drawing: INSTRUCT_EXAMPLE }),
    },
  });
  const result = await production().run(ctx, p);
  if (!("items" in result)) throw Error("missing production output");
  const report = result.items[0]?.report;
  if (!report) throw Error("missing report");
  expect(new TextDecoder().decode(report.bytes)).toContain("选用第 2 次");
  expect(ctx.submitted).toHaveLength(2);
});

test("invalid revised drawing fails without falling back to an older valid result", async () => {
  const p = params();
  const invalid = { ...INSTRUCT_EXAMPLE, shapes: [{ kind: "RECT", color: "a", x1: 0, y1: 0, x2: 38, y2: 3 }] };
  const ctx = createFakeOrchestrationContext({
    params: p,
    children: { "drawing-0": receipt(INSTRUCT_EXAMPLE), "drawing-1": receipt({ critique: "越界", drawing: invalid }) },
  });
  await expect(production().run(ctx, p)).rejects.toMatchObject({ code: "PIXEL_BUS_WRITE_INVALID" });
  expect(ctx.submitted).toHaveLength(2);
});

test("a failed revision does not trigger extra model calls or silently accept an earlier picture", async () => {
  const p = params(3);
  const ctx = createFakeOrchestrationContext({
    params: p,
    children: {
      "drawing-0": receipt(INSTRUCT_EXAMPLE),
      "drawing-1": { state: "FAILED", job_id: "failed", code: "COST_UNKNOWN", retryable: false },
    },
  });
  await expect(production().run(ctx, p)).rejects.toMatchObject({ code: "PIXEL_BUS_WRITE_FAILED" });
  expect(ctx.submitted).toHaveLength(2);
});

test("refinement fails admission after the configured rounds when every drawing is unadmitted", async () => {
  const p = params();
  const drawing = { background: "a", shapes: [{ kind: "RECT", color: "a", x1: 0, y1: 0, x2: 4, y2: 4 }] };
  const ctx = createFakeOrchestrationContext({
    params: p,
    children: {
      "drawing-0": receipt(drawing),
      "drawing-1": receipt({ critique: "仍然是一色画作。", drawing }),
    },
  });
  await expect(production().run(ctx, p)).rejects.toMatchObject({ code: "PIXEL_BUS_ARTWORK_NOT_ADMITTED" });
  expect(ctx.submitted).toHaveLength(p.revisions + 1);
});

test("refinement has no unbounded loop or unsupported input mode", () => {
  for (const p of [
    { ...params(), revisions: 0 },
    { ...params(), revisions: 4 },
    { ...params(), size: "s17x18" },
    { ...params(), commands: "{}" },
  ])
    expect(job.params.safeParse(p).success).toBe(false);
});
