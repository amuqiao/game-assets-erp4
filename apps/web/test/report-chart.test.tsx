// 报告的 CHART 块、件详情里的同屏报告与整页报告（ADR-0023 §2）：jsdom 下 SVG 渲染器给固定宽高，断言 aria-label 与图形存在；tooltip 等交互不在此测。
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, expect, test } from "vitest";
import { ReportAccordion } from "../src/components/report/report-accordion.tsx";
import { ReportView } from "../src/components/report/report-view.tsx";

type Doc = Parameters<typeof ReportView>[0]["document"];

const chart = {
  kind: "CHART",
  title: "胜率曲线",
  summary: "胜率随步数从两成升到九成",
  x: { title: "步数", scale: "NUMBER" },
  y: { title: "胜率", scale: "PERCENT" },
  series: [
    {
      name: "候选",
      mark: "LINE",
      points: [
        { x: 1, y: 0.2 },
        { x: 2, y: 0.9, note: "终点" },
      ],
    },
  ],
} as const;

// jsdom does no layout: the chart reads its container's size at init.
// 图表库（echarts）经 chart-lazy 懒加载，冷加载在负载高时会超过首个用例的 findBy 等待窗口：开跑前先加载一次（同 warm-up.tsx 的思路）。
beforeAll(async () => {
  await import("../src/components/report/chart-view.tsx");
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 480 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 320 });
});
afterEach(() => document.body.replaceChildren());

test("a CHART block renders an SVG figure described by its summary, with its values on the figure and no data table", async () => {
  render(<ReportView document={{ blocks: [chart] } as unknown as Doc} />);
  const figure = await screen.findByLabelText(/胜率随步数从两成升到九成/);
  expect(figure.querySelector("svg")).not.toBeNull();
  expect(figure.querySelectorAll("svg path").length).toBeGreaterThan(0);
  // 折线末端直接标末值，不靠悬停；图下不再附数据表。
  await waitFor(() => expect(figure.textContent).toContain("90%"));
  expect(screen.queryByText("数据表")).toBeNull();
});

const steps = {
  blocks: [
    { kind: "TABLE", title: "结论", columns: [{ key: "a", label: "判定" }], rows: [{ a: "命中" }] },
    {
      kind: "SECTION",
      title: "① 准入",
      summary: "合并到 13 色",
      collapsed: true,
      blocks: [
        { kind: "LIST", entries: ["准入做法"] },
        { kind: "SECTION", title: "全部准入参数", collapsed: true, blocks: [{ kind: "LIST", entries: ["根种子 1"] }] },
      ],
    },
    {
      kind: "SECTION",
      title: "② 加难",
      summary: "评估 113 次",
      collapsed: true,
      blocks: [{ kind: "LIST", entries: ["加难做法"] }],
    },
  ],
} as unknown as Doc;

test("in the item the conclusion shows and each step is one line that opens in place; 全部展开 opens them all", async () => {
  render(<ReportAccordion document={steps} extra={<button type="button">整页</button>} />);
  expect(screen.getByText("命中")).toBeTruthy();
  expect(screen.getByText("① 准入")).toBeTruthy();
  expect(screen.getByText("评估 113 次")).toBeTruthy();
  expect(screen.getByRole("button", { name: "整页" })).toBeTruthy();
  expect(screen.queryByText("准入做法")).toBeNull();
  fireEvent.click(screen.getByText("② 加难"));
  expect(await screen.findByText("加难做法")).toBeTruthy();
  expect(screen.queryByText("准入做法")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "全部展开" }));
  expect(await screen.findByText("准入做法")).toBeTruthy();
  expect(screen.getByRole("button", { name: "全部收起" })).toBeTruthy();
});

test("a report without folded top-level sections is shown whole, with no step toolbar", () => {
  render(<ReportAccordion document={{ blocks: [{ kind: "LIST", entries: ["全文"] }] } as unknown as Doc} />);
  expect(screen.getByText("全文")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "全部展开" })).toBeNull();
});

test("the detail opens every step; a section folded inside a step stays closed until clicked", () => {
  render(<ReportView document={steps} />);
  expect(screen.getByText("准入做法")).toBeTruthy();
  expect(screen.getByText("加难做法")).toBeTruthy();
  expect(screen.getByText("评估 113 次")).toBeTruthy();
  expect(screen.queryByText("根种子 1")).toBeNull();
  fireEvent.click(screen.getByText("全部准入参数"));
  expect(screen.getByText("根种子 1")).toBeTruthy();
});

test("the detail's step links scroll without writing the browser history", () => {
  render(<ReportView document={steps} />);
  const before = window.history.length;
  const href = window.location.href;
  fireEvent.click(screen.getAllByRole("link", { name: "② 加难" })[0] as HTMLElement);
  expect(window.history.length).toBe(before);
  expect(window.location.href).toBe(href);
});

test("a step past the report's end is an error, not the nearest step", () => {
  render(<ReportView document={steps} focus={5} />);
  expect(screen.getByText("报告没有第 5 步（共 2 步）")).toBeTruthy();
});
