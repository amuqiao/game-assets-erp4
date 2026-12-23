// 付费出图的批量（B2-0017 §4）：计划由批量种子推出每条的种子（确定、互不相同）；条目只带单张的旋钮（不含批量自己的
// 张数 n、种子来源、排名用的 preference / recommend），且能被单张的参数解析；同批量种子同计划；参数边界。
import { batchParams, entryPlatformParams, productionParams } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { pixelBusGame } from "../../../../module.ts";
import { BATCH_IMAGES_MAX, entrySeeds } from "../../../../src/server/art/chains/pixel-openai/batch.ts";

const CHAINS = ["art_pixel_openai", "sprite_openai", "backdrop_openai"] as const;

const declared = (key: (typeof CHAINS)[number]) => {
  const batch = pixelBusGame.jobs.find((j) => j.type === `pixel_bus.${key}_batch`);
  const entry = pixelBusGame.jobs.find((j) => j.type === `pixel_bus.${key}`);
  if (batch?.kind !== "BATCH" || entry?.kind !== "PRODUCTION") throw new Error(`${key} batch or entry not declared`);
  return { batch, entry };
};
/** 与平台受理同口径：先按平台参数（含 preference、recommend）解析，再算计划。 */
const planOf = (key: (typeof CHAINS)[number], raw: Record<string, unknown>) => {
  const { batch, entry } = declared(key);
  const parsed = batchParams(batch, entry, pixelBusGame.products).parse(raw) as Record<string, unknown>;
  return {
    parsed,
    entries: batch.plan(parsed as never).map((e) => ({ ...e, ...entryPlatformParams(batch, parsed) })),
    entry,
  };
};

describe("entrySeeds", () => {
  test("deterministic, pairwise different, and a longer batch extends a shorter one", () => {
    const seeds = entrySeeds(2026, BATCH_IMAGES_MAX);
    expect(entrySeeds(2026, BATCH_IMAGES_MAX)).toEqual(seeds);
    expect(new Set(seeds).size).toBe(seeds.length);
    expect(entrySeeds(2026, 3)).toEqual(seeds.slice(0, 3));
    expect(entrySeeds(2027, 3)).not.toEqual(seeds.slice(0, 3));
    for (const s of seeds) expect(Number.isInteger(s) && s >= 0 && s <= 0xffffffff).toBe(true);
  });
});

describe.each(CHAINS)("%s_batch", (key) => {
  test("plans n entries with their own seeds, each carrying single-image knobs only", () => {
    const { parsed, entries } = planOf(key, { seed: 31, n: 5 });
    expect(entries).toHaveLength(5);
    expect(entries.map((e) => e.seed)).toEqual(entrySeeds(31, 5));
    expect(new Set(entries.map((e) => e.seed)).size).toBe(5);
    for (const entry of entries) {
      for (const gone of ["n", "preference", "recommend", "story", "evidence"]) expect(entry).not.toHaveProperty(gone);
    }
    // 排名批量的偏好与推荐数只给批量自己，不并进条目。
    expect(parsed).toHaveProperty("preference");
    expect(parsed).toHaveProperty("recommend");
  });

  test("every entry is accepted by the single chain's own parameter schema and keeps the shared knobs", () => {
    const { entries, entry } = planOf(key, { seed: 31, n: 4, quality: "medium", card: { subject: "cat" } });
    for (const planned of entries) {
      const parsed = productionParams(entry, pixelBusGame.products).safeParse(planned);
      expect(parsed.error).toBeUndefined();
      expect(planned).toMatchObject({ quality: "medium", card: { subject: "cat" } });
    }
  });

  test("the same batch seed gives the same plan; another seed another plan", () => {
    const a = planOf(key, { seed: 31, n: 4 }).entries;
    expect(planOf(key, { seed: 31, n: 4 }).entries).toEqual(a);
    expect(planOf(key, { seed: 32, n: 4 }).entries.map((e) => e.seed)).not.toEqual(a.map((e) => e.seed));
  });

  test("a batch seed is required and n stays within 1 and the maximum", () => {
    const { batch, entry } = declared(key);
    const parse = (raw: Record<string, unknown>) =>
      batchParams(batch, entry, pixelBusGame.products).safeParse(raw).success;
    expect(parse({})).toBe(false);
    expect(parse({ seed: 1 })).toBe(true);
    expect(parse({ seed: 1, n: 0 })).toBe(false);
    expect(parse({ seed: 1, n: BATCH_IMAGES_MAX })).toBe(true);
    expect(parse({ seed: 1, n: BATCH_IMAGES_MAX + 1 })).toBe(false);
    // 重放参数与旧的多候选参数批量里没有。
    for (const gone of ["story", "evidence", "candidates", "count", "stories"])
      expect(parse({ seed: 1, [gone]: gone === "count" || gone === "candidates" ? 1 : "x" })).toBe(false);
  });
});
