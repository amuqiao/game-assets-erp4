import { expect, test } from "vitest";
import { type ArtResult, artResults, bakeIdentity, bakeVersion } from "../../scripts/art-results.ts";

const row = (id: string, state = "SUCCEEDED"): ArtResult => ({
  chain: "art_chibi",
  configuration: { size: "s38x52" },
  name: id,
  job: { id, state, result: null, failure: null },
  items: {},
});
const item = (id: string, picture_hit: boolean) => ({
  id,
  attributes: { picture_hit },
  title: id,
  file: `${id}.png`,
});

test("results count failures and picture hits, once per job and item, and keep settings apart", () => {
  const a = row("a");
  a.items.first = item("1", true);
  a.items.alias = a.items.first;
  a.items.second = item("2", false);
  const other = { ...row("c"), configuration: { size: "s24x28" } };
  const results = artResults([a, a, row("b", "FAILED"), other]);
  expect(results).toHaveLength(2);
  expect(results[0]).toMatchObject({ jobs: 2, failed: 1, artworks: 2, picture_hit: 1 });
});

test("the idempotency key follows the parameters and the craft version", () => {
  const one = bakeIdentity("art_chibi", 7, { seed: 7, size: "s17x18" }, "1");
  expect(bakeIdentity("art_chibi", 7, { seed: 7, size: "s17x18" }, "1")).toEqual(one);
  expect(bakeIdentity("art_chibi", 7, { seed: 7, size: "s24x28" }, "1").name).not.toBe(one.name);
  expect(bakeIdentity("art_chibi", 7, { seed: 7, size: "s17x18" }, "2").key).not.toBe(one.key);
  expect(bakeVersion("art_chibi")).toMatch(/^\d+$/);
  expect(() => bakeVersion("art_import")).toThrow(/procedural/);
});
