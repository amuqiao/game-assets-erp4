// 出关的 CPU 子 Job（B2-0006 §2 ②、§6，B2-0011 §3–§4）：search 与 measure 的任务函数与 Job 执行体。结果满足 Job 合同、
// 候选关卡经读取器读回可解；同输入同字节；一个任务里串行跑两个种子与分开跑结果相同（并行 = 串行）；measure 的
// 全枚举与便宜档两条路、预算用完；Job 执行体经 `ctx.compute` 加载真实的任务文件。
import { readFileSync } from "node:fs";
import type { ComputeTask } from "@erp4/sdk";
import { createFakeContext } from "@erp4/sdk/testing";
import { describe, expect, test } from "vitest";
import { levelMeasure, levelSearch } from "../../module.ts";
import {
  columnChoices,
  LevelMeasureResult,
  LevelSearchParams,
  LevelSearchResult,
  type SearchInput,
  validateLevelContent,
} from "../../src/server/index.ts";
import { measure, measureLevel, searchSeeds } from "../../src/server/search/tasks.ts";
import {
  analyze,
  Board,
  beadCounts,
  curveRowByKey,
  deriveFleet,
  levelFacts,
  levelJson,
  RuleCore,
  readLevel,
  rowTier,
  SplitMix64,
} from "../../src/shared/index.ts";
import { TEST_PALETTE } from "./support/levels.ts";

interface Art {
  readonly name: string;
  readonly row: string;
  readonly width: number;
  readonly height: number;
  readonly rows: readonly string[];
}
const ARTS = JSON.parse(readFileSync(new URL("../fixtures/artworks/samples.json", import.meta.url), "utf8")) as Art[];
const artOf = (name: string, row: string): Art => ARTS.find((a) => a.name === name && a.row === row) as Art;

const paletteOf = (rows: readonly string[]) =>
  Object.fromEntries(
    [...new Set(rows.join("").replaceAll(".", ""))]
      .sort()
      .map((k) => [k, TEST_PALETTE[k.charCodeAt(0) - 97] as string]),
  );

/** 一个 search 子 Job 的参数：准入派生（每个可行车数一支车队）由 3C 的根做，这里按同一规则在测试里算。 */
function searchInput(art: Art, seeds: readonly { index: number; seed: string }[]): SearchInput {
  const row = curveRowByKey(art.row);
  const { seats } = rowTier(row);
  const counts = beadCounts(art.rows);
  const b = Object.values(counts);
  const lo = Math.max(
    row.cars.min,
    b.reduce((s, x) => s + Math.ceil(x / seats.max), 0),
  );
  const hi = Math.min(
    row.cars.max,
    b.reduce((s, x) => s + Math.floor(x / seats.min), 0),
  );
  const fleets = Array.from({ length: hi - lo + 1 }, (_, i) => deriveFleet(counts, lo + i, seats));
  return LevelSearchParams.parse({
    row_key: art.row,
    artwork: { width: art.width, height: art.height, palette: paletteOf(art.rows), rows: art.rows },
    fleets,
    seeds,
  });
}

const seedsFrom = (base: bigint, from: number, count: number) => {
  const rng = new SplitMix64(base);
  const all = Array.from({ length: from + count }, (_, index) => ({ index, seed: rng.next().toString() }));
  return all.slice(from);
};

