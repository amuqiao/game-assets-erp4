// level.make and levels.make (ADR-0030): determinism, solvability of every produced level, and the thread-pool search
// giving byte-identical results however many batches run at once.
import { GameFailure } from "@erp4/sdk";
import { expect, test } from "vitest";
import { levelsExporter, makeLevel, makeLevels } from "../../module.ts";
import { assessImage, evaluateBatchTask, readLevel, searchLevels } from "../../src/server/index.ts";
import type { BatchInput, BatchOutput } from "../../src/server/search-task.ts";
import { evaluateBatch } from "../../src/server/search-task.ts";
import { INITIAL_ROWS, levelRowAt } from "../../src/shared/index.ts";
import { artworkInput, bandsImage, runLeaf, scrambledCompute } from "./support/fixtures.ts";
import { randomGrid } from "./support/grids.ts";

void levelsExporter;
const artGrid = (side: number, colors: number) => {
  const grid = assessImage("e", bandsImage(96, colors), side).grid;
  if (grid === null) throw new Error("fixture grid");
  return grid;
};

const make = (
  artwork: ReturnType<typeof artworkInput>,
  params: Record<string, unknown>,
  compute = scrambledCompute(),
) => runLeaf(makeLevel, params, { inputs: { artwork: [artwork] }, compute, seed: 4242 });

const bytesOf = (output: Awaited<ReturnType<typeof make>>) =>
  JSON.stringify(output.items.map((i) => [i.attributes, [...i.content.bytes], i.content.media_type]));

test("level.make produces ranked, solvable levels for the curve row of its position", async () => {
  const artwork = artworkInput(artGrid(8, 4));
  const output = await make(artwork, { position: 1, seed: 7, candidates: 16, count: 3 });
  expect(output.items.length).toBeGreaterThan(0);
  expect(output.items.length).toBeLessThanOrEqual(3);
  output.items.forEach((item, i) => {
    const parsed = readLevel(item.content.bytes);
    expect(parsed.ok, "the witness wins").toBe(true);
    expect(item.attributes).toMatchObject({ curve_key: "p1", rank: i + 1, width: 8, height: 8 });
    expect(item.content.media_type).toBe("application/json");
  });
  const docks = output.items.map((i) => i.attributes.peak_dock as number);
  expect(docks).toEqual([...docks].sort((a, b) => b - a));
});

test("the same parameters give the same bytes; another seed gives other levels", async () => {
  const artwork = artworkInput(artGrid(8, 4));
  const params = { position: 1, seed: 7, candidates: 16, count: 3 };
  expect(bytesOf(await make(artwork, params))).toBe(bytesOf(await make(artwork, params)));
  expect(bytesOf(await make(artwork, { ...params, seed: 8 }))).not.toBe(bytesOf(await make(artwork, params)));
});

test("a missing seed is the job's own seed (ctx.seed())", async () => {
  const artwork = artworkInput(artGrid(8, 4));
  const fromJob = await make(artwork, { position: 1, candidates: 8, count: 2 });
  const explicit = await make(artwork, { position: 1, seed: 4242, candidates: 8, count: 2 });
  expect(bytesOf(fromJob)).toBe(bytesOf(explicit));
});

test("parallel 1 and parallel 4 give byte-identical results, in every position and budget", async () => {
  const cases = [
    { side: 8, colors: 4, position: 1, candidates: 16, count: 3 },
    { side: 8, colors: 3, position: 1, candidates: 4, count: 1 },
    { side: 8, colors: 5, position: 1, candidates: 30, count: 5 },
    { side: 12, colors: 5, position: 2, candidates: 25, count: 4 },
    { side: 14, colors: 6, position: 3, candidates: 64, count: 5 },
    { side: 20, colors: 4, position: 5, candidates: 13, count: 2 },
  ];
  for (const c of cases) {
    const artwork = artworkInput(artGrid(c.side, c.colors));
    const params = { position: c.position, seed: 31, candidates: c.candidates, count: c.count };
    const serial = await make(artwork, { ...params, search_profile: "serial" });
    const parallel = await make(artwork, { ...params, search_profile: "parallel" });
    expect(bytesOf(parallel), JSON.stringify(c)).toBe(bytesOf(serial));
  }
});

test("the search stops at the batch boundary by index, however many batches run ahead", async () => {
  const grid = artGrid(8, 4);
  const calls = { serial: [] as number[], parallel: [] as number[] };
  const runner =
    (log: number[]) =>
    async (task: unknown, input: BatchInput): Promise<BatchOutput> => {
      expect(task).toBe(evaluateBatchTask);
      log.push(input.from);
      return evaluateBatch(input);
    };
  const request = { grid, rowKey: "p1", baseSeed: 5, budget: 40, want: 6 };
  const serial = await searchLevels(runner(calls.serial), { ...request, parallel: 1 });
  const parallel = await searchLevels(runner(calls.parallel), { ...request, parallel: 4 });
  expect(parallel).toEqual(serial);
  // Serial stops right after the first batch that completes the quota; parallel computed up to 3 more and dropped them.
  const stopAt = serial.length / 4;
  expect(calls.serial).toHaveLength(stopAt);
  expect(calls.parallel.length).toBeGreaterThanOrEqual(stopAt);
  expect(calls.parallel.length).toBeLessThan(stopAt + 4);
  expect(serial.filter((c) => c.meets).length).toBeGreaterThanOrEqual(6);
  expect(serial.map((c) => c.index)).toEqual(serial.map((_, i) => i));
});

