import { reportProblems } from "@erp4/sdk";
import { createFakeOrchestrationContext } from "@erp4/sdk/testing";
import { expect, test } from "vitest";
import { readArtworkPng } from "../../../src/server/art/artwork-file.ts";
import { DirectMatrix, directRequest, labDirect } from "../../../src/server/art/chains/lab/direct.ts";
import { drawCommands, INSTRUCT_EXAMPLE } from "../../../src/server/art/chains/lab/instruct-draw.ts";

const { job } = labDirect;
function production() {
  if (job.kind !== "PRODUCTION" || job.execution !== "ORCHESTRATED") throw Error("expected orchestrated production");
  return job;
}
const grid = drawCommands(INSTRUCT_EXAMPLE);
const receipt = (output: unknown) => ({
  state: "SUCCEEDED" as const,
  job_id: "fake-matrix",
  result: { text: JSON.stringify(output), output, model: "fake-writer", finish: "COMPLETED", usage: null },
});
const params = () => job.params.parse({ name: "原格绘图", brief: "一只在草地晒太阳的小熊" });

test("direct text matrix preserves every final cell and uses the common artwork report", async () => {
  const p = params();
  const ctx = createFakeOrchestrationContext({ params: p, children: { matrix: receipt({ rows: grid.rows }) } });
  const result = await production().run(ctx, p);
  expect(ctx.submitted).toHaveLength(1);
  expect(ctx.submitted[0]).toMatchObject({ type: "texts.generate", params: directRequest(p.brief) });
  if (!("items" in result)) throw Error("missing production output");
  const item = result.items[0];
  if (!item?.report) throw Error("missing artwork");
  const png = readArtworkPng(item.content.bytes);
  if ("problems" in png) throw Error(png.problems.join("；"));
  expect(png.grid).toEqual(grid);
  expect(item.attributes).toMatchObject({ chain: "art_lab_direct", size: p.size });
  expect(reportProblems(item.report.bytes)).toEqual([]);
  expect(new TextDecoder().decode(item.report.bytes)).toContain("fake-writer");
});

test("direct matrix rejects wrong dimensions, foreign colors and extra fields without padding or truncation", () => {
  for (const matrix of [
    { rows: grid.rows.slice(1) },
    { rows: [...grid.rows, grid.rows[0]] },
    { rows: grid.rows.map((r) => r.slice(1)) },
    { rows: grid.rows.map((r) => `${r}a`) },
    { rows: grid.rows.map((r) => `.${r.slice(1)}`) },
    { rows: grid.rows, width: grid.width },
    grid.rows,
  ])
    expect(DirectMatrix.safeParse(matrix).success).toBe(false);
  expect(DirectMatrix.safeParse({ rows: grid.rows }).success).toBe(true);
});

test("invalid model matrices fail before landing and never purchase a repair", async () => {
  const p = params();
  const ctx = createFakeOrchestrationContext({
    params: p,
    children: { matrix: receipt({ rows: grid.rows.slice(1) }) },
  });
  await expect(production().run(ctx, p)).rejects.toMatchObject({ code: "PIXEL_BUS_WRITE_INVALID" });
  expect(ctx.submitted).toHaveLength(1);
});

test("text child failures and valid-but-unadmitted pictures remain explicit", async () => {
  const p = params();
  const ctx = createFakeOrchestrationContext({
    params: p,
    children: { matrix: { state: "FAILED", job_id: "failed", code: "COST_UNKNOWN", retryable: false } },
  });
  await expect(production().run(ctx, p)).rejects.toMatchObject({ code: "PIXEL_BUS_WRITE_FAILED" });
  const mono = createFakeOrchestrationContext({
    params: p,
    children: { matrix: receipt({ rows: grid.rows.map((r) => "a".repeat(r.length)) }) },
  });
  await expect(production().run(mono, p)).rejects.toMatchObject({ code: "PIXEL_BUS_ARTWORK_NOT_ADMITTED" });
});

test("direct matrix parameters do not accept arbitrary dimensions or old creative-card inputs", () => {
  for (const candidate of [
    { ...params(), size: "s17x18" },
    { ...params(), creative_card: "unused" },
    { ...params(), brief: " " },
  ])
    expect(job.params.safeParse(candidate).success).toBe(false);
});
