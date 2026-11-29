// 声明层（B2-0004、0005、0006、0008、0009、0010）：产品、Job 类型、队列、超时、曲线、阶梯、导出器与试玩器与设计一致。
import {
  type AnyJobDeclaration,
  type BatchJobDeclaration,
  curveRowAt,
  jsonSchemaOf,
  type ProductDeclaration,
} from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import {
  artGenerate,
  artSelect,
  artwork,
  beadBus2Game,
  level,
  levelCurveAllocator,
  levelMake,
  levelMeasure,
  levelSearch,
  levelsExporter,
  levelsMake,
  theme,
  themeRecord,
} from "../../module.ts";
import {
  LEVEL_GRADES,
  LevelMeasureResult,
  LevelSearchResult,
  LevelsMakeParams,
  levelCurve,
} from "../../src/server/index.ts";
import {
  CURVE_ROWS,
  curveRowAtPosition,
  high32,
  INITIAL_ROWS,
  rowBeads,
  rowTier,
  splitMix64,
  TIERS,
  tierCars,
  tierColumns,
} from "../../src/shared/index.ts";

const MINUTE = 60_000;
const jobOf = (type: string): AnyJobDeclaration => {
  const job = beadBus2Game.jobs.find((j) => j.type === type);
  if (job === undefined) throw new Error(`no job ${type}`);
  return job;
};
const attributeNames = (product: ProductDeclaration) => product.attributes.map((a) => a.name);
const keyAttributes = (product: ProductDeclaration) => product.attributes.filter((a) => a.key).map((a) => a.name);
const optionalAttributes = (product: ProductDeclaration) =>
  product.attributes.filter((a) => !a.required).map((a) => a.name);

describe("game", () => {
  test("珠车 2 declares three products, seven jobs, one allocator, one exporter and three players", () => {
    expect(beadBus2Game).toMatchObject({ id: "bead-bus2", title: "珠车 2", errorPrefix: "BEAD_BUS2" });
    expect(beadBus2Game.products.map((p) => p.id)).toEqual(["theme", "artwork", "level"]);
    expect(beadBus2Game.jobs.map((j) => j.type)).toEqual([
      "bead_bus2.theme_record",
      "bead_bus2.art_generate",
      "bead_bus2.art_select",
      "bead_bus2.level_make",
      "bead_bus2.level_search",
      "bead_bus2.level_measure",
      "bead_bus2.levels_make",
    ]);
    expect(beadBus2Game.allocators?.map((a) => [a.id, a.default, a.products])).toEqual([
      ["level_curve", true, ["level"]],
    ]);
    expect(levelCurveAllocator.curves).toEqual([levelCurve]);
    expect(beadBus2Game.exporters?.map((e) => e.format)).toEqual(["bead-bus2.levels"]);
    expect(levelsExporter.curves).toEqual([levelCurve]);
  });

  test("the players are the three entries of B2-0009 §1", () => {
    expect(beadBus2Game.players?.map((p) => [p.id, p.entry, p.uses, p.products])).toEqual([
      ["level_play", "level.html", ["PLAY"], ["level"]],
      ["level_preview", "level-preview.html", ["PREVIEW"], ["level"]],
      ["artwork_view", "artwork.html", ["PREVIEW"], ["artwork"]],
    ]);
  });

  test("error codes carry the prefix and Chinese titles; jobs list only declared codes", () => {
    const codes = (beadBus2Game.errors ?? []).map((e) => e.code);
    expect(codes).toEqual([
      "BEAD_BUS2_NO_CANDIDATE",
      "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
      "BEAD_BUS2_TARGET_GRADE_MISMATCH",
      "BEAD_BUS2_NO_SOLVABLE_LEVEL",
    ]);
    for (const error of beadBus2Game.errors ?? []) expect(error.title).toMatch(/[一-鿿]/);
    for (const job of beadBus2Game.jobs) for (const code of job.errors ?? []) expect(codes).toContain(code);
  });
});

