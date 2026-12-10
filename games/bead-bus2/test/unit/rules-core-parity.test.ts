// 结算核心对拍（P1.5 增量锁定）：新核心（各色堆 + 按占用缓存结算起点）与参照实现（每锁一颗全色扫描，
// support/reference-core.ts）逐步一致——每个局面对每一列发车，比较返回的锁定数、新状态的全部字节、锁定事件序列
// （车序号、格子、是否不受阻挡）与事件回调里的规则占用；再沿随机合法发车走下去，偶尔复活。覆盖随机小关（各种
// 车位数、槽位数）与 testset-v2（fixtures/testset-v2/）15 张真实画作的基础关（三个排布策略）。
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { readArtworkPng } from "../../src/server/index.ts";
import {
  Board,
  beadCounts,
  buildBase,
  deriveFleet,
  type LockSink,
  RuleCore,
  type SizeKey,
  SplitMix64,
  STREAMS,
  sizePreset,
} from "../../src/shared/index.ts";
import { layout, randomLevel } from "./support/levels.ts";
import { ReferenceRuleCore } from "./support/reference-core.ts";

type Event = readonly [slot: number, cell: number, unblocked: boolean, open: boolean];

interface Core {
  readonly width: number;
  readonly columns: number;
  initial(): Uint8Array;
  dispatchInto(src: Uint8Array, so: number, col: number, dst: Uint8Array, d0: number, sink?: LockSink): number;
  revive(s: Uint8Array, order: readonly number[], sink?: LockSink): { state: Uint8Array; locks: number };
  waitingCount(s: Uint8Array, so: number): number;
  isWin(s: Uint8Array, so: number): boolean;
  isOpen(cell: number): boolean;
}

function recorder(core: Core): { sink: LockSink; events: Event[] } {
  const events: Event[] = [];
  return {
    events,
    sink: {
      lock(slot, cell, unblocked) {
        events.push([slot, cell, unblocked, core.isOpen(cell)]);
      },
    },
  };
}

/**
 * 从开局起随机走 `walks` 局：每个局面先对每一列比较两个核心，再在合法列里随机挑一列（偶尔先复活一次）走下去。
 * 返回比较过的结算次数。
 */
function compareWalks(board: Board, docks: number, slots: number | undefined, walks: number, seed: number): number {
  const options = slots === undefined ? { docks } : { docks, slots };
  const fresh = new RuleCore(board, options);
  const ref = new ReferenceRuleCore(board, options);
  const rng = new SplitMix64(BigInt(seed));
  const a = new Uint8Array(fresh.width);
  const b = new Uint8Array(ref.width);
  let settled = 0;
  for (let walk = 0; walk < walks; walk++) {
    let s = fresh.initial();
    expect(ref.initial()).toEqual(s);
    for (let step = 0; step < 10_000; step++) {
      const legal: Uint8Array[] = [];
      // Every column, twice in a row for some of them, so the cache serves the second call.
      for (let col = 0; col < fresh.columns; col++)
        for (let again = 0; again < (rng.below(4) === 0 ? 2 : 1); again++) {
          const ra = recorder(fresh);
          const rb = recorder(ref);
          const la = fresh.dispatchInto(s, 0, col, a, 0, ra.sink);
          const lb = ref.dispatchInto(s, 0, col, b, 0, rb.sink);
          settled++;
          expect(la, `walk ${walk} step ${step} col ${col}`).toBe(lb);
          expect(ra.events).toEqual(rb.events);
          if (la < 0) continue;
          expect(a).toEqual(b);
          if (again === 0) legal.push(a.slice());
        }
      if (fresh.waitingCount(s, 0) > 0 && rng.below(8) === 0) {
        // 任意升序子集（不只前几辆），覆盖调用方指定车的情形。
        const order: number[] = [];
        for (let i = 0; i < fresh.waitingCount(s, 0); i++) if (rng.below(2) === 0) order.push(i);
        const ra = recorder(fresh);
        const rb = recorder(ref);
        const va = fresh.revive(s, order, ra.sink);
        const vb = ref.revive(s, order, rb.sink);
        settled++;
        expect(va).toEqual(vb);
        expect(ra.events).toEqual(rb.events);
        if (rng.below(2) === 0) {
          s = va.state;
          continue;
        }
      }
      if (legal.length === 0 || fresh.isWin(s, 0)) break;
      s = legal[rng.below(legal.length)] as Uint8Array;
    }
  }
  return settled;
}

