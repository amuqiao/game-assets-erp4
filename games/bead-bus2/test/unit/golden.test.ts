// 黄金向量（B2-0011 §2）：用 ERP3 旧规则核心（提交号见夹具 `erp3Commit`）一次性生成并冻结的逐步结算记录，新结算核心
// 按同一发车序列逐步比对锁定序列、等待车、已发数与胜负（不比对可发集合，口径不同）。生成脚本只读 ERP3，不进本仓库。
// 夹具里随机关还带 ERP3 求解器在「等待上限 1–4」下的可解性：v2 没有等待上限（B2-0002，R34），「上限 c 下无解」在 v2
// 没有对应的规则，那部分比对删除；仍成立的推论保留——上限 c ≤ 4 下的获胜见证每步发车前等待车 ≤ c < 5，所以在 5 个
// 车位下照样合法、照样获胜，于是这些关在 v2 下可解。
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { Board, type CarSpec, carId, RuleCore, replay, solve } from "../../src/shared/index.ts";

interface Step {
  readonly col: number;
  readonly locks: readonly string[];
  readonly waiting: readonly string[];
  readonly dispatched: number;
  readonly win: boolean;
}
interface Play {
  readonly policy: string;
  readonly steps: readonly Step[];
  readonly stuck: boolean;
}
interface GoldenLevel {
  readonly name: string;
  readonly rows: readonly string[];
  readonly columns: readonly (readonly CarSpec[])[];
  readonly solves?: readonly {
    readonly waitCap: number;
    readonly status: string;
    readonly witness?: readonly number[];
  }[];
  readonly plays: readonly Play[];
}
const golden = JSON.parse(readFileSync(new URL("../fixtures/golden/erp3-vectors.json", import.meta.url), "utf8")) as {
  readonly erp3Commit: string;
  readonly docks: number;
  readonly levels: readonly GoldenLevel[];
};

const boardOf = (lv: GoldenLevel) =>
  Board.of({ width: (lv.rows[0] as string).length, height: lv.rows.length, rows: lv.rows, columns: lv.columns });

/** 按序列推进新核心，逐步给出与向量同形的记录。 */
function playOnCore(lv: GoldenLevel, moves: readonly number[]): Step[] {
  const board = boardOf(lv);
  const core = new RuleCore(board, { docks: golden.docks });
  const W = board.geometry.width;
  let s = core.initial();
  let waiting: string[] = [];
  const free = new Map<string, number>();
  const sent = lv.columns.map(() => 0);
  let dispatched = 0;
  return moves.map((col) => {
    const index = sent[col] as number;
    const id = carId(col, index);
    sent[col] = index + 1;
    waiting.push(id);
    free.set(id, ((lv.columns[col] as readonly CarSpec[])[index] as CarSpec).seats);
    const locks: string[] = [];
    const next = core.dispatch(s, col, {
      lock: (slot, cell) => {
        const who = waiting[slot] as string;
        free.set(who, (free.get(who) as number) - 1);
        locks.push(`${who}@${Math.floor(cell / W)},${cell % W}`);
      },
    });
    if (next === null) throw new Error(`${lv.name}: column ${col} refused`);
    s = next;
    waiting = waiting.filter((w) => (free.get(w) as number) > 0);
    dispatched++;
    return { col, locks, waiting: [...waiting], dispatched, win: core.isWin(s, 0) };
  });
}

describe(`golden vectors from ERP3 ${golden.erp3Commit}`, () => {
  test("the fixture covers real artworks and random levels, winning and stuck plays", () => {
    expect(golden.levels.filter((l) => l.name.startsWith("sample-")).length).toBe(5);
    const plays = golden.levels.flatMap((l) => l.plays);
    expect(plays.some((p) => p.stuck)).toBe(true);
    expect(plays.some((p) => p.steps.at(-1)?.win === true)).toBe(true);
  });

  test("every step locks the same beads, in the same order, and leaves the same waiting cars", () => {
    for (const lv of golden.levels)
      for (const play of lv.plays) {
        const moves = play.steps.map((st) => st.col);
        expect(playOnCore(lv, moves), `${lv.name} ${play.policy}`).toEqual(play.steps);
      }
  });

  test("where ERP3 got stuck the new core has no legal move either", () => {
    for (const lv of golden.levels)
      for (const play of lv.plays.filter((p) => p.stuck)) {
        const core = new RuleCore(boardOf(lv), { docks: golden.docks });
        let s = core.initial();
        for (const st of play.steps) s = core.dispatch(s, st.col) as Uint8Array;
        const legal = Array.from({ length: core.columns }, (_, k) => k).filter((k) => core.canDispatch(s, 0, k));
        expect(legal, `${lv.name} ${play.policy}`).toEqual([]);
      }
  });

  test("ERP3's witnesses under wait capacity 1–4 win with 5 docks, and those levels solve with 5 docks", () => {
    let compared = 0;
    for (const lv of golden.levels)
      for (const r of lv.solves ?? []) {
        if (r.status !== "solved") continue;
        const core = new RuleCore(boardOf(lv), { docks: 5 });
        if (r.witness !== undefined) expect(replay(core, r.witness).won, `${lv.name} cap ${r.waitCap}`).toBe(true);
        expect(solve(core, { nodeBudget: 200_000 }).status, `${lv.name} cap ${r.waitCap}`).toBe("SOLVED");
        compared++;
      }
    expect(compared).toBeGreaterThanOrEqual(200);
  });
});
