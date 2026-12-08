// cue 流的确定性与一致性（B2-0018 §9 T2、T3）：同一输入记录两次、不同帧切分 cue 相等；cue 与规则、宿主事件一致；
// 车位与可见性；① 段内的顺序符合约定 3。
import { describe, expect, test } from "vitest";
import {
  CUE_KINDS,
  type Cue,
  type CueKind,
  DEFAULT_LAYOUT,
  type Game,
  Game as GameClass,
  visibleToPlayer,
} from "../../src/shared/index.ts";
import { solvableLevels } from "./player/support/levels.ts";
import {
  type Action,
  cueLine,
  drive,
  finish,
  GOLDEN_PLAN,
  type InputRecord,
  randomScript,
  replay,
  walk,
} from "./support/cue-drive.ts";
import { level, randomLevel, sprinkleMechanisms } from "./support/levels.ts";

const OPTIONS = { plan: GOLDEN_PLAN, layout: DEFAULT_LAYOUT };

interface Run {
  readonly name: string;
  readonly lv: Parameters<typeof walk>[0];
  readonly record: InputRecord[];
  readonly steps: number;
  readonly cues: Cue[];
}

/** 驱动一次并记录输入、步数与全部 cue。 */
function run(name: string, lv: Run["lv"], actions: readonly Action[]): Run {
  const game = new GameClass(lv, OPTIONS);
  const { record } = drive(game, actions);
  finish(game);
  return { name, lv, record, steps: game.stepCount, cues: game.drainCues() };
}

const FULL = level(["a", "b", "c", "d", "e", "g", "f"], [["a1", "b1", "c1", "d1", "e1", "f1", "g1"]]);
const tapN = (n: number, col = 0): Action[] => Array.from({ length: n }, () => ({ k: "tap", col }));

/** 一组各有侧重的运行：见证加道具、卡住与复活、带机制的随机关。 */
function runs(): Run[] {
  const out: Run[] = [];
  solvableLevels(3).forEach((lv, i) => {
    const taps = lv.witness.map((col): Action => ({ k: "tap", col }));
    out.push(
      run(`witness ${i}`, lv, [...taps.slice(0, 2), { k: "pick", exit: "choose" }, { k: "sixth" }, ...taps.slice(2)]),
    );
  });
  out.push(run("stuck revive", FULL, [...tapN(5), { k: "revive" }, ...tapN(2)]));
  const art = ["aabb", "bbaa"];
  out.push(
    run(
      "freeze",
      level(art, [
        ["a2", "a2"],
        ["b2f2", "b2"],
      ]),
      [{ k: "try", id: "1-0" }, ...tapN(2), ...tapN(2, 1)],
    ),
    run("tunnel", level(art, [["a2", "b2t2", "a2", "b2"]]), tapN(4)),
    run(
      "pair",
      level(art, [
        ["a2px", "a2"],
        ["b2", "b2px"],
      ]),
      [{ k: "try", id: "0-0" }, { k: "tap", col: 1 }, ...tapN(2), { k: "tap", col: 1 }],
    ),
    run("refusals", FULL, [
      ...tapN(5),
      { k: "try", id: "0-5" },
      { k: "raw", input: { k: "tool", tool: "pick" } },
      { k: "raw", input: { k: "tool", tool: "sixth" } },
      { k: "raw", input: { k: "tool", tool: "sixth" } },
    ]),
  );
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const lv = sprinkleMechanisms(
      randomLevel(seed * 7, { w: [3, 5], h: [3, 5], colors: [2, 3], columns: [3, 4], maxSeats: 3, maxCars: 9 }),
      seed,
    );
    out.push(
      run(
        `random ${seed}`,
        lv,
        randomScript(
          seed,
          lv.columns.map((c) => c.length),
          80,
        ),
      ),
    );
  }
  return out;
}

const ALL = runs();

describe("cue determinism (T2)", () => {
  test("the same input record twice gives the same cues", () => {
    for (const r of ALL) {
      const again = new GameClass(r.lv, OPTIONS);
      for (let step = 1; step <= r.steps; step++) {
        for (const entry of r.record) if (entry.step === step) again.send(entry.input);
        again.step();
      }
      expect(again.drainCues().map(cueLine), r.name).toEqual(r.cues.map(cueLine));
    }
  });

  test("any frame split of the same record gives the same cues", () => {
    for (const r of ALL)
      for (const frame of [1, 2, 15]) {
        expect(replay(r.lv, r.record, r.steps, frame, OPTIONS).map(cueLine), `${r.name} frame ${frame}`).toEqual(
          r.cues.map(cueLine),
        );
      }
  });

  test("the runs exercise the mechanisms, the tools and the end states", () => {
    const seen = new Set(ALL.flatMap((r) => r.cues.map((c) => c.kind)));
    const missing = CUE_KINDS.filter((kind) => !seen.has(kind));
    // 重新开始、复活放弃与失败由金样本覆盖。
    expect(missing).toEqual(["level.restarted", "revive.declined", "level.failed"]);
  });
});

/** ① 段（呈现与归还）产生的 kind，按 §3 表的序。 */
const PRESENTATION: readonly CueKind[] = [
  "column.settled",
  "car.arrived",
  "bead.lifted",
  "bead.boarded",
  "car.full",
  "dock.released",
  "sixth.opened",
];