describe("products", () => {
  test("theme (B2-0004 §1): title, English subject and an optional style hint, JSON content, no source", () => {
    expect(attributeNames(theme)).toEqual(["title", "subject_en", "style_hint"]);
    expect(optionalAttributes(theme)).toEqual(["style_hint"]);
    expect(theme.attributes.find((a) => a.name === "title")?.constraints).toEqual({ min_length: 1, max_length: 20 });
    expect(theme.media.content).toEqual(["application/json"]);
    expect(theme.sources).toBeUndefined();
  });

  test("artwork (B2-0005 §5): a palette PNG from a theme, with its target row and tier", () => {
    expect(attributeNames(artwork)).toEqual([
      "title",
      "row_key",
      "tier",
      "width",
      "height",
      "beads",
      "colors",
      "min_color_beads",
    ]);
    expect(artwork.sources).toEqual([{ role: "theme", title: "主题", product: "theme", required: true }]);
    expect(artwork.media).toEqual({ content: ["image/png"], report: ["application/vnd.erp4.report+json"] });
    const rowKey = artwork.attributes.find((a) => a.name === "row_key");
    expect(rowKey?.enum_values?.map((v) => v.value)).toEqual(CURVE_ROWS.map((r) => r.key));
    const tier = artwork.attributes.find((a) => a.name === "tier");
    expect(tier?.enum_values).toEqual([
      { value: "intro", title: "入门" },
      { value: "casual", title: "休闲" },
      { value: "challenge", title: "挑战" },
    ]);
  });

  test("level (B2-0008 §4): quantities, readings and outcome; the key facts; min_docks and states optional", () => {
    expect(attributeNames(level)).toEqual([
      "title",
      "curve_key",
      "width",
      "height",
      "beads",
      "colors",
      "cars",
      "columns",
      "max_seats",
      "wait_capacity",
      "mean_seats",
      "p_rand",
      "p_greedy",
      "critical",
      "min_docks",
      "readings_exact",
      "states",
      "tier_hit",
      "seed",
    ]);
    expect(keyAttributes(level)).toEqual(["colors", "cars", "max_seats", "p_rand", "critical"]);
    expect(optionalAttributes(level)).toEqual(["min_docks", "states"]);
    const type = (name: string) => level.attributes.find((a) => a.name === name)?.type;
    expect(["mean_seats", "p_rand", "p_greedy"].map(type)).toEqual(["DECIMAL", "DECIMAL", "DECIMAL"]);
    expect(["readings_exact", "tier_hit"].map(type)).toEqual(["BOOLEAN", "BOOLEAN"]);
    expect(level.attributes.find((a) => a.name === "max_seats")?.constraints).toEqual({ min: 1, max: 12 });
    expect(level.attributes.find((a) => a.name === "wait_capacity")?.constraints).toEqual({ min: 1, max: 4 });
    expect(level.sources).toEqual([{ role: "artwork", title: "画作", product: "artwork", required: true }]);
    expect(level.media).toEqual({ content: ["application/json"], report: ["application/vnd.erp4.report+json"] });
    expect(level.default_grades).toBe(LEVEL_GRADES);
  });
});