describe("rule core parity with the reference (incremental A3 locking)", () => {
  test("revive rejects an order that is not strictly increasing within the waiting cars", () => {
    for (let seed = 1; seed <= 300; seed++) {
      const lv = randomLevel(seed, {
        w: [2, 6],
        h: [2, 6],
        colors: [1, 3],
        columns: [1, 3],
        maxSeats: 6,
        maxCars: 12,
        empty: 0,
        bandRows: 1,
      });
      const core = new RuleCore(Board.of(layout(lv)), { docks: 5 });
      const s0 = core.initial();
      const t = new Uint8Array(core.width);
      const col = [...Array(core.columns).keys()].find(
        (c) => core.dispatchInto(s0, 0, c, t, 0) >= 0 && core.waitingCount(t, 0) > 0,
      );
      if (col === undefined) continue;
      const n = core.waitingCount(t, 0);
      expect(() => core.revive(t, [n])).toThrow(/revive: order/);
      expect(() => core.revive(t, [0, 0])).toThrow(/revive: order/);
      expect(() => core.revive(t, [-1])).toThrow(/revive: order/);
      expect(core.revive(t, []).state).toEqual(core.revive(t, []).state);
      return;
    }
    throw new Error("no level with a waiting car after one dispatch");
  });
  test("random small levels: every dispatch and revive settles byte for byte like the reference", () => {
    let settled = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const lv = randomLevel(seed, {
        w: [1, 9],
        h: [2, 9],
        colors: [1, 5],
        columns: [1, 5],
        maxSeats: 6,
        maxCars: 24,
        empty: seed % 3 === 0 ? 0 : 20,
        bandRows: 1 + (seed % 2),
      });
      const board = Board.of(layout(lv));
      const docks = 1 + (seed % 5);
      const slots = seed % 4 === 0 ? 6 : undefined;
      settled += compareWalks(board, docks, slots === undefined ? undefined : Math.max(slots, docks), 3, seed);
    }
    expect(settled).toBeGreaterThan(20_000);
  });

  test("the 15 real artworks of testset-v2: base levels settle like the reference (two walks each)", () => {
    const dir = new URL("../fixtures/testset-v2/", import.meta.url);
    const files = readdirSync(dir).filter((f) => /^s\d+x\d+_.+\.png$/.test(f));
    expect(files).toHaveLength(15);
    let settled = 0;
    files.sort().forEach((file, i) => {
      // Straight from the PNG (no admission: some of these fall below the R43 color floors, the core does not care).
      const read = readArtworkPng(new Uint8Array(readFileSync(new URL(file, dir))));
      if (!("grid" in read)) throw new Error(`${file}: ${read.problems.join("; ")}`);
      const grid = read.grid;
      const preset = sizePreset(file.split("_")[0] as SizeKey);
      const fleet = deriveFleet(beadCounts(grid.rows), preset.seatCap);
      const base = buildBase({
        grid,
        fleet,
        columns: preset.columns,
        candidate: STREAMS.candidate(1n, 0),
        start: 0,
      });
      if (!base.ok) throw new Error(`${file}: ${base.detail}`);
      const board = Board.of({ ...grid, columns: base.columns });
      settled += compareWalks(board, 1 + (i % 5), undefined, 2, i + 1);
    });
    expect(settled).toBeGreaterThan(2_000);
  });
});