describe("cues agree with the rules (T3)", () => {
  /** 逐步检查一次运行。 */
  function check(r: Run): Game {
    let free = -1;
    let open = -1;
    const arrived = new Map<string, number>();
    const full = new Map<string, number>();
    const released = new Map<string, number>();
    const boarded = new Map<string, number>();
    const game = walk(r.lv, r.record, r.steps, OPTIONS, (g, cues, events) => {
      const ids = (cue: Cue): string[] => {
        const found: string[] = [];
        const fields = cue as unknown as Record<string, unknown>;
        if (typeof fields.carId === "string") found.push(fields.carId);
        if (typeof fields.partnerId === "string") found.push(fields.partnerId);
        if (Array.isArray(fields.carIds)) found.push(...(fields.carIds as string[]));
        return found;
      };
      // tap.accepted 的投影是 car_dispatched。
      expect(
        cues.flatMap((c) => (c.kind === "tap.accepted" ? [{ car_ids: c.carIds, dispatched: c.dispatched }] : [])),
        r.name,
      ).toEqual(
        events.flatMap((e) =>
          e.name === "car_dispatched" ? [{ car_ids: e.data.car_ids, dispatched: e.data.dispatched }] : [],
        ),
      );
      // ① 段：呈现类 cue 排在最前，且按（kind 序，对象键）排好。
      const index = cues.findIndex((c) => !PRESENTATION.includes(c.kind));
      const head = index < 0 ? cues : cues.slice(0, index);
      for (const c of index < 0 ? [] : cues.slice(index)) expect(PRESENTATION, r.name).not.toContain(c.kind);
      const order = g.session.carIds();
      const key = (c: Cue): number => {
        if (c.kind === "column.settled") return c.col;
        if ("carId" in c) return order.indexOf(c.carId);
        return 0;
      };
      for (let i = 1; i < head.length; i++) {
        const a = head[i - 1] as Cue;
        const b = head[i] as Cue;
        const ka = PRESENTATION.indexOf(a.kind);
        const kb = PRESENTATION.indexOf(b.kind);
        expect(ka < kb || (ka === kb && key(a) <= key(b)), `${r.name}: ${cueLine(a)} before ${cueLine(b)}`).toBe(true);
      }
      // dock.free 与车位一致：有变化才发，发出的值就是此刻的值。
      const now = { free: g.session.freeDocks().length, open: g.session.open.filter(Boolean).length };
      const dock = cues.filter((c) => c.kind === "dock.free");
      if (now.free !== free || now.open !== open) {
        if (free >= 0) expect(dock, r.name).toHaveLength(1);
        if (dock[0] !== undefined) expect(dock[0]).toMatchObject(now);
      } else expect(dock, r.name).toHaveLength(0);
      free = now.free;
      open = now.open;
      // cue 里出现的车此刻都看得见玩家（不出现剪影和被遮的车）。
      for (const c of cues)
        for (const id of ids(c)) expect(visibleToPlayer(g.session, id), `${r.name}: ${cueLine(c)}`).toBe(true);
      for (const c of cues) {
        if (c.kind === "car.arrived") arrived.set(c.carId, (arrived.get(c.carId) ?? 0) + 1);
        if (c.kind === "car.full") full.set(c.carId, (full.get(c.carId) ?? 0) + 1);
        if (c.kind === "dock.released") released.set(c.carId, (released.get(c.carId) ?? 0) + 1);
        if (c.kind === "bead.boarded") boarded.set(c.carId, (boarded.get(c.carId) ?? 0) + c.count);
      }
    });
    for (const id of game.session.carIds()) {
      const car = game.session.car(id);
      expect(boarded.get(id) ?? 0, `${r.name} ${id}`).toBe(game.presenter.boarded.get(id) ?? 0);
      expect(arrived.get(id) ?? 0).toBeLessThanOrEqual(1);
      expect(full.get(id) ?? 0).toBe((game.presenter.boarded.get(id) ?? 0) === car.seats ? 1 : 0);
      expect(released.get(id) ?? 0).toBe(car.phase === "departed" ? 1 : 0);
      if (car.phase === "departed") {
        expect(arrived.get(id)).toBe(1);
        expect(boarded.get(id)).toBe(car.seats);
      }
    }
    return game;
  }

  test("every run: projection, section order, docks, visibility and per-car counts hold", () => {
    for (const r of ALL) check(r);
  });

  test("a won level: every car arrives, fills and releases its dock exactly once; boarded counts sum to the seats", () => {
    let won = 0;
    for (const r of ALL) {
      const game = check(r);
      if (game.state !== "won") continue;
      won += 1;
      for (const id of game.session.carIds()) {
        const of = (kind: CueKind) => r.cues.filter((c) => c.kind === kind && "carId" in c && c.carId === id).length;
        expect(of("car.arrived")).toBe(1);
        expect(of("car.full")).toBe(1);
        expect(of("dock.released")).toBe(1);
        const sum = r.cues.reduce((n, c) => (c.kind === "bead.boarded" && c.carId === id ? n + c.count : n), 0);
        expect(sum).toBe(game.session.car(id).seats);
      }
      expect(r.cues.filter((c) => c.kind === "level.won")).toHaveLength(1);
    }
    expect(won).toBeGreaterThan(2);
  });

  test("every cue kind has an order entry and a unique place in the table", () => {
    expect(new Set(CUE_KINDS).size).toBe(CUE_KINDS.length);
  });
});
