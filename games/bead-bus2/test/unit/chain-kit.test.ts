// 像素画链路底座（B2-0016 §7）：竞品基准换算、与竞品对比图合法；底座按评估器挑选并落件，链路名与版本进属性。
import { reportProblems } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { finishChain } from "../../src/server/art/chains/kit.ts";
import {
  BENCHMARK_METRICS,
  benchmarkChart,
  benchmarkPosition,
  CHAIN_INFOS,
  RIVAL_BENCHMARK,
} from "../../src/server/index.ts";
import { ART_TITLE_MAX } from "../../src/server/job-schemas.ts";

const ctx = {
  fail: (code: string, detail: string): never => {
    throw new Error(`${code}: ${detail}`);
  },
};
const stripes = (n: number) => ({
  width: 38,
  height: 52,
  rows: Array.from({ length: 52 }, (_, y) =>
    Array.from({ length: 38 }, (_, x) => "jouqwlabcdef"[(Math.floor(x / 3) + Math.floor(y / n)) % 12]).join(""),
  ),
});
const common = { size: "s38x52", candidates: 2, count: 1, pick_craft: "profile" };

describe("benchmark", () => {
  test("every benchmark metric has a rival band and P10 maps to 0, P90 to 1", () => {
    for (const m of BENCHMARK_METRICS) {
      const [p10, , p90] = RIVAL_BENCHMARK[m.key] as readonly number[];
      if ((p90 as number) > (p10 as number)) {
        expect(benchmarkPosition(m.key, p10 as number)).toBeCloseTo(0, 9);
        expect(benchmarkPosition(m.key, p90 as number)).toBeCloseTo(1, 9);
      }
    }
  });

  test("the comparison chart is a valid report block", () => {
    const values = Object.fromEntries(
      BENCHMARK_METRICS.map((m) => [m.key, (RIVAL_BENCHMARK[m.key] as readonly number[])[1]]),
    );
    const doc = { blocks: [benchmarkChart([{ label: "x", values: values as never }])] };
    expect(reportProblems(new TextEncoder().encode(JSON.stringify(doc)))).toEqual([]);
  });

  test("the chart stays valid with many picked artworks under long titles", () => {
    const values = Object.fromEntries(
      BENCHMARK_METRICS.map((m) => [m.key, (RIVAL_BENCHMARK[m.key] as readonly number[])[1]]),
    );
    const picked = Array.from({ length: 6 }, (_, i) => ({ label: `${"名".repeat(ART_TITLE_MAX - 1)}${i}`, values }));
    const doc = { blocks: [benchmarkChart(picked as never)] };
    expect(reportProblems(new TextEncoder().encode(JSON.stringify(doc)))).toEqual([]);
  });
});

describe("finishChain", () => {
  test("picks by the evaluator and records the chain on the artwork", () => {
    const chain = CHAIN_INFOS[0] as (typeof CHAIN_INFOS)[number];
    const out = finishChain(ctx, chain, common, 7, [
      { grid: stripes(2), fidelity: null, detail: "a" },
      { grid: stripes(9), fidelity: null, detail: "b" },
    ]);
    expect(out.items).toHaveLength(1);
    expect(out.items[0]?.attributes).toMatchObject({
      chain: chain.key,
      chain_version: chain.version,
      pick_craft: "profile",
    });
  });

  test("a long candidate title is cut to the declared artwork title limit", () => {
    const chain = CHAIN_INFOS[0] as (typeof CHAIN_INFOS)[number];
    const title = "A very long English subject name for a sprite";
    const out = finishChain(ctx, chain, common, 7, [{ grid: stripes(2), fidelity: null, detail: "a", title }]);
    expect(out.items[0]?.attributes.title).toBe(title.slice(0, ART_TITLE_MAX));
  });

  test("fails with the reasons when no candidate is admitted", () => {
    const chain = CHAIN_INFOS[0] as (typeof CHAIN_INFOS)[number];
    expect(() =>
      finishChain(ctx, chain, common, 7, [{ grid: stripes(2), fidelity: null, detail: "a", problems: ["坏"] }]),
    ).toThrow(/BEAD_BUS2_ARTWORK_NOT_ADMITTED: 候选 1：坏/);
  });
});
