import { ReportBlockSchema } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import type { BuiltRecord } from "../../src/server/make/pick.ts";
import { climbChart } from "../../src/server/make/report-charts.ts";

// 加难折线只读 trace、retracted 与交出的起点；其余字段与本图无关，按需最小构造。
function builtWithStarts(starts: number): BuiltRecord {
  const trace = Array.from({ length: starts }, (_, i) => ({
    evaluation: i + 1,
    start: i,
    op: "BASE" as const,
    target: null,
    k: 0,
    wins: 60,
    games: 64,
    loss: 0.5,
    extra: null,
    solver_witness: false,
  }));
  return { trace, retracted: [], start: starts - 1 } as unknown as BuiltRecord;
}

describe("climb chart", () => {
  test("many starts break the line without exceeding the rule limit; one rule marks the handed-in start", () => {
    const chart = climbChart(builtWithStarts(120), { tier: "hard", interval: [0.25, 0.45] });
    expect(ReportBlockSchema.safeParse(chart).success).toBe(true);
    expect(chart.rules).toEqual([{ axis: "X", at: 120, name: "交出的第 119 个起点" }]);
    const line = chart.series[0]?.points ?? [];
    expect(line.filter((p) => p.y === null)).toHaveLength(119);
  });
});
