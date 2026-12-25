import { createRequire } from "node:module";
import { expect, test } from "vitest";
import { type ExperimentRow, seriesHtml } from "../../labs/artwork/series-html.ts";

const { JSDOM } = createRequire(import.meta.url)("jsdom");
const PNG = "data:image/png;base64,AA==";
const row = (patch: Partial<ExperimentRow> = {}): ExperimentRow => ({
  round: "第一轮",
  mode: "模型生成",
  subject: "小龙",
  code: "B1",
  family: "AI 整图生成",
  title: "拼豆原画",
  type: "pixel_bus.art_lab_bead",
  version: 1,
  fingerprint: "basis-v1",
  job: "00000000-0000-4000-8000-000000000001",
  state: "SUCCEEDED",
  error: null,
  params: { design: "小龙张开双翼" },
  refs: [{ name: "说明文档", url: "https://example.com/guide", use: "参考构图约束，自主实现" }],
  cost: 0,
  duration: 1000,
  original: PNG,
  item: {
    id: "00000000-0000-4000-8000-000000000002",
    title: "双翼小龙",
    image: PNG,
    status: "PENDING",
    tags: [],
    note: null,
    model: "test-model-v1",
    hit: true,
    colors: 8,
    rowColors: 4,
    outline: 0.5,
    loss: 0,
  },
  ...patch,
});
const item = row().item;
if (item === null) throw new Error("Fixture item is required");

function page(rows: ExperimentRow[], references: { title: string; image: string }[] = []) {
  return new JSDOM(seriesHtml(rows, references));
}

test("same subjects compare independently versioned Jobs and retain failed attempts", () => {
  const dom = page([
    row(),
    row({ code: "C2", title: "绘图指令", version: 2, round: "第二轮" }),
    row({ subject: "小兔", state: "FAILED", item: null, error: "矩阵尺寸错误", original: null }),
  ]);
  const doc = dom.window.document;
  expect(doc.querySelectorAll(".subject")).toHaveLength(2);
  expect(doc.querySelector(".subject .samples")?.querySelectorAll(".sample")).toHaveLength(2);
  expect(doc.querySelector(".error")?.textContent).toBe("矩阵尺寸错误");
  expect(doc.querySelector(".missing")?.textContent).toBe("本次未产出画作");
  expect(doc.querySelectorAll("details[open]")).toHaveLength(0);
  expect(doc.querySelectorAll(".original")).toHaveLength(2);
  expect(doc.querySelector('.links a[href$="/report"]')?.getAttribute("href")).toContain(item.id);
  dom.window.close();
});

test("route family and selectable job key are visible without opening any details", () => {
  const dom = page([row()]);
  const doc = dom.window.document;
  expect(doc.querySelector("article .route")?.textContent).toContain("B1 · AI 整图生成");
  expect(doc.querySelector("article > code")?.textContent).toBe("pixel_bus.art_lab_bead");
  dom.window.close();
});

test("pending reviews and unknown costs remain explicit and do not count as rejection or free", () => {
  const dom = page([
    row({ cost: 0.1, item: { ...item, status: "APPROVED" } }),
    row({ cost: null, duration: null, item: { ...item, hit: false, status: "REJECTED", note: "轮廓不清" } }),
    row({ item: { ...item, tags: ["待比较"] } }),
  ]);
  const doc = dom.window.document;
  expect(doc.querySelector(".adoption")?.textContent).toBe("1 / 2 · 50%");
  expect(doc.querySelector(".known-cost")?.textContent).toContain("$0.1");
  expect(doc.querySelector(".known-cost")?.textContent).toContain("另 1 项未知");
  expect(doc.querySelector("tbody tr")?.textContent).toContain("2 / 3 · 67%");
  expect(doc.querySelector("tbody tr")?.textContent).toContain("覆盖 2 / 3");
  expect(doc.querySelector(".review-note")?.textContent).toBe("轮廓不清");
  expect(doc.querySelector(".tag")?.textContent).toBe("待比较");
  dom.window.close();
});

test("rounds, chain versions and evaluator versions do not share statistical denominators", () => {
  const dom = page([
    row(),
    row({ round: "第二轮" }),
    row({ version: 2 }),
    row({ item: { ...item, model: "test-model-v2" } }),
    row({ state: "FAILED", item: null, cost: null }),
  ]);
  const groups = dom.window.document.querySelectorAll("tbody tr");
  expect(groups).toHaveLength(5);
  expect(groups[0]?.textContent).toContain("1 / 1");
  expect(groups[4]?.textContent).toContain("0 / 1");
  expect(groups[4]?.textContent).toContain("未评估");
  expect(groups[4]?.textContent).toContain("尚未审核");
  dom.window.close();
});

test("untrusted content cannot inject markup, script links or non-PNG images", () => {
  const unsafe = '<img src=x onerror="alert(1)">';
  const dom = page([
    row({
      subject: unsafe,
      title: unsafe,
      error: unsafe,
      params: { malicious: "</pre><script>alert(1)</script>" },
      original: 'data:image/svg+xml,<svg onload="alert(1)">',
      refs: [
        { name: unsafe, url: "javascript:alert(1)", use: unsafe },
        { name: "带认证的链接", url: "https://secret@example.com/x", use: "应显示无效" },
      ],
      item: { ...item, id: '../evil" onclick="alert(1)', note: unsafe, tags: [unsafe] },
    }),
  ]);
  const doc = dom.window.document;
  expect(doc.querySelectorAll("script,[onerror],[onclick],svg")).toHaveLength(0);
  expect(doc.querySelector('a[href^="javascript:"]')).toBeNull();
  expect(doc.querySelector('a[href*="secret"]')).toBeNull();
  expect(doc.querySelector("h2")?.textContent).toBe(unsafe);
  expect(doc.querySelectorAll(".missing")).toHaveLength(1);
  expect(doc.querySelector("pre")?.textContent).toContain("</pre><script>alert(1)</script>");
  dom.window.close();
});

test("competitor images stay outside attempt and review statistics and empty reports remain readable", () => {
  const dom = page([], [{ title: "竞品小龙", image: PNG }]);
  const doc = dom.window.document;
  expect(doc.querySelector(".totals")?.textContent).toContain("0生产尝试");
  expect(doc.querySelectorAll(".sample,tbody tr")).toHaveLength(0);
  expect(doc.querySelector("#references figcaption")?.textContent).toBe("竞品小龙");
  expect(doc.querySelectorAll("script,link[rel=stylesheet]")).toHaveLength(0);
  expect(doc.querySelector(".empty")?.textContent).toBe("本轮尚无生产尝试。");
  dom.window.close();
});