describe("jobs", () => {
  test("shapes, queues and timeouts follow B2-0004/0005/0006", () => {
    expect(
      beadBus2Game.jobs.map((j) => [
        j.type,
        j.kind,
        "execution" in j ? j.execution : null,
        j.visibility ?? "PUBLIC",
        j.queue ?? null,
        j.paid ?? false,
        j.timeout_ms ?? null,
      ]),
    ).toEqual([
      ["bead_bus2.theme_record", "PRODUCTION", "LEAF", "PUBLIC", null, false, MINUTE],
      ["bead_bus2.art_generate", "PRODUCTION", "ORCHESTRATED", "PUBLIC", null, true, 15 * MINUTE],
      ["bead_bus2.art_select", "PRODUCTION", "LEAF", "PUBLIC", null, false, 2 * MINUTE],
      ["bead_bus2.level_make", "PRODUCTION", "ORCHESTRATED", "PUBLIC", null, false, 60 * MINUTE],
      ["bead_bus2.level_search", "PLAIN", "LEAF", "INTERNAL", "jobs.compute", false, 30 * MINUTE],
      ["bead_bus2.level_measure", "PLAIN", "LEAF", "INTERNAL", "jobs.compute", false, 30 * MINUTE],
      ["bead_bus2.levels_make", "BATCH", null, "PUBLIC", null, false, null],
    ]);
  });

  test("the level root orchestrates search and measure children, makes 1–3 levels from an artwork", () => {
    expect(levelMake).toMatchObject({
      product: "level",
      inputs: ["artwork"],
      max_items: 3,
      child_types: ["bead_bus2.level_search", "bead_bus2.level_measure"],
      steps: [
        { key: "admit", title: "准入派生" },
        { key: "pick", title: "挑选" },
      ],
      errors: ["BEAD_BUS2_ARTWORK_NOT_ADMITTED", "BEAD_BUS2_TARGET_GRADE_MISMATCH", "BEAD_BUS2_NO_SOLVABLE_LEVEL"],
    });
    expect(Object.keys(levelMake.params.shape)).toEqual(["artwork", "position", "seed", "seed_budget", "count"]);
    expect(levelMake.params.parse({ artwork: "a", position: 1 })).toEqual({
      artwork: "a",
      position: 1,
      seed_budget: 32,
      count: 1,
    });
    for (const bad of [{ seed_budget: 12 }, { seed_budget: 72 }, { count: 4 }, { position: 100 }, { seed: -1 }])
      expect(levelMake.params.safeParse({ artwork: "a", position: 1, ...bad }).success, JSON.stringify(bad)).toBe(
        false,
      );
  });

  test("artwork generation buys two candidates through images.generate; reselecting is free", () => {
    expect(artGenerate).toMatchObject({
      product: "artwork",
      inputs: ["theme"],
      child_types: ["images.generate"],
      steps: [{ key: "assess", title: "评估候选图" }],
      errors: ["BEAD_BUS2_NO_CANDIDATE", "BEAD_BUS2_ARTWORK_NOT_ADMITTED"],
    });
    expect(Object.keys(artGenerate.params.shape)).toEqual(["theme", "row_key"]);
    expect(artSelect).toMatchObject({
      product: "artwork",
      inputs: ["theme"],
      errors: ["BEAD_BUS2_ARTWORK_NOT_ADMITTED"],
    });
    expect(artSelect.params.safeParse({ theme: "t", evidence: ["e1", "e2", "e3"], row_key: "p1" }).success).toBe(false);
    expect(themeRecord.params.parse({ title: "红苹果", subject_en: "a red apple" })).toEqual({
      title: "红苹果",
      subject_en: "a red apple",
    });
  });

  test("every parameter has a Chinese title, item and evidence references are tagged, row keys are titled", () => {
    for (const job of beadBus2Game.jobs) {
      const schema = jsonSchemaOf(job.params) as { properties: Record<string, { title?: string }> };
      for (const [name, property] of Object.entries(schema.properties))
        expect(property.title, `${job.type}.${name}`).toMatch(/[一-鿿]/);
      expect(Object.keys(job.params.shape)).not.toContain("preference");
      expect(Object.keys(job.params.shape)).not.toContain("target_grade");
    }
    const make = jsonSchemaOf(levelMake.params) as { properties: Record<string, Record<string, unknown>> };
    expect(make.properties.artwork?.["x-ref"]).toEqual({ kind: "ITEM", product: "artwork" });
    const select = jsonSchemaOf(artSelect.params) as {
      properties: { theme: Record<string, unknown>; evidence: { items: Record<string, unknown> }; row_key: unknown };
    };
    expect(select.properties.theme["x-ref"]).toEqual({ kind: "ITEM", product: "theme" });
    expect(select.properties.evidence.items["x-ref"]).toEqual({ kind: "EVIDENCE" });
    expect(select.properties.row_key).toMatchObject({
      type: "string",
      oneOf: expect.arrayContaining([expect.objectContaining({ const: "p1", title: "p1：入门，10–12 车，3 色" })]),
    });
  });

  test("search and measure results are three-state: an exhausted budget gives no readings", () => {
    const level = {
      columns: [[{ color: "a", seats: 4 }]],
      level_seed: "18446744073709551615",
      wait_capacity: 4,
      witness: [0],
    };
    expect(
      LevelSearchResult.safeParse({
        candidates: [
          {
            index: 0,
            seed: "1",
            status: "SOLVED",
            level,
            readings: { p_rand: 0.8, p_greedy: 1, critical: 0 },
            distance: 0,
            evaluations: 12,
            budget_exhausted: 0,
          },
          {
            index: 1,
            seed: "2",
            status: "BUDGET_EXHAUSTED",
            level: null,
            readings: null,
            distance: null,
            evaluations: 300,
            budget_exhausted: 3,
          },
        ],
      }).success,
    ).toBe(true);
    expect(LevelSearchResult.safeParse({ candidates: [] }).success).toBe(false);
    const tooBig = { ...level, level_seed: "18446744073709551616" };
    expect(
      LevelSearchResult.shape.candidates.element.shape.level.safeParse(tooBig).success,
      "level_seed beyond uint64",
    ).toBe(false);
    expect(
      LevelMeasureResult.safeParse({
        index: 3,
        readings: null,
        exact: false,
        states: null,
        min_docks: null,
        budget_exhausted: true,
      }).success,
    ).toBe(true);
  });
});

