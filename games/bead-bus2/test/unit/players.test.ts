// 模拟玩家（B2-0008 §1.1、B2-0009 §3.1–§3.2，B2-0014 §1「模拟玩家」）：π 只取决于可见键（开 / 关策略缓存结果相同；改
// 位置 ≥ 2 的车不改 π，不偷看）；手写局面上的 Q 与 π；公共随机数耦合（改一辆车后，两关在改动生效前的步上逐局走同样的
// 路）；强制步也消耗均匀数；同子流同结果；L3 确定化保持车队多重集与列长、L3ᶠ 与 L3 同子流；确定的 exp / ln。
import { describe, expect, test } from "vitest";
import {
  Board,
  type CarSpec,
  coreFor,
  DEEP_DEFAULTS,
  detExp,
  determinize,
  detLn,
  gameSeeds,
  hasLegal,
  L1_MODEL,
  L2_MODEL,
  Mulberry32,
  meanSeatsOf,
  Player,
  PolicyCache,
  pairCycle,
  playDeep,
  type RuleCore,
  SplitMix64,
  VisibleLookahead,
  WIN_VALUE,
} from "../../src/shared/index.ts";
import { layout, level, randomLevel, sprinkleMechanisms, type TestLevel } from "./support/levels.ts";

const boardOf = (lv: TestLevel): Board => Board.of(layout(lv));

const medium = (seed: number): TestLevel =>
  randomLevel(seed, { w: [3, 6], h: [4, 8], colors: [3, 5], columns: [2, 4], maxSeats: 4, maxCars: 24 });

/** 局面 s 的 π（各列概率，列号升序）。 */
function piAt(core: RuleCore, cache: PolicyCache, s: Uint8Array): number[] {
  const at = cache.policy(core, new VisibleLookahead(core), s, 0);
  return Array.from({ length: core.columns }, (_, k) => cache.prob(at, k));
}

/** 把各列位置 ≥ 指针 + 2 的车随机重排（看不见的部分），返回新车队。 */
function scrambleHidden(columns: readonly (readonly CarSpec[])[], ptrs: readonly number[], seed: bigint): CarSpec[][] {
  const out = columns.map((c) => [...c]);
  const hidden: [number, number][] = [];
  out.forEach((c, k) => {
    for (let i = (ptrs[k] as number) + 2; i < c.length; i++) hidden.push([k, i]);
  });
  const rng = new SplitMix64(seed);
  for (let i = hidden.length - 1; i > 0; i--) {
    const j = rng.below(i + 1);
    const [k1, i1] = hidden[i] as [number, number];
    const [k2, i2] = hidden[j] as [number, number];
    const t = (out[k1] as CarSpec[])[i1] as CarSpec;
    (out[k1] as CarSpec[])[i1] = (out[k2] as CarSpec[])[i2] as CarSpec;
    (out[k2] as CarSpec[])[i2] = t;
  }
  return out;
}

