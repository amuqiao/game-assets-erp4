// The simplified rules (ADR-0030): whole ticks, one bead per tick, the dock and the waiting room.
import { expect, test } from "vitest";
import {
  LEVEL_FORMAT,
  type LevelInput,
  parseLevel,
  simulate,
  type TestLevel,
  tickLimit,
} from "../../src/shared/index.ts";

// Beads 1 2 1; a red car with 2 seats in column 0, a blue car with 1 seat in column 1.
const level = (patch: Partial<TestLevel> = {}): TestLevel => ({
  format: LEVEL_FORMAT,
  seed: 0,
  width: 3,
  height: 1,
  grid: ["121"],
  dock: 2,
  waiting: 1,
  columns: [[{ color: 1, seats: 2 }], [{ color: 2, seats: 1 }]],
  witness: [],
  ...patch,
});
const at = (tick: number, column: number): LevelInput => ({ tick, column });

test("a win: the blue bead waits one tick for its car, then boards", () => {
  // tick 0 red car in, bead 1 boards; tick 1 blue car in, bead 2 boards; tick 2 bead 1 boards the red car.
  expect(simulate(level(), [at(0, 0), at(1, 1)])).toEqual({ status: "won", ticks: 3, peakDock: 2, peakWaiting: 0 });
});

test("a waiting bead boards before the next conveyor bead once its car arrives", () => {
  // Red car first at tick 0 (bead 1 boards), bead 2 waits at tick 1; blue car at tick 2 takes the waiting bead on
  // that tick, so the last red bead boards on tick 3.
  expect(simulate(level(), [at(0, 0), at(2, 1)])).toEqual({ status: "won", ticks: 4, peakDock: 2, peakWaiting: 1 });
});

test("more beads waiting than the room is a loss, at the tick the bead is turned away", () => {
  expect(simulate(level({ waiting: 0 }), [at(1, 1)])).toEqual({ status: "lost", reason: "overflow", ticks: 1 });
});

test("running out of ticks is a timeout loss at the limit", () => {
  const limit = tickLimit(3);
  expect(simulate(level(), [at(0, 0)])).toEqual({ status: "lost", reason: "timeout", ticks: limit });
  expect(limit).toBe(28);
});

test("an input that cannot be applied makes the run invalid, and says why", () => {
  expect(simulate(level({ dock: 1 }), [at(0, 0), at(1, 1)])).toEqual({
    status: "invalid",
    reason: "dock_full",
    tick: 1,
  });
  expect(simulate(level(), [at(0, 1), at(1, 1)])).toEqual({ status: "invalid", reason: "column_empty", tick: 1 });
  expect(simulate(level(), [at(0, 7)])).toEqual({ status: "invalid", reason: "no_column", tick: 0 });
  expect(simulate(level(), [at(2, 0), at(2, 1)])).toEqual({ status: "invalid", reason: "order", tick: 2 });
  expect(simulate(level(), [at(-1, 0)])).toEqual({ status: "invalid", reason: "order", tick: -1 });
  expect(simulate(level(), [at(28, 0)])).toEqual({ status: "invalid", reason: "order", tick: 28 });
});

test("the outcome depends only on the inputs by tick: the same inputs always give the same result", () => {
  const inputs = [at(0, 0), at(2, 1)];
  expect(simulate(level(), inputs)).toEqual(simulate(level(), [...inputs]));
});

test("a full car leaves the dock at once, freeing its place", () => {
  // dock 1: the red car (2 seats) fills at tick 1 and leaves; the blue car can then be dispatched at tick 2.
  const run = simulate(
    level({
      dock: 1,
      grid: ["111"],
      columns: [
        [
          { color: 1, seats: 2 },
          { color: 1, seats: 1 },
        ],
      ],
    }),
    [at(0, 0), at(2, 0)],
  );
  expect(run).toMatchObject({ status: "won", ticks: 3 });
});

test("parseLevel reads a level only when its witness wins", () => {
  const good = level({ witness: [at(0, 0), at(1, 1)] });
  expect(parseLevel(JSON.parse(JSON.stringify(good)))).toMatchObject({ ok: true, outcome: { ticks: 3 } });
  const bad = parseLevel({ ...good, witness: [at(0, 0)] });
  expect(bad).toEqual({ ok: false, problems: ["获胜见证无效：到时限仍未通关"] });
});

test("parseLevel lists every structural problem at once", () => {
  const result = parseLevel({ ...level(), format: "x", dock: 0, grid: ["12", "1"], extra: 1 });
  if (result.ok) throw new Error("expected problems");
  expect(result.problems).toEqual(["未知字段 extra"]);
  const { witness, ...withoutWitness } = level();
  void witness;
  const second = parseLevel({ ...withoutWitness, format: "x", dock: 0, grid: ["12", "1"], witness: "no" });
  if (second.ok) throw new Error("expected problems");
  expect(second.problems).toEqual([
    "format 应为 bead-bus-test-level@0",
    "dock 应为 1–16 的整数",
    "第 2 行长度 1，应为 2",
    "grid 与 width、height 不一致",
    "witness 应为数组",
  ]);
});

test("parseLevel refuses cars whose seats do not add up to the beads of their colour", () => {
  const result = parseLevel({ ...level(), columns: [[{ color: 1, seats: 3 }], [{ color: 2, seats: 1 }]] });
  expect(result).toEqual({ ok: false, problems: ["红色：车座位共 3，珠子 2，应相等"] });
});
