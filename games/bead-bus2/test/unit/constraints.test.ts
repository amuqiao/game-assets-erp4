// 硬约束（骨架内部接口 Constraint，B2-0008 §3.1）：固定顺序 [blind_max, dock_slack_min, mechanisms]，已启用的全部
// 求值、不短路；UNKNOWN 优先于 FAIL；精测复核各分支（含 dock_slack_min 的「measure 端读数 → 根端判定」）。
import { describe, expect, test } from "vitest";
import {
  Board,
  CONSTRAINT_ORDER,
  combine,
  type DockChecks,
  type Judged,
  judgePrecise,
  judgeQuick,
  type PreciseContext,
  ReadingsMemo,
  resolveSpec,
  type SpecInput,
  specPreset,
} from "../../src/shared/index.ts";

const spec = (structure: Partial<SpecInput["structure"]>) => {
  const preset = specPreset("regular");
  return resolveSpec({ ...preset, by_size: {}, structure: { ...preset.structure, ...structure } }, "s24x28");
};

const judged = (key: Judged["key"], verdict: Judged["verdict"]): Judged => ({
  key,
  verdict,
  note: verdict === "PASS" ? null : key,
});

describe("combination", () => {
  test("the order is fixed and UNKNOWN wins over FAIL, FAIL over PASS", () => {
    expect(CONSTRAINT_ORDER.map((c) => c.key)).toEqual(["blind_max", "dock_slack_min", "mechanisms"]);
    expect(combine([judged("blind_max", "FAIL"), judged("dock_slack_min", "UNKNOWN")]).verdict).toBe("UNKNOWN");
    expect(combine([judged("blind_max", "FAIL"), judged("dock_slack_min", "PASS")]).verdict).toBe("FAIL");
    expect(combine([judged("blind_max", "PASS"), judged("dock_slack_min", "PASS")]).verdict).toBe("PASS");
    expect(combine([]).verdict).toBe("PASS");
  });

  test("a disabled constraint is not evaluated; enabled ones are all evaluated without short-circuit", () => {
    // Two columns, one car each; the witness dispatches column 1 first, which is blind (nothing in view unlocks).
    const board = Board.of({
      width: 2,
      height: 1,
      rows: ["ab"],
      columns: [[{ color: "a", seats: 1 }], [{ color: "b", seats: 1 }]],
    });
    const checks: DockChecks = { replayed: 0, solved: 0, infeasible: 0, budget: 0 };
    const ctx = { board, witness: [0, 1], memo: new ReadingsMemo(), dockChecks: checks, budget: 1000 };
    ctx.memo.advance(board);
    const both = judgeQuick(spec({ blind_max: 0, dock_slack_min: 4 }), ctx);
    expect(both.judged.map((j) => j.key)).toEqual(["blind_max", "dock_slack_min"]);
    expect(judgeQuick(spec({ blind_max: null, dock_slack_min: null }), ctx).judged).toEqual([]);
    expect(checks.replayed + checks.solved + checks.infeasible + checks.budget).toBe(1);
  });
});

describe("precise re-check at the root", () => {
  const s = spec({ blind_max: 1, dock_slack_min: 2 });
  const base: PreciseContext = { blindSteps: 0, dockPressure: 3, dockProof: null };

  test("blind_max: within PASS, over FAIL, unknown UNKNOWN", () => {
    expect(judgePrecise(s, base).verdict).toBe("PASS");
    expect(judgePrecise(s, { ...base, blindSteps: 2 }).judged[0]).toMatchObject({ verdict: "FAIL" });
    expect(judgePrecise(s, { ...base, blindSteps: null }).judged[0]).toMatchObject({ verdict: "UNKNOWN" });
  });

  test("dock_slack_min: the full value decides; without it only a proof for D* passes", () => {
    const dock = (ctx: Partial<PreciseContext>) => judgePrecise(s, { ...base, ...ctx }).judged[1];
    expect(dock({ dockPressure: 4 })).toMatchObject({ verdict: "FAIL" });
    const proof = (status: "FEASIBLE" | "INFEASIBLE" | "BUDGET_EXHAUSTED", docks = 3): Partial<PreciseContext> => ({
      dockPressure: null,
      dockProof: { docks, status, nodes: 9 },
    });
    expect(dock(proof("FEASIBLE"))).toMatchObject({ verdict: "PASS" });
    expect(dock(proof("INFEASIBLE"))).toMatchObject({ verdict: "FAIL" });
    expect(dock(proof("BUDGET_EXHAUSTED"))).toMatchObject({ verdict: "UNKNOWN" });
    expect(dock(proof("FEASIBLE", 4))).toMatchObject({ verdict: "UNKNOWN" });
    expect(dock({ dockPressure: null })).toMatchObject({ verdict: "UNKNOWN" });
  });
});