describe("level_search task", () => {
  const cases = [artOf("barn-tractor", "p1"), artOf("cabin-snow", "p4"), artOf("bus-street", "c3")];

  test("candidates satisfy the job contract and read back as solvable levels of the row", () => {
    for (const art of cases) {
      const input = searchInput(art, seedsFrom(9n, 0, 2));
      const out = LevelSearchResult.parse(searchSeeds(input));
      expect(out.candidates.map((c) => c.index)).toEqual([0, 1]);
      const row = curveRowByKey(art.row);
      const tier = rowTier(row);
      for (const c of out.candidates) {
        expect(c.status).toBe("SOLVED");
        if (c.level === null || c.readings === null) throw new Error("solved candidates carry a level");
        expect(c.evaluations).toBeGreaterThanOrEqual(1);
        const read = readLevel({ format: "bead-bus2-level@1", artwork: input.artwork, ...c.level }, TEST_PALETTE);
        expect(read.ok, `${art.name} ${art.row}`).toBe(true);
        if (!read.ok) continue;
        const facts = levelFacts(read.level);
        expect(facts.wait_capacity).toBe(tier.waitCapacity);
        expect(facts.cars).toBeGreaterThanOrEqual(row.cars.min);
        expect(facts.cars).toBeLessThanOrEqual(row.cars.max);
        expect(columnChoices(row, facts.cars)).toContain(facts.columns);
        expect(facts.max_seats).toBeLessThanOrEqual(tier.seats.max);
        // The arrangement is a permutation of one derived fleet: conservation holds by construction.
        const sorted = (cars: readonly { color: string; seats: number }[]) =>
          cars.map((x) => `${x.color}${x.seats}`).sort();
        expect(input.fleets.map(sorted)).toContainEqual(sorted(c.level.columns.flat()));
      }
    }
  });

  test("4 columns only when the car count is ≤ 30 (challenge tier)", () => {
    const row = curveRowByKey("c3");
    expect(columnChoices(row, 30)).toEqual([3, 4]);
    expect(columnChoices(row, 31)).toEqual([3]);
    expect(columnChoices(curveRowByKey("p1"), 11)).toEqual([2]);
  });

  test("the same input gives the same bytes; two seeds in one task equal each seed alone (parallel = serial)", () => {
    const art = artOf("cabin-snow", "p4");
    const both = searchSeeds(searchInput(art, seedsFrom(5n, 0, 2)));
    expect(JSON.stringify(searchSeeds(searchInput(art, seedsFrom(5n, 0, 2))))).toBe(JSON.stringify(both));
    const first = searchSeeds(searchInput(art, seedsFrom(5n, 0, 1)));
    const second = searchSeeds(searchInput(art, seedsFrom(5n, 1, 1)));
    expect([...first.candidates, ...second.candidates]).toEqual(both.candidates);
  });
});

describe("level_measure task", () => {
  const art = artOf("bus-street", "c3");
  const found = searchSeeds(searchInput(art, seedsFrom(22n, 0, 1))).candidates[0];
  if (found?.level == null) throw new Error("fixture candidate must be solvable");
  const params = {
    index: 0,
    seed: found.seed,
    level: {
      artwork: { width: art.width, height: art.height, palette: paletteOf(art.rows), rows: [...art.rows] },
      ...found.level,
    },
  };

  test("full analysis within the state limit: exact readings, states and min docks ≤ cap + 1", () => {
    const out = LevelMeasureResult.parse(measureLevel(params));
    const core = new RuleCore(Board.of({ ...params.level.artwork, columns: params.level.columns }), {
      docks: 5,
      waitCapacity: params.level.wait_capacity,
    });
    const full = analyze(core, { stateLimit: 200_000 });
    if (full.status !== "COMPLETE" || full.readings === null) throw new Error("fixture enumerates");
    expect(out).toEqual({
      index: 0,
      readings: { p_rand: full.readings.pRand, p_greedy: full.readings.pGreedy, critical: full.readings.critical },
      exact: true,
      states: full.states,
      min_docks: out.min_docks,
      budget_exhausted: false,
    });
    expect(out.min_docks).toBeLessThanOrEqual(params.level.wait_capacity + 1);
  });

  test("over the state limit it falls back to 1 024 cheap games (not exact); an exhausted budget gives no readings", () => {
    const cheap = measure(params, { stateLimit: 1, nodeBudget: 200_000 });
    expect(cheap).toMatchObject({ exact: false, states: null, budget_exhausted: false });
    expect(cheap.readings).not.toBeNull();
    expect(measure(params, { stateLimit: 1, nodeBudget: 1 })).toEqual({
      index: 0,
      readings: null,
      exact: false,
      states: null,
      min_docks: null,
      budget_exhausted: true,
    });
  });

  test("a candidate whose witness does not win is a defect, not a result", () => {
    expect(() =>
      measureLevel({ ...params, level: { ...params.level, witness: [...params.level.witness].reverse() } }),
    ).toThrow(/does not win/);
  });
});

