// The tick-by-tick interface of the shared rules: `createRun` / `step` are the rules, `simulate` is a loop over them.
import { describe, expect, test } from "vitest";
import { createRun, type RunState, refusal, simulate, step } from "../../src/shared/index.ts";
import { generated } from "./player/support/levels.ts";

const first = () => (generated()[0] as ReturnType<typeof generated>[number]).level;

function stepWith(run: RunState, witness: { tick: number; column: number }[]): void {
  while (run.outcome === null) step(run, witness[0]?.tick === run.tick ? (witness.shift()?.column ?? null) : null);
}

describe("createRun / step", () => {
  test("a fresh run is at tick 0, with every car in its column and nothing moved", () => {
    const level = first();
    const run = createRun(level);
    expect(run).toMatchObject({ tick: 0, next: 0, dock: [], waiting: [], inputs: [], outcome: null });
    expect(run.columns).toEqual(level.columns);
    expect(run.columns[0]).not.toBe(level.columns[0]);
  });

  test("stepping the witness wins exactly as simulate says, recording exactly the witness", () => {
    for (const { level } of generated()) {
      const run = createRun(level);
      stepWith(run, [...level.witness]);
      expect(run.outcome).toEqual(simulate(level, level.witness));
      expect(run.outcome?.status).toBe("won");
      expect(run.inputs).toEqual(level.witness);
    }
  });

  test("a run is plain data: it survives a JSON round trip mid-run and then finishes identically", () => {
    const level = first();
    const whole = createRun(level);
    stepWith(whole, [...level.witness]);
    const half = createRun(level);
    const witness = [...level.witness];
    while (half.tick < 5) step(half, witness[0]?.tick === half.tick ? (witness.shift()?.column ?? null) : null);
    const revived = JSON.parse(JSON.stringify(half)) as RunState;
    stepWith(revived, witness);
    expect(revived).toEqual(whole);
  });

  test("refuses an input that is not a move, naming why, and records nothing", () => {
    const level = first();
    const run = createRun(level);
    expect(refusal(run, 99)).toBe("no_column");
    expect(() => step(run, 99)).toThrow(/no_column/);
    expect(run.inputs).toEqual([]);
    expect(run.tick).toBe(0);
  });

  test("an ended run cannot be stepped", () => {
    const run = createRun(first());
    stepWith(run, []);
    expect(run.outcome).toMatchObject({ status: "lost" });
    expect(() => step(run, null)).toThrow(/ended/);
  });

  test("the event says what the tick did", () => {
    const level = first();
    const run = createRun(level);
    const witness = level.witness[0] as { tick: number; column: number };
    while (run.tick < witness.tick) step(run, null);
    const event = step(run, witness.column);
    expect(event.tick).toBe(witness.tick);
    expect(event.dispatched).toEqual({ column: witness.column, car: level.columns[witness.column]?.[0] });
  });
});