describe("batch", () => {
  const batch = levelsMake as BatchJobDeclaration<typeof LevelsMakeParams>;
  const params = (entries: object[], seed = 7) => LevelsMakeParams.parse({ entries, seed });

  test("a batch takes 1–8 entries and runs level_make for each, selecting only matched levels", () => {
    expect(levelsMake).toMatchObject({ entry_type: "bead_bus2.level_make", select: "MATCHED" });
    const entry = { artwork: "a", position: 1 };
    expect(levelsMake.params.safeParse({ entries: Array(8).fill(entry), seed: 1 }).success).toBe(true);
    expect(levelsMake.params.safeParse({ entries: Array(9).fill(entry), seed: 1 }).success).toBe(false);
    expect(levelsMake.params.safeParse({ entries: [entry] }).success, "the batch seed is required").toBe(false);
  });

  test("the plan writes an explicit seed into every entry: the entry's own, else SplitMix64 of the batch seed", () => {
    const planned = batch.plan(
      params([
        { artwork: "a", position: 1 },
        { artwork: "b", position: 2, seed: 99 },
        { artwork: "c", position: 11 },
      ]),
    );
    const derived = splitMix64(7n, 3).map(high32);
    expect(planned).toEqual([
      { artwork: "a", position: 1, seed: derived[0], seed_budget: 32, count: 1 },
      { artwork: "b", position: 2, seed: 99, seed_budget: 32, count: 1 },
      { artwork: "c", position: 11, seed: derived[2], seed_budget: 32, count: 1 },
    ]);
    for (const entry of planned) expect(levelMake.params.safeParse(entry).success).toBe(true);
    expect(batch.plan(params([{ artwork: "a", position: 1 }]))).toEqual(planned.slice(0, 1));
  });

  test("SplitMix64 matches the reference outputs", () => {
    expect(splitMix64(0n, 1)).toEqual([0xe220a8397b1dcdafn]);
    expect(splitMix64(1234567n, 3)).toEqual([6457827717110365317n, 3203168211198807973n, 9817491932198370423n]);
    expect(high32(0xe220a8397b1dcdafn)).toBe(0xe220a839);
  });
});

