// 报告的 HEATMAP 块（ADR-0042 §12「声谱」）：option 纯函数的形状，以及在报告里渲染成带 summary 描述的 SVG 图。
import { render, screen } from "@testing-library/react";
import { afterEach, beforeAll, expect, test } from "vitest";
import { formatBin, type HeatmapBlock, heatmapOption } from "../src/components/report/heatmap-option.ts";
import { ReportView } from "../src/components/report/report-view.tsx";

type Doc = Parameters<typeof ReportView>[0]["document"];

const heat: HeatmapBlock = {
  kind: "HEATMAP",
  title: "声谱",
  summary: "能量集中在低频，高频很弱",
  view: "SPECTROGRAM",
  x: { title: "时间（ms）", bins: [10, 20, 30] },
  y: { title: "频率（Hz）", bins: [100, 1000, 8000] },
  z: [
    [-10, -20, -30],
    [-40, -50, -60],
    [-90, -90, 0],
  ],
  z_range: { min: -90, max: 0, unit: "dB" },
};

// 图表库（echarts）经 chart-lazy 懒加载，冷加载在负载高时会超过首个用例的 findBy 等待窗口：开跑前先加载一次（同 warm-up.tsx 的思路）。
beforeAll(async () => {
  await import("../src/components/report/chart-view.tsx");
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 480 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 300 });
});
afterEach(() => document.body.replaceChildren());

test("the option holds one cell per grid point, ordered column then row, on category axes by bin", () => {
  const option = heatmapOption(heat, { ramp: ["#000", "#fff"] }) as {
    series: { data: { value: number[] }[] }[];
    xAxis: { data: string[] };
    yAxis: { data: string[] };
    visualMap: { min: number; max: number };
  };
  const cells = option.series[0]?.data.map((d) => d.value) ?? [];
  expect(cells).toHaveLength(9);
  expect(cells).toContainEqual([2, 0, -30]);
  expect(cells).toContainEqual([2, 2, 0]);
  expect(option.xAxis.data).toEqual(["10", "20", "30"]);
  expect(option.yAxis.data).toEqual(["100", "1k", "8k"]);
  expect([option.visualMap.min, option.visualMap.max]).toEqual([-90, 0]);
});

test("frequency labels switch to k from 1000 Hz, other units stay as they are", () => {
  expect(formatBin(999, "Hz")).toBe("999");
  expect(formatBin(1500, "Hz")).toBe("1.5k");
  expect(formatBin(1500, "ms")).toBe("1500");
});

test("a HEATMAP block renders an SVG figure described by its summary", async () => {
  render(<ReportView document={{ blocks: [heat] } as unknown as Doc} />);
  const figure = await screen.findByLabelText(/能量集中在低频/);
  expect(figure.querySelector("svg")).not.toBeNull();
});
