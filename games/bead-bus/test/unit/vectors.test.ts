// Conformance vectors (ADR-0028 §3): plain JSON, stable, and consistent with the rules they describe — the form the
// player side recomputes.
import { expect, test } from "vitest";
import {
  buildVectors,
  mulberry32,
  parseLevel,
  pixelize,
  SEED_LIMIT,
  simulate,
  type TestLevel,
} from "../../src/shared/index.ts";

const vectors = buildVectors();

test("the vectors are stable across calls and survive a JSON round trip unchanged", () => {
  expect(JSON.stringify(buildVectors())).toBe(JSON.stringify(vectors));
  expect(JSON.parse(JSON.stringify(vectors))).toEqual(vectors);
});

test("random vectors are the generator's values as exact integers, and pinned", () => {
  expect(vectors.random.map((v) => v.seed)).toEqual([0, 1, 2 ** 31, SEED_LIMIT - 1]);
  for (const vector of vectors.random) {
    const next = mulberry32(vector.seed);
    expect(vector.values).toEqual(vector.values.map(() => next() * SEED_LIMIT));
    for (const value of vector.values) expect(Number.isInteger(value)).toBe(true);
  }
  // A golden value (the reference implementation gives 0.62707394 for seed 1): if mulberry32 ever changes, every stored seed would mean something else.
  expect(vectors.random[1]?.values[0]).toBe(2_693_262_067);
});

test("pixelize vectors recompute from their own RGBA hex", () => {
  expect(vectors.pixelize).toHaveLength(3);
  for (const vector of vectors.pixelize) {
    const data = Uint8Array.from(vector.rgba.match(/../g) ?? [], (h) => Number.parseInt(h, 16));
    expect(pixelize({ width: vector.width, height: vector.height, data }, vector.out.width, vector.out.height)).toEqual(
      vector.grid,
    );
    expect(vector.grid).toHaveLength(vector.out.height);
  }
  // The transparent corner and the near-white pixel are empty cells.
  expect(vectors.pixelize[0]?.grid[0]?.slice(0, 2)).toBe("..");
  expect(vectors.pixelize[0]?.grid[7]?.at(-1)).toBe(".");
});

test("run vectors cover a win, each loss, and each way an input can be refused; generated levels also parse", () => {
  const byName = new Map(vectors.runs.map((r) => [r.name, r]));
  expect(byName.get("win with a waiting bead")?.expected).toMatchObject({ status: "won" });
  expect(byName.get("overflow")?.expected).toMatchObject({ status: "lost", reason: "overflow" });
  expect(byName.get("timeout")?.expected).toMatchObject({ status: "lost", reason: "timeout" });
  expect(
    vectors.runs
      .filter((r) => r.expected.status === "invalid")
      .map((r) => (r.expected as { reason: string }).reason)
      .sort(),
  ).toEqual(["column_empty", "dock_full", "no_column", "order"]);
  for (const run of vectors.runs) {
    const level = JSON.parse(run.level) as TestLevel;
    expect(simulate(level, run.inputs), run.name).toEqual(run.expected);
    if (run.name.startsWith("generated")) {
      expect(run.expected.status).toBe("won");
      expect(parseLevel(level).ok, run.name).toBe(true);
    }
  }
});