describe("tiers, grades and curve (B2-0008)", () => {
  test("the tier table is §1 and §3", () => {
    expect(
      TIERS.map((t) => [
        t.id,
        t.colors,
        tierCars(t),
        t.seats,
        tierColumns(t),
        t.waitCapacity,
        t.gridSide,
        t.pGreedy,
        t.pRand,
        t.critical,
      ]),
    ).toEqual([
      [
        "intro",
        { min: 3, max: 4 },
        { min: 10, max: 16 },
        { min: 4, max: 8 },
        { min: 2, max: 2 },
        4,
        { min: 8, max: 14 },
        { min: 1, max: 1 },
        { min: 0.7 },
        { min: 0, max: 0 },
      ],
      [
        "casual",
        { min: 4, max: 6 },
        { min: 14, max: 24 },
        { min: 6, max: 10 },
        { min: 3, max: 3 },
        3,
        { min: 12, max: 18 },
        { min: 0.5 },
        { min: 0.15, max: 0.6 },
        { min: 1, max: 3 },
      ],
      [
        "challenge",
        { min: 5, max: 7 },
        { min: 20, max: 35 },
        { min: 8, max: 12 },
        { min: 3, max: 4 },
        2,
        { min: 16, max: 24 },
        { max: 0.45 },
        { max: 0.15 },
        { min: 3 },
      ],
    ]);
    for (const tier of TIERS) expect(tier.seats.max).toBeLessThanOrEqual(12);
  });

  test("the default ladder is challenge, casual, intro: quantities as RANGE, wait_capacity as EQ, three readings", () => {
    expect(LEVEL_GRADES.map((g) => [g.id, g.title, g.groups.length])).toEqual([
      ["challenge", "挑战", 2],
      ["casual", "休闲", 1],
      ["intro", "入门", 1],
    ]);
    expect(LEVEL_GRADES[1]?.groups[0]).toEqual([
      { attribute: "colors", op: "RANGE", value: { min: 4, max: 6 } },
      { attribute: "cars", op: "RANGE", value: { min: 14, max: 24 } },
      { attribute: "columns", op: "RANGE", value: { min: 3, max: 3 } },
      { attribute: "max_seats", op: "RANGE", value: { min: 6, max: 10 } },
      { attribute: "wait_capacity", op: "EQ", value: 3 },
      { attribute: "p_greedy", op: "RANGE", value: { min: 0.5 } },
      { attribute: "p_rand", op: "RANGE", value: { min: 0.15, max: 0.6 } },
      { attribute: "critical", op: "RANGE", value: { min: 1, max: 3 } },
    ]);
    // 挑战档 4 列只在车数 ≤ 30 时成立：两组，组间 OR。
    const challenge = LEVEL_GRADES[0]?.groups.map((group) =>
      group.filter((c) => c.attribute === "columns" || c.attribute === "cars").map((c) => "value" in c && c.value),
    );
    expect(challenge).toEqual([
      [
        { min: 20, max: 35 },
        { min: 3, max: 3 },
      ],
      [
        { min: 20, max: 30 },
        { min: 4, max: 4 },
      ],
    ]);
  });

  test("the curve rows are §5's draft with the derived bead ranges", () => {
    expect(
      CURVE_ROWS.map((r) => [r.key, r.tier, r.cars.min, r.cars.max, r.colors.min, r.colors.max, rowBeads(r)]),
    ).toEqual([
      ["p1", "intro", 10, 12, 3, 3, { min: 52, max: 72 }],
      ["p2", "intro", 12, 14, 3, 4, { min: 64, max: 80 }],
      ["p3", "intro", 14, 16, 4, 4, { min: 72, max: 96 }],
      ["p4", "casual", 14, 18, 4, 4, { min: 108, max: 140 }],
      ["p5", "casual", 16, 20, 4, 5, { min: 126, max: 150 }],
      ["p6", "intro", 12, 16, 3, 4, { min: 64, max: 96 }],
      ["p7", "casual", 18, 22, 5, 5, { min: 138, max: 170 }],
      ["p8", "casual", 20, 24, 5, 6, { min: 156, max: 180 }],
      ["c1", "casual", 20, 24, 5, 6, { min: 156, max: 180 }],
      ["c2", "casual", 20, 24, 5, 6, { min: 156, max: 180 }],
      ["c3", "challenge", 22, 30, 5, 7, { min: 232, max: 276 }],
      ["c4", "intro", 14, 16, 4, 4, { min: 72, max: 96 }],
    ]);
    expect(INITIAL_ROWS).toHaveLength(8);
  });

  test("every row narrows its tier's quantities; challenge rows allow 4 columns only up to 30 cars", () => {
    for (const row of CURVE_ROWS) {
      const tier = rowTier(row);
      const cars = tierCars(tier);
      expect(row.cars.min >= cars.min && row.cars.max <= cars.max, row.key).toBe(true);
      expect(row.colors.min >= tier.colors.min && row.colors.max <= tier.colors.max, row.key).toBe(true);
      if (row.tier === "challenge") expect(row.cars.max, row.key).toBeLessThanOrEqual(30);
    }
  });

  test("the platform curve matches by grade and ranges cars, colors, columns; the rhythm keeps the first challenge late", () => {
    expect(levelCurve.initial.map((r) => r.key)).toEqual(["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"]);
    expect(levelCurve.cycle.map((r) => r.key)).toEqual(["c1", "c2", "c3", "c4"]);
    expect(levelCurve.cycle[2]).toEqual({
      key: "c3",
      match: { grade: "challenge" },
      ranges: { cars: { min: 22, max: 30 }, colors: { min: 5, max: 7 }, columns: { min: 3, max: 4 } },
    });
    const grades = new Set(LEVEL_GRADES.map((g) => g.id));
    for (const row of [...levelCurve.initial, ...levelCurve.cycle])
      expect("grade" in row.match && grades.has(row.match.grade), row.key).toBe(true);
    // 关序与 SDK 的曲线取行一致；首个挑战在第 11 关，挑战之后不是挑战（D3-55）。
    const tiers = Array.from({ length: 40 }, (_, i) => {
      const row = curveRowAtPosition(i + 1);
      expect(curveRowAt(levelCurve, i)?.key).toBe(row.key);
      return row.tier;
    });
    expect(tiers.indexOf("challenge") + 1).toBe(11);
    tiers.forEach((tier, i) => {
      if (tier === "challenge") expect(tiers[i + 1]).not.toBe("challenge");
    });
  });
});

