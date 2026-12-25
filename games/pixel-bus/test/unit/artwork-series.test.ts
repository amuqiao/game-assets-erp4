import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodePng } from "@erp4/sdk/png";
import { expect, test, vi } from "vitest";
import { reportSeries, submitSeries } from "../../labs/artwork/series.ts";
import { jobCost, observe, reference } from "../../labs/artwork/series-data.ts";
import { bindMaterials, newAttempt, planSchema } from "../../labs/artwork/series-plan.ts";
import { Job } from "../../scripts/api.ts";

const id = "11111111-0000-4000-8000-000000000001",
  itemId = "11111111-0000-4000-8000-000000000002";
const run = Job.parse({
  id,
  type: "pixel_bus.art_chibi",
  state: "SUCCEEDED",
  child_count: 0,
  parent_job_id: null,
  params: { size: "s38x52" },
  basis: { fingerprint: "test-01" },
  started_at: "2026-01-01T00:00:00Z",
  finished_at: "2026-01-01T00:00:03Z",
  failure: null,
  cost: null,
  result: { items: [{ item_id: itemId }] },
});
const art = {
  id: itemId,
  title: "试片",
  producer_job_id: id,
  product_id: "artwork",
  review: { status: "PENDING", note: null, tags: [] },
  attributes: {
    size: "s38x52",
    chain: "art_chibi",
    chain_version: 14,
    picture_model: "p3",
    picture_model_version: 42,
    picture_hit: false,
    picture_loss: 2,
    row_colors: 5,
    colors: 9,
    outline_coverage: 0.5,
  },
};
const read = () => ({
  getJob: vi.fn(async () => run),
  getItem: vi.fn(async () => art),
  itemContent: vi.fn(async () => encodePng({ width: 38, height: 52, data: new Uint8Array(38 * 52 * 4) })),
  artChildren: vi.fn(async () => [run]),
  imageEvidence: vi.fn(async () => new Uint8Array()),
});