/** 在本进程里加载真实的任务文件跑 compute（错的 `file` 或 `export` 会让测试失败）。 */
const inProcess = async (task: ComputeTask<unknown, unknown>, input: unknown) => {
  const module = (await import(task.file)) as Record<string, (input: unknown) => unknown>;
  const run = module[task.export];
  if (typeof run !== "function") throw new Error(`task file has no export ${task.export}`);
  return structuredClone(run(structuredClone(input)));
};

describe("job executions", () => {
  test("level_search and level_measure run one compute task each on the real task file", async () => {
    const art = artOf("barn-tractor", "p1");
    const params = searchInput(art, seedsFrom(3n, 0, 2));
    let calls = 0;
    const compute = async (task: ComputeTask<unknown, unknown>, input: unknown) => {
      calls++;
      return inProcess(task, input);
    };
    if (levelSearch.kind !== "PLAIN" || levelSearch.execution !== "LEAF") throw new Error("leaf");
    const out = LevelSearchResult.parse(await levelSearch.execute(createFakeContext({ params, compute }), params));
    expect(out).toEqual(searchSeeds(params));
    const candidate = out.candidates[0];
    if (candidate?.level == null) throw new Error("solvable");
    const measureParams = { index: 0, seed: candidate.seed, level: { artwork: params.artwork, ...candidate.level } };
    if (levelMeasure.kind !== "PLAIN" || levelMeasure.execution !== "LEAF") throw new Error("leaf");
    const measured = await levelMeasure.execute(createFakeContext({ params: measureParams, compute }), measureParams);
    expect(LevelMeasureResult.parse(measured)).toEqual(measureLevel(measureParams));
    expect(calls).toBe(2);
  });
});

describe("validateLevelContent", () => {
  const art = artOf("barn-tractor", "p1");
  const c = searchSeeds(searchInput(art, seedsFrom(3n, 0, 1))).candidates[0];
  if (c?.level == null) throw new Error("solvable");
  const read = readLevel(
    {
      format: "bead-bus2-level@1",
      artwork: { width: art.width, height: art.height, palette: paletteOf(art.rows), rows: art.rows },
      ...c.level,
    },
    TEST_PALETTE,
  );
  if (!read.ok) throw new Error("readable");
  const bytes = new TextEncoder().encode(levelJson(read.level));
  const facts = levelFacts(read.level);
  const attributes: Record<string, number> = { ...facts };

  test("a level whose attributes match its content passes", () => {
    expect(validateLevelContent(bytes, { ...attributes, title: "x" }, TEST_PALETTE)).toEqual([]);
  });

  test("attribute mismatches and reader problems are listed in Chinese with their paths", () => {
    expect(validateLevelContent(bytes, { ...attributes, cars: facts.cars + 1 }, TEST_PALETTE)).toEqual([
      `属性 cars 为 ${facts.cars + 1}，原件实际为 ${facts.cars}`,
    ]);
    const broken = new TextEncoder().encode(levelJson({ ...read.level, witness: read.level.witness.slice(1) }));
    expect(validateLevelContent(broken, attributes, TEST_PALETTE)).toEqual([
      `witness：见证有 ${facts.cars - 1} 步，应等于车数 ${facts.cars}`,
    ]);
    expect(validateLevelContent(new Uint8Array([0xff]), attributes, TEST_PALETTE)).toEqual(["内容不是 UTF-8 文本"]);
  });
});
