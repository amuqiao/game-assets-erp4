import { reportProblems } from "@erp4/sdk";
import { createFakeOrchestrationContext } from "@erp4/sdk/testing";
import { expect, test } from "vitest";
import { readArtworkPng } from "../../../src/server/art/artwork-file.ts";
import { instructionRequest, labInstruct } from "../../../src/server/art/chains/lab/instruct.ts";
import { Drawing, drawCommands, INSTRUCT_EXAMPLE } from "../../../src/server/art/chains/lab/instruct-draw.ts";

const { job } = labInstruct;
function production() {
  if (job.kind !== "PRODUCTION" || job.execution !== "ORCHESTRATED") throw Error("expected orchestrated production");
  return job;
}
const offline = () => job.params.parse(job.examples?.[0]?.params);
const receipt = (output: unknown) => ({
  state: "SUCCEEDED" as const,
  job_id: "fake-design",
  result: { text: JSON.stringify(output), output, model: "fake-writer", finish: "COMPLETED", usage: null },
});

test("instruction replay paints exact cells and produces the common evaluation without model calls", async () => {
  const params = offline();
  const ctx = createFakeOrchestrationContext({ params });
  const result = await production().run(ctx, params);
  expect(ctx.submitted).toEqual([]);
  if (!("items" in result)) throw Error("missing production output");
  const item = result.items[0];
  if (!item?.report) throw Error("missing artwork");
  expect(item.attributes).toMatchObject({ chain: "art_lab_instruct", size: "s38x52", title: params.name });
  expect(item.attributes).not.toHaveProperty("card");
  const png = readArtworkPng(item.content.bytes);
  if ("problems" in png) throw Error(png.problems.join("；"));
  expect(png.grid).toEqual(drawCommands(INSTRUCT_EXAMPLE));
  expect(reportProblems(item.report.bytes)).toEqual([]);
  expect(new TextDecoder().decode(item.report.bytes)).toContain(JSON.stringify(params.commands).slice(1, -1));
});

test("a brief submits one structured text child and uses the same drawing path as replay", async () => {
  const params = job.params.parse({ name: "文字画作", brief: "晒太阳的小熊" });
  const ctx = createFakeOrchestrationContext({ params, children: { drawing: receipt(INSTRUCT_EXAMPLE) } });
  const result = await production().run(ctx, params);
  expect(ctx.submitted).toHaveLength(1);
  expect(ctx.submitted[0]).toMatchObject({ type: "texts.generate", params: instructionRequest(params.brief ?? "") });
  const replay = offline();
  const other = await production().run(createFakeOrchestrationContext({ params: replay }), replay);
  if (!("items" in result) || !("items" in other)) throw Error("missing production output");
  expect(result.items[0]?.content.bytes).toEqual(other.items[0]?.content.bytes);
});

test("instruction input requires one source and rejects unsupported sizes and foreign fields", () => {
  for (const p of [
    { name: "无输入" },
    { ...offline(), brief: "不应购买" },
    { ...offline(), size: "s17x18" },
    { ...offline(), creative_card: "unused" },
    { name: "空指令", commands: " " },
  ])
    expect(job.params.safeParse(p).success).toBe(false);
});

test("the drawing contract bounds work, colors and coordinates and never accepts script", () => {
  const shape = { kind: "RECT", color: "a", x1: 0, y1: 0, x2: 4, y2: 3 };
  for (const candidate of [
    { background: "G", shapes: [{ ...shape, x2: 38 }] },
    { background: "G", shapes: [{ ...shape, y2: 52 }] },
    { background: "G", shapes: [{ ...shape, x1: -1 }] },
    { background: "G", shapes: [{ ...shape, x1: 0.5 }] },
    { background: "G", shapes: [{ ...shape, x1: 5 }] },
    { background: "G", shapes: [{ ...shape, color: "." }] },
    { background: "G", shapes: [{ ...shape, kind: "SCRIPT", code: "process.exit()" }] },
    { background: "G", shapes: [shape], code: "unused" },
    { background: "G", shapes: Array.from({ length: 129 }, () => shape) },
  ])
    expect(Drawing.safeParse(candidate).success).toBe(false);
});

test("shape order, ellipse masks and line endpoints produce deterministic final cells", () => {
  const commands = Drawing.parse({
    background: "G",
    shapes: [
      { kind: "RECT", color: "w", x1: 0, y1: 0, x2: 4, y2: 4 },
      { kind: "ELLIPSE", color: "a", x1: 0, y1: 0, x2: 4, y2: 4 },
      { kind: "LINE", color: "f", x1: 37, y1: 51, x2: 2, y2: 2 },
      { kind: "LINE", color: "Y", x1: 10, y1: 10, x2: 10, y2: 10 },
    ],
  });
  const grid = drawCommands(commands);
  expect(grid.rows[0]?.[0]).toBe("w");
  expect(grid.rows[0]?.[2]).toBe("a");
  expect(grid.rows[2]?.[2]).toBe("f");
  expect(grid.rows[51]?.[37]).toBe("f");
  expect(grid.rows[10]?.[10]).toBe("Y");
  expect(drawCommands(commands)).toEqual(grid);
});

test("bad commands and invalid model designs fail explicitly without repairs or repurchases", async () => {
  const invalid = { background: "G", shapes: [{ kind: "RECT", color: "a", x1: 0, y1: 0, x2: 400, y2: 3 }] };
  for (const commands of ["not JSON", JSON.stringify(invalid)]) {
    const params = job.params.parse({ name: "无效指令", commands });
    const ctx = createFakeOrchestrationContext({ params });
    await expect(production().run(ctx, params)).rejects.toMatchObject({ code: "PIXEL_BUS_WRITE_INVALID" });
    expect(ctx.submitted).toEqual([]);
  }
  const params = job.params.parse({ name: "模型无效指令", brief: "小熊" });
  const ctx = createFakeOrchestrationContext({ params, children: { drawing: receipt(invalid) } });
  await expect(production().run(ctx, params)).rejects.toMatchObject({ code: "PIXEL_BUS_WRITE_INVALID" });
  expect(ctx.submitted).toHaveLength(1);
});

test("model failure and technical rejection remain distinct", async () => {
  const params = job.params.parse({ name: "失败", brief: "小熊" });
  const ctx = createFakeOrchestrationContext({
    params,
    children: { drawing: { state: "FAILED", job_id: "failed-writer", code: "COST_UNKNOWN", retryable: false } },
  });
  await expect(production().run(ctx, params)).rejects.toMatchObject({ code: "PIXEL_BUS_WRITE_FAILED" });
  const replay = job.params.parse({
    name: "一色画作",
    commands: JSON.stringify({ background: "a", shapes: [{ kind: "RECT", color: "a", x1: 0, y1: 0, x2: 1, y2: 1 }] }),
  });
  await expect(production().run(createFakeOrchestrationContext({ params: replay }), replay)).rejects.toMatchObject({
    code: "PIXEL_BUS_ARTWORK_NOT_ADMITTED",
  });
});
