// What the game declares (ADR-0023, ADR-0027, ADR-0030): products, jobs, preference, players, errors.
import { jsonSchemaOf, type ProductDeclaration } from "@erp4/sdk";
import { expect, test } from "vitest";
import { artwork, beadBusGame, level, makeLevel, theme } from "../../module.ts";
import { artworkItem, levelFile, measuredFacts, ranked, validateLevelContent } from "../../src/server/index.ts";
import { buildLevel, INITIAL_ROWS, levelJson } from "../../src/shared/index.ts";
import { attributeProblems } from "./support/attributes.ts";
import { randomGrid } from "./support/grids.ts";

const bytes = (text: string) => new TextEncoder().encode(text);

test("the game declares three products, five jobs, one preference, one allocator, one exporter, three players", () => {
  expect(beadBusGame.products.map((p) => p.id)).toEqual(["theme", "artwork", "level"]);
  expect(beadBusGame.jobs.map((j) => [j.type, j.kind])).toEqual([
    ["theme.record", "PRODUCTION"],
    ["art.generate", "PRODUCTION"],
    ["art.select", "PRODUCTION"],
    ["level.make", "PRODUCTION"],
    ["levels.make", "BATCH"],
  ]);
  expect(beadBusGame.preferences?.map((p) => p.id)).toEqual(["ranked"]);
  expect(beadBusGame.allocators?.map((a) => a.id)).toEqual(["level_curve"]);
  expect(beadBusGame.exporters?.map((e) => e.format)).toEqual(["bead-bus.levels"]);
  expect(beadBusGame.players?.map((p) => [p.id, p.entry, p.uses])).toEqual([
    ["level_play", "level.html", ["PLAY"]],
    ["level_preview", "level-preview.html", ["PREVIEW"]],
    ["artwork_view", "artwork.html", ["PREVIEW"]],
  ]);
});

test("the sources chain theme → artwork → level, and the contents are typed", () => {
  expect(artwork.sources).toEqual([{ role: "theme", title: "主题", product: "theme", required: true }]);
  expect(level.sources).toEqual([{ role: "artwork", title: "画作", product: "artwork", required: true }]);
  expect(theme.media.content).toEqual(["application/json"]);
  expect(artwork.media.content).toEqual(["image/png"]);
  expect(level.media.content).toEqual(["application/json"]);
});

test("a produced artwork and level satisfy their product's attribute declarations and content checks", () => {
  const grid = randomGrid(8, 2, 4);
  const art = artworkItem("小猫", grid);
  expect(attributeProblems(artwork, art.attributes)).toEqual([]);
  const row = INITIAL_ROWS[0] as (typeof INITIAL_ROWS)[number];
  const { level: built, stats } = buildLevel(grid, 9, row);
  const attributes = { title: "小猫·第 1 关", curve_key: "p1", rank: 1, ...measuredFacts(built, stats) };
  expect(attributeProblems(level, attributes)).toEqual([]);
  expect(validateLevelContent(levelFile(built).bytes, attributes)).toEqual([]);
});

test("level validate_content refuses attributes that disagree, a broken witness and non-JSON", () => {
  const { level: built, stats } = buildLevel(randomGrid(8, 2, 4), 9, INITIAL_ROWS[0] as (typeof INITIAL_ROWS)[number]);
  const attributes = { title: "t", curve_key: "p1", rank: 1, ...measuredFacts(built, stats) };
  expect(validateLevelContent(levelFile(built).bytes, { ...attributes, cars: 1 })).toEqual([
    `属性 cars 为 1，关卡实际为 ${stats.cars}`,
  ]);
  const broken = levelJson({ ...built, witness: built.witness.slice(1) });
  expect(validateLevelContent(bytes(broken), attributes)[0]).toContain("获胜见证无效");
  expect(validateLevelContent(bytes("{"), attributes)).toEqual(["内容不是有效的 JSON"]);
});

test("attribute names are snake_case, each product has 1–8 key attributes, a string title attribute", () => {
  for (const product of beadBusGame.products as readonly ProductDeclaration[]) {
    for (const a of product.attributes) expect(a.name).toMatch(/^[a-z][a-z0-9]*(_[a-z0-9]+)*$/);
    const keys = product.attributes.filter((a) => a.key).length;
    expect(keys, product.id).toBeGreaterThanOrEqual(1);
    expect(keys, product.id).toBeLessThanOrEqual(8);
    const title = product.attributes.find((a) => a.name === product.title_attribute);
    expect(title).toMatchObject({ type: "STRING", required: true });
  }
});

test("every job parameter has a Chinese title and the references are tagged", () => {
  for (const job of beadBusGame.jobs) {
    const schema = jsonSchemaOf(job.params) as { properties: Record<string, { title?: string }> };
    for (const [name, property] of Object.entries(schema.properties))
      expect(property.title, `${job.type}.${name}`).toMatch(/[一-鿿]/);
  }
  const make = jsonSchemaOf(makeLevel.params) as { properties: Record<string, Record<string, unknown>> };
  expect(make.properties.artwork?.["x-ref"]).toEqual({ kind: "ITEM", product: "artwork" });
  expect(make.properties.search_profile).toMatchObject({
    type: "string",
    oneOf: [
      { const: "serial", title: "串行" },
      { const: "parallel", title: "并行" },
    ],
  });
  const select = jsonSchemaOf(beadBusGame.jobs[2]?.params as never) as {
    properties: { evidence: { items: Record<string, unknown> } };
  };
  expect(select.properties.evidence.items["x-ref"]).toEqual({ kind: "EVIDENCE" });
});

test("the platform reserved keys are not parameters; the search profile has its own name", () => {
  for (const job of beadBusGame.jobs) {
    expect(Object.keys(job.params.shape)).not.toContain("preference");
    expect(Object.keys(job.params.shape)).not.toContain("target_grade");
  }
  expect(Object.keys(makeLevel.params.shape)).toContain("search_profile");
});

test("every declared error code has the game prefix and a Chinese title, and jobs only list declared codes", () => {
  const codes = (beadBusGame.errors ?? []).map((e) => e.code);
  expect(codes).toHaveLength(5);
  for (const error of beadBusGame.errors ?? []) {
    expect(error.code.startsWith("BEAD_BUS_")).toBe(true);
    expect(error.title).toMatch(/[一-鿿]/);
    expect(error.retryable).toBe(false);
  }
  for (const job of beadBusGame.jobs) for (const code of job.errors ?? []) expect(codes).toContain(code);
});

test("the preference ranks by the rank attribute, best first, stable, a missing rank last", () => {
  const candidate = (index: number, rank?: number) => ({ index, attributes: rank === undefined ? {} : { rank } });
  expect(ranked.rank([candidate(0, 3), candidate(1, 1), candidate(2), candidate(3, 1), candidate(4, 2)])).toEqual([
    1, 3, 4, 0, 2,
  ]);
  expect(makeLevel).toMatchObject({
    preferences: { allowed: ["ranked"], default: "ranked" },
    recommend: 1,
    max_items: 5,
  });
});