describe("the L1 / L2 policy", () => {
  test("hand-written position: Q and π for k = 1 and k = 2 (V in car-equivalents, τ = 0.5, λ = 1)", () => {
    // b over a in one cell column; car b1 in column 0, a1 in column 1; mean seats = 2 beads ÷ 2 cars = 1.
    //   column 0: b is buried → parks; locked 0, one dock used: V = 0 + 1·(5 − 1) = 4.
    //   column 1: a locks and leaves; locked 1, no dock used: V = 1 + 5 = 6.
    // k = 1: π ∝ (e^((4 − 6)/0.5), 1); k = 2: both lead to a win next step → Q = 100 each → π = (½, ½).
    const lv = level(["b", "a"], [["b1"], ["a1"]]);
    const core = coreFor(boardOf(lv));
    const s = core.initial();
    const l1 = piAt(core, new PolicyCache(L1_MODEL, meanSeatsOf(core)), s);
    const e = Math.exp(-4);
    expect(l1[0]).toBeCloseTo(e / (1 + e), 12);
    expect(l1[1]).toBeCloseTo(1 / (1 + e), 12);
    expect(piAt(core, new PolicyCache(L2_MODEL, meanSeatsOf(core)), s)).toEqual([0.5, 0.5]);
    expect(WIN_VALUE).toBe(100);
  });

  test("π equals a direct transcription of the definition on random positions (k = 1 and 2)", () => {
    let checked = 0;
    for (let seed = 1; seed <= 25; seed++) {
      const lv = medium(seed);
      const core = coreFor(boardOf(lv));
      const mean = meanSeatsOf(core);
      const total = core.board.geometry.beads;
      const legal = (s: Uint8Array) => {
        const out: [number, Uint8Array][] = [];
        for (let k = 0; k < core.columns; k++) {
          const t = core.dispatch(s, k);
          if (t !== null) out.push([k, t]);
        }
        return out;
      };
      const V = (s: Uint8Array): number => {
        if (core.isWin(s, 0)) return 100;
        if (legal(s).length === 0) return -100;
        return (total - core.unlockedBeads(s, 0)) / mean + 1 * (5 - core.waitingCount(s, 0));
      };
      const Q2 = (t: Uint8Array): number => {
        if (core.isWin(t, 0)) return 100;
        const next = legal(t);
        if (next.length === 0) return -100;
        return Math.max(...next.map(([, u]) => V(u)));
      };
      const rng = new SplitMix64(BigInt(seed));
      let s = core.initial();
      const c1 = new PolicyCache(L1_MODEL, mean);
      const c2 = new PolicyCache(L2_MODEL, mean);
      for (let step = 0; step < 12 && !core.isWin(s, 0); step++) {
        const moves = legal(s);
        if (moves.length === 0) break;
        for (const [cache, q] of [
          [c1, (t: Uint8Array) => V(t)],
          [c2, Q2],
        ] as const) {
          const qs = moves.map(([, t]) => q(t));
          const max = Math.max(...qs);
          const w = qs.map((x) => Math.exp((x - max) / 0.5));
          const z = w.reduce((a, b) => a + b, 0);
          const got = piAt(core, cache, s);
          moves.forEach(([k], i) => {
            expect(got[k], `seed ${seed} step ${step} col ${k}`).toBeCloseTo((w[i] as number) / z, 12);
          });
          checked++;
        }
        s = (moves[rng.below(moves.length)] as [number, Uint8Array])[1];
      }
    }
    expect(checked).toBeGreaterThan(200);
  });

  test("no peeking: changing cars at positions ≥ 2 changes neither the visible key nor π", () => {
    let checked = 0;
    for (let seed = 1; seed <= 25; seed++) {
      const lv = medium(seed);
      const board = boardOf(lv);
      const core = coreFor(board);
      const rng = new SplitMix64(BigInt(seed) * 31n);
      let s = core.initial();
      for (let step = 0; step < 10 && !core.isWin(s, 0); step++) {
        const ptrs = lv.columns.map((_, k) => core.pointer(s, 0, k));
        const other = coreFor(new Board(board.geometry, scrambleHidden(lv.columns, ptrs, BigInt(seed * 100 + step))));
        const keyA = new Uint8Array(core.visibleWidth);
        const keyB = new Uint8Array(other.visibleWidth);
        core.visibleKey(s, 0, keyA, 0);
        other.visibleKey(s, 0, keyB, 0);
        expect(keyB).toEqual(keyA);
        if (core.waitingCount(s, 0) >= 5) break;
        for (const model of [L1_MODEL, L2_MODEL])
          expect(piAt(other, new PolicyCache(model, meanSeatsOf(other)), s)).toEqual(
            piAt(core, new PolicyCache(model, meanSeatsOf(core)), s),
          );
        checked++;
        const moves = Array.from({ length: core.columns }, (_, k) => core.dispatch(s, k)).filter(
          (t): t is Uint8Array => t !== null,
        );
        if (moves.length === 0) break;
        s = moves[rng.below(moves.length)] as Uint8Array;
      }
    }
    expect(checked).toBeGreaterThan(100);
  });

  test("the policy cache only saves time: a shared, a fresh and a one-entry cache play the same games", () => {
    for (let seed = 1; seed <= 15; seed++) {
      const core = coreFor(boardOf(medium(seed)));
      const seeds = gameSeeds(BigInt(seed), "play", 48);
      const shared = new PolicyCache(L2_MODEL, meanSeatsOf(core));
      const first = new Player(core, shared).play(seeds, 0, 48);
      const again = new Player(core, shared).play(seeds, 0, 48);
      const tiny = new Player(core, new PolicyCache(L2_MODEL, meanSeatsOf(core), 1)).play(seeds, 0, 48);
      expect(again).toEqual(first);
      expect(tiny).toEqual(first);
      expect(shared.misses).toBeLessThan(shared.visits);
    }
  });

  test("every decision, forced or not, consumes one uniform number", () => {
    class Counting extends Mulberry32 {
      calls = 0;
      override next(): number {
        this.calls++;
        return super.next();
      }
    }
    // One column: every step is forced.
    const single = level(["ab", "ba"], [["a1", "b1", "b1", "a1"]]);
    const core = coreFor(boardOf(single));
    const rng = new Counting(5);
    const path: number[] = [];
    expect(
      new Player(core, new PolicyCache(L2_MODEL, meanSeatsOf(core))).playFrom(core.initial(), rng, undefined, path),
    ).toBe(true);
    expect(path).toEqual([0, 0, 0, 0]);
    expect(rng.calls).toBe(4);
    // Several columns: still one number per dispatch.
    for (let seed = 1; seed <= 10; seed++) {
      const c = coreFor(boardOf(medium(seed)));
      const r = new Counting(seed);
      const p: number[] = [];
      new Player(c, new PolicyCache(L2_MODEL, meanSeatsOf(c))).playFrom(c.initial(), r, undefined, p);
      expect(r.calls).toBe(p.length);
    }
  });

  test("common random numbers: after one deep car changes, each game walks the same path until that car shows", () => {
    let diverged = 0;
    let games = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const lv = medium(seed);
      const longest = lv.columns.reduce(
        (best, c, k) => (c.length > (lv.columns[best] as CarSpec[]).length ? k : best),
        0,
      );
      const column = lv.columns[longest] as CarSpec[];
      if (column.length < 4) continue;
      // Swap the last two cars of the longest column (both start at positions ≥ 2).
      const changed = lv.columns.map((c) => [...c]);
      const col = changed[longest] as CarSpec[];
      const n = col.length;
      [col[n - 1], col[n - 2]] = [col[n - 2] as CarSpec, col[n - 1] as CarSpec];
      if (col[n - 1]?.color === col[n - 2]?.color && col[n - 1]?.seats === col[n - 2]?.seats) continue;
      const a = coreFor(boardOf(lv));
      const b = coreFor(new Board(a.board.geometry, changed));
      const pa = new Player(a, new PolicyCache(L2_MODEL, meanSeatsOf(a)));
      const pb = new Player(b, new PolicyCache(L2_MODEL, meanSeatsOf(b)));
      const seeds = gameSeeds(BigInt(seed), "play", 32);
      for (let g = 0; g < 32; g++) {
        const ra: number[] = [];
        const rb: number[] = [];
        pa.playFrom(a.initial(), new Mulberry32(seeds[g] as number), undefined, ra);
        pb.playFrom(b.initial(), new Mulberry32(seeds[g] as number), undefined, rb);
        let i = 0;
        while (i < ra.length && i < rb.length && ra[i] === rb[i]) i++;
        // Before step i the changed cars were never at positions 0–1: the pointer of that column stayed below n − 3.
        const shownAt = ra.slice(0, i).filter((k) => k === longest).length;
        if (i < Math.max(ra.length, rb.length)) {
          diverged++;
          expect(shownAt, `seed ${seed} game ${g}`).toBeGreaterThanOrEqual(n - 3);
        }
        games++;
      }
    }
    expect(games).toBeGreaterThan(200);
    expect(diverged).toBeGreaterThan(0);
  });
});

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** 两步前瞻的全部叶子（后继与后继的后继）：(列, 列, 胜, 已锁定, 等待车, 各列能否发车)。 */
function leaves(look: VisibleLookahead, s: Uint8Array): number[][] {
  const out: number[][] = [];
  const describe = (a: number, b: number, off: number) =>
    out.push([
      a,
      b,
      +look.isWin(look.buf, off),
      look.locked(look.buf, off),
      look.waiting(look.buf, off),
      ...Array.from({ length: look.columns }, (_, k) => +look.mayDispatch(look.buf, off, k)),
    ]);
  const n = look.expand(s, 0, 0);
  for (let i = 0; i < n; i++) {
    const a = look.column(0, i);
    const off = look.offset(0, a);
    describe(a, -1, off);
    const m = look.expand(look.buf, off, 1);
    for (let j = 0; j < m; j++) {
      const b = look.column(1, j);
      describe(a, b, look.offset(1, b));
    }
  }
  return out;
}

