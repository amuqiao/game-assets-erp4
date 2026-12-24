import { describe, expect, test } from "vitest";
import { type ArtResult, artResults, bakeIdentity, bakeVersion, billedUsd } from "../../scripts/art-results.ts";

const row = (id: string, state = "SUCCEEDED"): ArtResult => ({
  chain: "art_chibi",
  configuration: { size: "s38x52" },
  name: id,
  job: { id, state, result: null, failure: null, cost: { status: "CONFIRMED", micros: { USD: 20 } } },
  items: {},
});
const item = (id: string, attributes: Record<string, unknown> = {}, product_id = "artwork") => ({
  id,
  attributes,
  product_id,
  title: id,
  file: `${id}.png`,
});
describe("art batch observations", () => {
  test("measures artwork results separately from unmeasured and intermediate items", () => {
    const a = row("a"),
      b = row("b");
    a.items.first = item("1", { picture_hit: true, readable: "READABLE" });
    a.items.second = item("2", { picture_hit: false, readable: "DOUBTFUL" });
    a.items.third = item("3", {}, "sprite");
    b.items.first = item("4");
    expect(artResults([a, b])[0]).toMatchObject({
      jobs: 2,
      artworks: 3,
      items: 4,
      structural_measured: 2,
      structural_hit: 1,
      readability_measured: 2,
      readable: 1,
      confirmed_usd: 0.00004,
      cost_usd: 0.00004,
    });
  });
  test("failed purchases and pending charges remain visible", () => {
    const a = row("a", "FAILED"),
      b = row("b", "CANCELED"),
      c = row("c");
    b.job.cost = { status: "PENDING", micros: { USD: 500 } };
    c.job.cost = null;
    expect(billedUsd(b.job)).toBeNull();
    expect(billedUsd(c.job)).toBeNull();
    expect(artResults([a, b, c])[0]).toMatchObject({
      jobs: 3,
      failed: 1,
      canceled: 1,
      confirmed_usd: 0.00002,
      pending_costs: 1,
      unbilled_jobs: 1,
      cost_usd: null,
    });
  });
  test("deduplicates repeated jobs and item aliases but keeps experiment settings apart", () => {
    const a = row("a"),
      b = { ...row("b"), configuration: { size: "s24x28" } };
    a.items.first = item("1", { picture_hit: true });
    a.items.alias = a.items.first;
    const r = artResults([a, a, b]);
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ jobs: 1, items: 1, artworks: 1 });
    const one = bakeIdentity("art", 7, { seed: 7, quality: "low" }, "v");
    expect(bakeIdentity("art", 7, { seed: 7, quality: "low" }, "v")).toEqual(one);
    expect(bakeIdentity("art", 7, { seed: 7, quality: "high" }, "v").name).not.toEqual(one.name);
    expect(one.key).toBe(`bake-${one.name}`);
  });
});

test("bake identity follows the selected craft and layer versions", () => {
  const type = "art_split_openai";
  expect(bakeVersion(type, {})).not.toBe(bakeVersion(type, { backdrop_theme: "garden" }));
  expect(bakeVersion("backdrop_procedural", {})).toMatch(/^\d+$/);
  expect(bakeIdentity(type, 4, {}, "v1")).not.toEqual(bakeIdentity(type, 4, {}, "v2"));
});

test.each(["art_pixel_openai", "sprite_openai", "backdrop_openai", "art_split_openai"])(
  "bake %s tracks the selected size recipe",
  (type) => {
    const small = bakeVersion(type, { size: "s17x18" });
    expect(small).toMatch(/s17x18@\d+/);
    expect(small).not.toEqual(bakeVersion(type, {}));
    expect(bakeVersion(type, {})).toEqual(bakeVersion(type, { size: "s38x52" }));
  },
);
