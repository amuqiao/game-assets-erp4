import { ReportBlockSchema } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import type { BuiltRecord, MeasuredRecord } from "../../src/server/make/pick.ts";
import { climbChart, ladderChart, placementChart, START_RULES } from "../../src/server/make/report-charts.ts";
import { boundaryPercent } from "../../src/server/make/report-format.ts";

const TIER = { tier: "hard", interval: [0.25, 0.45] as const };

type Step = BuiltRecord["trace"][number];
const step = (evaluation: number, start: number, wins: number, extra: number | null = null): Step =>
  ({
    evaluation,
    start,
    op: evaluation === 1 ? "BASE" : "O1",
    target: null,
    k: 0,
    wins,
    games: 64,
    loss: 0.5,
    extra,
    solver_witness: false,
  }) as Step;

// 各图只读与它有关的字段，其余按需最小构造。
function built(fields: Partial<BuiltRecord>): BuiltRecord {
  return {
    trace: [],
    retracted: [],
    start: 0,
    start_details: [],
    quick: { wins: 32, games: 64 },
    ...fields,
  } as BuiltRecord;
}

const valid = (chart: unknown) => expect(ReportBlockSchema.safeParse(chart).success).toBe(true);

describe("climb chart", () => {
  test("many starts break the line without exceeding the rule limit; only the handed-in start gets a rule", () => {
    const trace = Array.from({ length: 120 }, (_, i) => step(i + 1, i, 60));
    const start_details = trace.map(() => ({ end: "PATIENCE" as const, wins: 60, games: 64 }));
    const chart = climbChart(built({ trace, start_details, start: 119 }), TIER, 192);
    valid(chart);
    expect(chart.rules).toEqual([{ axis: "X", at: 120, name: "交出：起点 120" }]);
    const line = chart.series[0]?.points ?? [];
    expect(line.filter((p) => p.y === null)).toHaveLength(119);
  });

  test("each start's last point names its ending; extra tests and retractions by reason get their own series", () => {
    const trace = [step(1, 0, 64), step(2, 0, 20, 0.5), step(4, 1, 64), step(5, 1, 20, 0.3)];
    const chart = climbChart(
      built({
        trace,
        start: 1,
        start_details: [
          { end: "PATIENCE", wins: 64, games: 64 },
          { end: "REACHED", wins: 64, games: 64 },
        ],
        retracted: [
          [3, 0, "O1", 2, 10, 64],
          [6, 1, "O2", 3, 30, 64],
          [7, 1, "O2", 3, null, null],
        ],
      }),
      TIER,
      192,
    );
    valid(chart);
    // 起点不多时每个起点的开始都有一条竖线。
    expect(chart.rules).toEqual([
      { axis: "X", at: 1, name: "起点 1" },
      { axis: "X", at: 4, name: "交出：起点 2" },
    ]);
    expect(START_RULES).toBeGreaterThanOrEqual(2);
    const notes = (chart.series[0]?.points ?? []).filter((p) => p.note !== undefined).map((p) => p.note);
    expect(notes).toEqual(["第 1 个起点的结局：耐心用尽", "第 2 个起点的结局：到达目标点"]);
    expect(chart.series.map((s) => s.name)).toEqual([
      "接受的步（快测）",
      "加测（192 局）",
      "撤回：违反硬约束",
      "撤回：损失上升",
    ]);
    expect(chart.series[1]?.points.map((p) => [p.x, p.y])).toEqual([
      [2, 0.5],
      [5, 0.3],
    ]);
  });
});

describe("placement chart", () => {
  test("plots each mechanism car by column and depth (pairs plot both cars) and counts those in the visible rows", () => {
    const item = { window: null, length: null, mate: null };
    const chart = placementChart(
      {
        slots: [2, 3],
        drawn: 2,
        kinds: [],
        items: [
          { ...item, kind: "tunnel", car: 5, col: 0, pos: 5, length: 5 },
          { ...item, kind: "pair", car: 8, col: 1, pos: 0, mate: { car: 12, col: 2, pos: 1 } },
        ],
      },
      3,
    );
    valid(chart);
    expect(chart.x.categories).toEqual(["第 1 列", "第 2 列", "第 3 列"]);
    expect(chart.series.map((s) => [s.name, s.points.map((p) => [p.x, p.y])])).toEqual([
      [
        "双车",
        [
          ["第 2 列", 1],
          ["第 3 列", 2],
        ],
      ],
      ["隧道", [["第 1 列", 6]]],
    ]);
    expect(chart.summary).toContain("2 辆在开局可见的前 2 排");
  });
});

describe("ladder chart", () => {
  test("orders player models weak to strong and leaves unknown readings out with a note", () => {
    const m = {
      readings: {
        l1: { wins: 150, games: 512 },
        l2: { wins: 298, games: 512 },
        p_greedy: null,
        p_rand: 0.09,
      },
      deep: null,
    } as unknown as MeasuredRecord;
    const chart = ladderChart(m, TIER);
    valid(chart);
    expect(chart.x.categories).toEqual(["随机", "L1（前瞻 1 步）", "L2（档位依据）"]);
    expect(chart.summary).toContain("可见贪心未知");
  });
});

describe("boundary percent", () => {
  test("one decimal unless rounding would land on an interval endpoint the value is not on", () => {
    expect(boundaryPercent(0.58203, [0.5, 0.75])).toBe("58.2%");
    // 49.96% 在 50% 下沿之外，一位小数会显示成 50%，与「偏难」的判定打架。
    expect(boundaryPercent(0.4996, [0.5, 0.75])).toBe("49.96%");
    expect(boundaryPercent(0.5, [0.5, 0.75])).toBe("50%");
  });
});