/** 从开局按子流随机走 `steps` 个合法发车（组首列），返回局面。 */
function walk(core: RuleCore, seed: number, steps: number): Uint8Array {
  const rng = new SplitMix64(BigInt(seed) ^ 0x51n);
  let s = core.initial();
  for (let t = 0; t < steps && !core.isWin(s, 0); t++) {
    const legal = Array.from({ length: core.columns }, (_, k) => k).filter(
      (k) => core.isGroupLead(s, 0, k) && core.canDispatch(s, 0, k),
    );
    if (legal.length === 0) break;
    s = core.dispatch(s, legal[rng.below(legal.length)] as number) as Uint8Array;
  }
  return s;
}

describe("no peeking with mechanisms (P2-6, P2-7)", () => {
  test("π and the visible key ignore hidden colours and the gates of cars the player cannot see", () => {
    let checked = 0;
    for (let seed = 1; seed <= 120; seed++) {
      const lv = sprinkleMechanisms(medium(seed), seed);
      const core = coreFor(boardOf(lv));
      const s = walk(core, seed, seed % 7);
      if (core.isWin(s, 0) || !hasLegal(core, s, 0)) continue;
      // 看不见的车位：位置 0、1 上隐藏的车与位置 ≥ 2 的车；双车两辆不动（同伴位置是可见信息的一部分）。
      const slots: [number, number][] = [];
      lv.columns.forEach((c, k) => {
        const ptr = core.pointer(s, 0, k);
        for (let i = ptr; i < c.length; i++)
          if ((i >= ptr + 2 || core.isHidden(s, 0, k, i - ptr)) && (c[i] as CarSpec).pair === undefined)
            slots.push([k, i]);
      });
      const rng = new SplitMix64(BigInt(seed) ^ 0x77n);
      const columns: Mutable<CarSpec>[][] = lv.columns.map((c) => c.map((car) => ({ ...car })));
      for (let i = slots.length - 1; i > 0; i--) {
        const j = rng.below(i + 1);
        const [k1, i1] = slots[i] as [number, number];
        const [k2, i2] = slots[j] as [number, number];
        const a = (columns[k1] as Mutable<CarSpec>[])[i1] as Mutable<CarSpec>;
        const b = (columns[k2] as Mutable<CarSpec>[])[i2] as Mutable<CarSpec>;
        [a.color, b.color] = [b.color, a.color];
        [a.seats, b.seats] = [b.seats, a.seats];
      }
      // 各列位置 ≥ 2、遮挡区间外的车整辆（连同机制）在本列内重排：双车同伴的位置变了，但仍不可见。成环的重排不用。
      columns.forEach((c, k) => {
        const ptr = core.pointer(s, 0, k);
        const fixed = new Set<number>();
        c.forEach((car, i) => {
          for (let d = 0; d < (car.tunnel ?? 0); d++) fixed.add(i + d);
        });
        const free = Array.from({ length: c.length }, (_, i) => i).filter((i) => i >= ptr + 2 && !fixed.has(i));
        const before = c.slice();
        const order = free.slice();
        for (let i = order.length - 1; i > 0; i--) {
          const j = rng.below(i + 1);
          [order[i], order[j]] = [order[j] as number, order[i] as number];
        }
        free.forEach((at, i) => {
          c[at] = before[order[i] as number] as Mutable<CarSpec>;
        });
        if (pairCycle(columns).length > 0) c.splice(0, c.length, ...before);
      });
      // 位置 ≥ 2 的冰冻：去掉，或改成永不解冻；遮挡区间外的普通车随机加上永不解冻的冰冻。
      const total = columns.reduce((n, c) => n + c.length, 0);
      columns.forEach((c, k) => {
        const ptr = core.pointer(s, 0, k);
        const covered = new Set<number>();
        c.forEach((car, i) => {
          for (let d = 0; d < (car.tunnel ?? 0); d++) covered.add(i + d);
        });
        for (let i = ptr + 2; i < c.length; i++) {
          const car = c[i] as Mutable<CarSpec>;
          if (car.freeze !== undefined) {
            if (rng.below(2) === 0) delete car.freeze;
            else car.freeze = total;
          } else if (!covered.has(i) && car.pair === undefined && car.mystery === undefined && car.tunnel === undefined)
            if (rng.below(3) === 0) car.freeze = total;
        }
      });
      const other = coreFor(boardOf({ ...lv, columns }));
      const key = (c: RuleCore) => {
        const out = new Uint8Array(c.visibleWidth);
        c.visibleKey(s, 0, out, 0);
        return Array.from(out);
      };
      expect(key(other), `seed ${seed}`).toEqual(key(core));
      expect(leaves(new VisibleLookahead(other), s), `seed ${seed}`).toEqual(leaves(new VisibleLookahead(core), s));
      for (const model of [L1_MODEL, L2_MODEL]) {
        const mean = meanSeatsOf(core);
        expect(piAt(other, new PolicyCache(model, mean), s), `seed ${seed}`).toEqual(
          piAt(core, new PolicyCache(model, mean), s),
        );
      }
      checked++;
    }
    expect(checked).toBeGreaterThan(60);
  });
});