test("the budget is not a multiple of the batch size: the last batch is short, nothing is lost", async () => {
  const found = await searchLevels(async (_task, input) => evaluateBatch(input), {
    grid: artGrid(8, 4),
    rowKey: "p1",
    baseSeed: 1,
    budget: 10,
    want: 999,
    parallel: 4,
  });
  expect(found.map((c) => c.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
});

test("progress is reported per wave of batches", async () => {
  const artwork = artworkInput(artGrid(8, 4));
  const { createFakeContext } = await import("@erp4/sdk/testing");
  const params = makeLevel.params.parse({
    artwork: "x",
    position: 1,
    seed: 1,
    candidates: 16,
    count: 5,
    search_profile: "serial",
  });
  if (makeLevel.kind !== "PRODUCTION" || makeLevel.execution !== "LEAF") throw new Error("leaf expected");
  const ctx = createFakeContext({ params, inputs: { artwork: [artwork] }, compute: scrambledCompute() });
  await makeLevel.execute(ctx as never, params);
  expect(ctx.progressCalls.length).toBeGreaterThan(0);
  expect(ctx.progressCalls.at(-1)?.total).toBe(16);
  expect(ctx.progressCalls.map((p) => p.done)).toEqual([...ctx.progressCalls.map((p) => p.done)].sort((a, b) => a - b));
});

test("an artwork of the wrong size for the row fails with the size mismatch, naming the row", async () => {
  const artwork = artworkInput(artGrid(12, 4));
  await expect(make(artwork, { position: 1 })).rejects.toMatchObject({
    code: "BEAD_BUS_ARTWORK_SIZE_MISMATCH",
    detail: "画作 12×12，曲线行 p1 要求每边 6–8",
  });
  // Position 5 is the second row of the cycle (c2: 16–24): an 8-side artwork does not fit either.
  expect(levelRowAt(4).key).toBe("c2");
  await expect(make(artworkInput(artGrid(8, 4)), { position: 5 })).rejects.toBeInstanceOf(GameFailure);
});

test("an artwork that is not admissible, or not a palette PNG, cannot make levels", async () => {
  const sparse = Array.from({ length: 8 }, (_, y) => (y === 0 ? "11111111" : "........"));
  await expect(make(artworkInput(sparse), { position: 1 })).rejects.toMatchObject({ code: "BEAD_BUS_ARTWORK_INVALID" });
  const notPng = { ...artworkInput(artGrid(8, 4)), content: Uint8Array.of(1, 2, 3) };
  await expect(make(notPng, { position: 1 })).rejects.toMatchObject({ code: "BEAD_BUS_ARTWORK_INVALID" });
});

test("when no candidate meets the row the job fails instead of keeping a level for the wrong row", async () => {
  const artwork = artworkInput(artGrid(8, 4));
  const noneMeet = async (task: unknown, input: unknown) => {
    const output = evaluateBatch(input as BatchInput);
    void task;
    return { candidates: output.candidates.map((c) => ({ ...c, meets: false })) };
  };
  await expect(make(artwork, { position: 1, candidates: 8 }, noneMeet)).rejects.toMatchObject({
    code: "BEAD_BUS_LEVEL_NOT_PRODUCED",
    detail: "评估了 8 个候选，没有达标的",
  });
});

test("the parameters are strict and bounded", () => {
  const ok = { artwork: "a", position: 1 };
  expect(makeLevel.params.safeParse(ok).success).toBe(true);
  expect(makeLevel.params.parse(ok)).toMatchObject({ candidates: 16, count: 3, search_profile: "parallel" });
  for (const bad of [
    { position: 0 },
    { position: 100 },
    { count: 6 },
    { candidates: 65 },
    { seed: -1 },
    { search_profile: "x" },
    { extra: 1 },
  ])
    expect(makeLevel.params.safeParse({ ...ok, ...bad }).success, JSON.stringify(bad)).toBe(false);
});

test("levels.make plans one level.make per entry, with the shared candidates and count", () => {
  if (makeLevels.kind !== "BATCH") throw new Error("batch expected");
  const params = makeLevels.params.parse({
    entries: [
      { artwork: "a1", position: 1 },
      { artwork: "a2", position: 2, seed: 9 },
    ],
    count: 2,
  });
  const plan = makeLevels.plan(params);
  expect(plan).toEqual([
    { artwork: "a1", position: 1, candidates: 16, count: 2 },
    { artwork: "a2", position: 2, seed: 9, candidates: 16, count: 2 },
  ]);
  for (const entry of plan) expect(makeLevel.params.safeParse(entry).success).toBe(true);
  expect(makeLevels.select).toBe("ALL");
  expect(makeLevels.entry_type).toBe(makeLevel.type);
  expect(makeLevels.params.safeParse({ entries: [] }).success).toBe(false);
  expect(
    makeLevels.params.safeParse({ entries: Array.from({ length: 21 }, () => ({ artwork: "a", position: 1 })) }).success,
  ).toBe(false);
});

test("every row of the curve can be made from an artwork of its own size", async () => {
  for (const [i, row] of [...INITIAL_ROWS, levelRowAt(3), levelRowAt(4)].entries()) {
    const side = row.side.min + 1;
    const grid = randomGrid(side, i + 1, 5);
    const output = await make(artworkInput(grid), { position: i + 1, seed: 3, candidates: 32, count: 2 });
    expect(output.items[0]?.attributes.curve_key).toBe(row.key);
  }
});
