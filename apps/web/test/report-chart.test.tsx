// CHART 块与折叠的 SECTION（ADR-0023 §2）：jsdom 下 SVG 渲染器给固定宽高，断言 aria-label 与图形存在；tooltip 等交互不在此测。
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, expect, test } from "vitest";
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
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 480 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 320 });
});
afterEach(() => document.body.replaceChildren());

test("a CHART block renders an SVG figure described by its summary, with a data table to open", async () => {
  render(<ReportView document={{ blocks: [chart] } as unknown as Doc} />);
  const figure = await screen.findByLabelText(/胜率随步数从两成升到九成/);
  expect(figure.querySelector("svg")).not.toBeNull();
  expect(figure.querySelectorAll("svg path").length).toBeGreaterThan(0);
  expect(screen.queryByText("终点")).toBeNull();
  fireEvent.click(screen.getByText("数据表"));
  expect(await screen.findByText("终点")).toBeTruthy();
  expect(screen.getByText("90%")).toBeTruthy();
});

test("a collapsed SECTION starts closed and opens on a click of its title", () => {
  const document_ = {
    blocks: [
      { kind: "SECTION", title: "逐步表", collapsed: true, blocks: [{ kind: "LIST", entries: ["第一步"] }] },
      { kind: "SECTION", title: "结论", blocks: [{ kind: "LIST", entries: ["过关"] }] },
    ],
  } as unknown as Doc;
  render(<ReportView document={document_} />);
  expect(screen.getByText("过关")).toBeTruthy();
  expect(screen.queryByText("第一步")).toBeNull();
  fireEvent.click(screen.getByText("逐步表"));
  expect(screen.getByText("第一步")).toBeTruthy();
});

test("a SECTION's summary shows next to its title while the section is still closed", () => {
  const document_ = {
    blocks: [
      {
        kind: "SECTION",
        title: "④ 加难",
        summary: "评估 113 次，接受 93 步",
        collapsed: true,
        blocks: [{ kind: "LIST", entries: ["明细"] }],
      },
    ],
  } as unknown as Doc;
  render(<ReportView document={document_} />);
  expect(screen.getByText("评估 113 次，接受 93 步")).toBeTruthy();
  expect(screen.queryByText("明细")).toBeNull();
});
