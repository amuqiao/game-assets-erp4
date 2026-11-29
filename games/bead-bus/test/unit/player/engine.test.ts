// The adapter against the server's conformance vectors (ADR-0028 §3). The rules are shared (`createRun`/`step`), so
// what is left to prove is the adapter: the vectors are played through `Session` as taps and frames, the way the page
// plays them, and must give exactly the outcome the server's rules produced. Vectors the server marks `invalid`
// describe inputs that are not moves: the adapter must refuse those taps with the same reason (or, for `order`, can
// never produce them).
import { describe, expect, test } from "vitest";
import { Session, type TapResult } from "../../../player/src/session.ts";
import { type LevelInput, simulate, type TestLevel } from "../../../src/shared/index.ts";
import { generated, levelOf, vectors } from "./support/levels.ts";

const TPS = 1000;

/**
 * Plays `inputs` as the page would: taps at their ticks, one tick per 1 ms frame. Returns the session, or the first
 * refused tap with the tick it was made at.
 */
function play(
  level: TestLevel,
  inputs: readonly LevelInput[],
): { session: Session; refused: { tick: number; why: TapResult } | null } {
  const session = new Session(level);
  session.start();
  let nextInput = 0;
  while (session.outcome === null) {
    const input = inputs[nextInput];
    if (input !== undefined && input.tick === session.run.tick) {
      const why = session.tap(input.column);
      if (why !== "queued") return { session, refused: { tick: input.tick, why } };
      nextInput += 1;
    }
    session.frame(1, TPS);
  }
  return { session, refused: null };
}

describe("conformance vectors through the adapter", () => {
  for (const vector of vectors.runs)
    test(`the adapter reproduces the server outcome: ${vector.name}`, () => {
      const level = levelOf(vector);
      const expected = vector.expected;
      if (expected.status === "invalid" && expected.reason === "order") {
        // Ticks that go backwards or repeat cannot be tapped: one tap per tick, the clock only moves forward.
        expect(simulate(level, vector.inputs)).toEqual(expected);
        return;
      }
      const { session, refused } = play(level, vector.inputs);
      if (expected.status === "invalid") {
        expect(refused).toEqual({ tick: expected.tick, why: expected.reason });
        expect(session.run.inputs).toEqual(vector.inputs.slice(0, session.run.inputs.length));
      } else {
        expect(refused).toBeNull();
        expect(session.outcome).toEqual(expected);
        expect(session.run.inputs).toEqual(vector.inputs.filter((input) => input.tick < expected.ticks));
      }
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
});

describe("the input sequence the adapter records is the one simulate replays", () => {
  test("a witness, and variants of it the server never produced, end the same way in both", () => {
    for (const { level } of generated()) {
      const variants = [
        level.witness,
        level.witness.slice(1),
        level.witness.map((input, i) => (i === 0 ? { ...input, tick: input.tick + 1 } : input)),
        level.witness.map((input) => ({ ...input, tick: input.tick + 3 })),
      ];
      for (const inputs of variants) {
        const { session, refused } = play(level, inputs);
        const expected = simulate(level, inputs);
        if (refused !== null) expect(expected).toMatchObject({ status: "invalid", tick: refused.tick });
        else {
          expect(session.outcome).toEqual(expected);
          expect(simulate(level, session.run.inputs)).toEqual(session.outcome);
        }
      }
    }
  });

  test("taps made at arbitrary moments (any frame length) record inputs that simulate confirms", () => {
    for (const { level } of generated())
      for (const frameMs of [7, 16, 33, 100]) {
        const session = new Session(level);
        session.start();
        let frames = 0;
        while (session.outcome === null) {
          session.tap((frames * 5 + frameMs) % level.columns.length);
          session.frame(frameMs);
          frames += 1;
        }
        expect(simulate(level, session.run.inputs)).toEqual(session.outcome);
      }
  });
});