test("each route validates its own inputs and isolates replay from paid generation", () => {
  expect(newAttempt("B1", { evidence: id, name: "回放" }).paid).toBe(false);
  expect(newAttempt("C2", { brief: "小熊", name: "太阳" }).paid).toBe(true);
  expect(newAttempt("D2", { seed: 7 }).params.size).toBe("s38x52");
  for (const input of [{ size: "s17x18" }, { count: 2 }, { design: "x" }])
    expect(() => newAttempt("D2", input)).toThrow();
  expect(() => newAttempt("unknown", {})).toThrow();
  expect(() => planSchema.parse({ round: "../", cases: [{ subject: "s", job_id: id }] })).toThrow();
});
test("preview rejects reserved round names and repeated jobs before submission", () => {
  const entry = { subject: "熊", job_id: id };
  expect(() => planSchema.parse({ round: "comparison", cases: [entry] })).toThrow("comparison");
  expect(() => planSchema.parse({ round: "pair", cases: [entry, entry] })).toThrow("重复统计");
});
test("capture trusts item model and version, guards provenance and separates references", async () => {
  const r = read();
  expect(await observe("v1", "熊", id, r)).toMatchObject({
    duration: 3000,
    version: 14,
    cost: 0,
    item: { status: "PENDING", model: "p3 v42", hit: false },
  });
  await expect(reference(itemId, r)).rejects.toThrow("竞品");
  r.getItem.mockResolvedValueOnce({ ...art, review: { ...art.review, status: "REFERENCE" } });
  await expect(observe("v1", "熊", id, r)).rejects.toThrow("参考");
  r.getItem.mockResolvedValueOnce({ ...art, producer_job_id: itemId });
  await expect(observe("v1", "熊", id, r)).rejects.toThrow("不属于");
  r.getJob.mockResolvedValueOnce({ ...run, state: "FAILED", result: null, failure: { code: "NOT_ADMITTED" } });
  expect(await observe("v1", "熊", id, r)).toMatchObject({ item: null, error: "NOT_ADMITTED" });
});
test("a composite row retains the parent route and checks the actual compose child", async () => {
  const r = read();
  const child = "11111111-0000-4000-8000-000000000003";
  r.getJob.mockResolvedValue({
    ...run,
    type: "pixel_bus.art_split_openai",
    child_count: 3,
    result: { artwork: itemId },
  });
  r.getItem.mockResolvedValue({
    ...art,
    producer_job_id: child,
    attributes: { ...art.attributes, chain: "art_compose" },
  });
  await expect(observe("r", "熊", id, r)).rejects.toThrow("分层");
  r.artChildren.mockResolvedValue([{ ...run, id: child, type: "pixel_bus.art_compose", parent_job_id: id }]);
  expect(await observe("r", "熊", id, r)).toMatchObject({
    type: "pixel_bus.art_split_openai",
    cost: null,
    params: { 合成子任务: child, 合成工艺: "E4 v14" },
  });
  expect(jobCost({ ...run, cost: { status: "PENDING", micros: { USD: 50 } } }, true)).toBeNull();
  expect(jobCost({ ...run, cost: { status: "CONFIRMED", micros: { USD: 500000 } } }, true)).toBe(0.5);
});
test("a round stops paid jobs before submitting, records interrupted attempts, and refreshes review without repurchase", async () => {
  const root = mkdtempSync(join(tmpdir(), "series-"));
  try {
    const plan = { round: "demo", cases: [{ subject: "熊", route: "D2", params: { seed: 1 } }] };
    const r = read();
    const collect = async (round: string, subject: string, job: string) => observe(round, subject, job, r);
    const api = { observe: collect, submitJob: vi.fn(async () => run), waitJob: vi.fn(async () => run) };
    await expect(
      submitSeries(
        root,
        { ...plan, cases: [...plan.cases, { subject: "熊", route: "C2", params: { name: "熊", brief: "月亮" } }] },
        false,
        api,
      ),
    ).rejects.toThrow("付费");
    expect(api.submitJob).not.toHaveBeenCalled();
    api.waitJob.mockRejectedValueOnce(Error("interrupted"));
    await expect(submitSeries(root, plan, false, api)).rejects.toThrow("interrupted");
    await submitSeries(root, plan, false, api);
    await expect(submitSeries(root, { ...plan, cases: [{ subject: "其他", job_id: id }] }, false, api)).rejects.toThrow(
      "不同计划",
    );
    const reader = { observe: collect, reference };
    const report = await reportSeries(root, ["demo"], reader);
    expect(report.produced).toBe(1);
    r.getItem.mockResolvedValue({ ...art, review: { ...art.review, status: "APPROVED" } });
    await reportSeries(root, ["demo"], reader);
    expect(readFileSync(join(root, "demo/results.json"), "utf8")).toContain("APPROVED");
    expect(api.submitJob).toHaveBeenCalledTimes(1);
    await expect(reportSeries(root, ["demo", "demo"], reader)).rejects.toThrow("重复统计");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a failed import with a broken PNG still appears in comparison with the original rejection", async () => {
  const r = read();
  r.getJob.mockResolvedValue({
    ...run,
    type: "pixel_bus.art_import",
    params: { size: "s38x52", image: "AQID" },
    state: "FAILED",
    result: null,
    failure: { code: "BAD_PNG" },
  });
  const row = await observe("round", "图片", id, r);
  expect(row.error).toContain("BAD_PNG");
  expect(row.error).toContain("原图读取失败");
  expect(row.original).toBeNull();
  expect(row.params).not.toHaveProperty("image");
});

test("material templates bind by subject without enabling paid submissions or overwriting inputs", async () => {
  const params = { name: "测试", brief: "圆形小熊" };
  const template = planSchema.parse({ round: "template", cases: [{ subject: "熊", route: "B3", params }] });
  const plan = bindMaterials(template, { 熊: id });
  expect(plan.cases[0]).toMatchObject({ params: { reference: id } });
  expect(params).not.toHaveProperty("reference");
  expect(() => bindMaterials(template, {})).toThrow("缺少材料");
  expect(() => bindMaterials(plan, { 熊: id })).toThrow("已有绑定");
  await expect(submitSeries("", plan, false)).rejects.toThrow("付费");
  for (const route of ["A1", "A2", "A3"]) {
    const next = bindMaterials(
      planSchema.parse({ round: "raw", cases: [{ subject: "熊", route, params: { name: "网格" } }] }),
      { 熊: id },
    );
    expect(next.cases[0]).toMatchObject({ params: { original: id } });
  }
});

test("conversion and guidance keep the explicitly chosen reference distinct from generated evidence", async () => {
  for (const [type, slot] of [
    ["pixel_bus.art_lab_perfect", "original"],
    ["pixel_bus.art_lab_reference", "guide"],
  ] as const) {
    const r = read();
    r.getJob.mockResolvedValueOnce({
      ...run,
      state: "FAILED",
      type,
      params: { size: "s38x52", [slot === "guide" ? "reference" : "original"]: itemId },
    });
    const row = await observe("trial", "熊", id, r);
    expect(r.itemContent).toHaveBeenCalledWith(itemId);
    expect(row[slot]).toMatch(/^data:image\/png/);
    if (slot === "guide") expect(row.original).toBeNull();
  }
});

test("whole and split trials use the same four art directions without random cards", () => {
  const plans = ["B8", "E7"].map((code) => {
    const file = new URL(`../../labs/artwork/subjects/${code}.json`, import.meta.url);
    const plan = planSchema.parse(JSON.parse(readFileSync(file, "utf8")));
    const designs = new Map<string, unknown>();
    for (const c of plan.cases) {
      if ("job_id" in c) throw Error("Expected a new production case");
      expect(c.route).toBe(code);
      const { params, paid } = newAttempt(c.route, c.params);
      expect(paid).toBe(true);
      expect(params.design).toMatchObject({ title: c.subject });
      expect(params.creative_card).toBeUndefined();
      expect(params.brief).toBeUndefined();
      expect(designs.has(c.subject)).toBe(false);
      designs.set(c.subject, [params.design, params.quality, params.seed]);
    }
    expect(designs.size).toBe(4);
    return designs;
  });
  expect(plans[0]).toEqual(plans[1]);
});