describe("L3 determinization", () => {
  test("a determinization keeps the fleet multiset and every column length, and only moves cars the player cannot see", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const lv = seed % 2 === 0 ? sprinkleMechanisms(medium(seed), seed) : medium(seed);
      const board = boardOf(lv);
      const core = coreFor(board);
      const s = walk(core, seed, seed % 5);
      const { colors, seats } = determinize(core, s, new Mulberry32(seed));
      const cars = (cs: readonly Uint8Array[], ss: readonly Uint8Array[]) =>
        cs.flatMap((c, k) => Array.from(c, (x, i) => `${x}:${(ss[k] as Uint8Array)[i]}`)).sort();
      expect(cars(colors, seats)).toEqual(cars(board.carColor, board.carSeats));
      colors.forEach((c, k) => {
        expect(c.length).toBe((board.carColor[k] as Uint8Array).length);
        const ptr = core.pointer(s, 0, k);
        for (let i = 0; i < Math.min(c.length, ptr + 2); i++) {
          if (i >= ptr && core.isHidden(s, 0, k, i - ptr)) continue;
          expect(c[i]).toBe((board.carColor[k] as Uint8Array)[i]);
          expect((seats[k] as Uint8Array)[i]).toBe((board.carSeats[k] as Uint8Array)[i]);
        }
      });
    }
  });

  test("L3 and L3ᶠ share the sub-streams: with nothing hidden they play identical games; both are deterministic", () => {
    // Every column has at most two cars: no car is ever at position ≥ 2, so determinization changes nothing.
    const shallow = level(["abc", "cab", "bca"], [["a3", "b1"], ["b2", "c2"], ["c1"]]);
    const board = boardOf(shallow);
    const seeds = gameSeeds(9n, "deep", 6);
    const options = { budget: 8, ucb: DEEP_DEFAULTS.ucb };
    const cache = () => new PolicyCache(L2_MODEL, meanSeatsOf(coreFor(board)));
    const l3 = playDeep(board, cache(), seeds, 0, 6, false, options);
    const full = playDeep(board, cache(), seeds, 0, 6, true, options);
    expect(full).toEqual(l3);
    const deep = boardOf(medium(4));
    const deepSeeds = gameSeeds(4n, "deep", 4);
    const deepCache = () => new PolicyCache(L2_MODEL, meanSeatsOf(coreFor(deep)));
    expect(playDeep(deep, deepCache(), deepSeeds, 0, 4, false, options)).toEqual(
      playDeep(deep, deepCache(), deepSeeds, 0, 4, false, options),
    );
  });
});

describe("deterministic exp and ln", () => {
  test("they agree with Math to ~1e-14 over the ranges the players use", () => {
    for (let x = -60; x <= 0; x += 0.37) expect(detExp(x) / Math.exp(x)).toBeCloseTo(1, 13);
    expect(detExp(0)).toBe(1);
    expect(detExp(-800)).toBe(0);
    for (const x of [1, 2, 3, 7, 64, 100, 1e6, 0.25]) expect(detLn(x)).toBeCloseTo(Math.log(x), 13);
    expect(() => detLn(0)).toThrow();
  });
});
