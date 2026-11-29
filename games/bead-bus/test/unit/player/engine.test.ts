// The adapter's tick engine against the server's conformance vectors (ADR-0028 §3): every run vector is recomputed with
// the player's own `replay` (not with `simulate`), from the vectors after a JSON round trip, and must give exactly the
// outcome the server's shared rules produced.
import { describe, expect, test } from "vitest";
import { Run, replay } from "../../../player/src/run.ts";
import { simulate } from "../../../src/shared/index.ts";
import { generated, levelOf, vectors } from "./support/levels.ts";

describe("conformance vectors", () => {
  for (const run of vectors.runs)
    test(`the player engine reproduces the server outcome: ${run.name}`, () => {
      expect(replay(levelOf(run), run.inputs)).toEqual(run.expected);
    });

  test("the vectors cover every kind of ending, not only wins", () => {
    const kinds = new Set(
      vectors.runs.map((run) => `${run.expected.status}:${"reason" in run.expected ? run.expected.reason : ""}`),
    );
    expect([...kinds].sort()).toEqual(
      [
        "invalid:column_empty",
        "invalid:dock_full",
        "invalid:no_column",
        "invalid:order",
        "lost:overflow",
        "lost:timeout",
        "won:",
      ].sort(),
    );
  });

  test("a won vector's peaks come out of the player engine too", () => {
    for (const run of vectors.runs.filter((entry) => entry.expected.status === "won"))
      expect(replay(levelOf(run), run.inputs)).toMatchObject({
        peakDock: expect.any(Number),
        peakWaiting: expect.any(Number),
      });
  });
});

describe("the engine against simulate on inputs the server never produced", () => {
  test("a witness with one input dropped, or delayed by a tick, ends the same way in both", () => {
    for (const { level } of generated()) {
      const variants = [
        level.witness.slice(1),
        level.witness.map((input, i) => (i === 0 ? { ...input, tick: input.tick + 1 } : input)),
        level.witness.map((input) => ({ ...input, tick: input.tick + 3 })),
      ];
      for (const inputs of variants) expect(replay(level, inputs)).toEqual(simulate(level, inputs));
    }
  });
});

describe("Run", () => {
  test("refuses an input that is not a move, naming why, and never records it", () => {
    const { level } = generated()[0] as ReturnType<typeof generated>[number];
    const run = new Run(level);
    expect(run.refusal(99)).toBe("no_column");
    expect(() => run.step(99)).toThrow(/no_column/);
    expect(run.inputs).toEqual([]);
    expect(run.tick).toBe(0);
  });

  test("stepping a run to its end with the witness records exactly the witness", () => {
    const { level } = generated()[0] as ReturnType<typeof generated>[number];
    const run = new Run(level);
    const witness = [...level.witness];
    while (run.outcome === null) run.step(witness[0]?.tick === run.tick ? (witness.shift()?.column ?? null) : null);
    expect(run.outcome.status).toBe("won");
    expect(run.inputs).toEqual(level.witness);
    expect(() => run.step(null)).toThrow(/ended/);
  });
});