describe("stubs", () => {
  test("execution bodies name the block that implements them", async () => {
    const ctx = {} as never;
    const leaf = (job: AnyJobDeclaration) => (job as { execute(ctx: never, params: never): Promise<unknown> }).execute;
    const root = (job: AnyJobDeclaration) => (job as { run(ctx: never, params: never): Promise<unknown> }).run;
    await expect(leaf(themeRecord)(ctx, ctx)).rejects.toThrow("Not implemented: B2 2B");
    await expect(root(artGenerate)(ctx, ctx)).rejects.toThrow("Not implemented: B2 2B");
    await expect(leaf(artSelect)(ctx, ctx)).rejects.toThrow("Not implemented: B2 2B");
    await expect(root(levelMake)(ctx, ctx)).rejects.toThrow("Not implemented: B2 3C");
    await expect(leaf(levelSearch)(ctx, ctx)).rejects.toThrow("Not implemented: B2 2A");
    await expect(leaf(levelMeasure)(ctx, ctx)).rejects.toThrow("Not implemented: B2 2A");
    expect(() => levelsExporter.export({} as never)).toThrow("Not implemented: B2 3C");
    expect(() => level.validate_content?.(new Uint8Array(), {})).toThrow("Not implemented: B2 2A");
    expect(() => artwork.validate_content?.(new Uint8Array(), {})).toThrow("Not implemented: B2 2B");
    expect(() => theme.validate_content?.(new Uint8Array(), {})).toThrow("Not implemented: B2 2B");
    expect(jobOf("bead_bus2.levels_make").kind).toBe("BATCH");
  });
});
