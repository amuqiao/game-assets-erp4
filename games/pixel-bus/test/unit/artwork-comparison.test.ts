import { expect, test } from "vitest";
import { summarizeComparison } from "../../labs/artwork/comparison.ts";
import { LabManifest, type Manifest, type Result } from "../../labs/artwork/contracts.ts";
import { renderReport } from "../../labs/artwork/report.ts";

type Sample = Manifest["samples"][number];
const CARD = "0193a000-0000-7000-8000-000000000001";
const OTHER_CARD = "0193a000-0000-7000-8000-000000000002";
const SHA = "0".repeat(64);
const evaluated = {
  admitted: true,
  problems: [],
  picture_model: "test-picture-v1",
  picture_hit: true,
  picture_loss: 0,
  readings: {},
};
function result(patch: Partial<Result> = {}): Result {
  return {
    processor: "native",
    version: "n1",
    status: "READY",
    file: "result.png",
    actual_size: [38, 52],
    sha256: SHA,
    evaluation: evaluated,
    ...patch,
  };
}
function sample(id: string, source: Partial<Sample["source"]> = {}, results: Result[] = [result()]): Sample {
  return {
    id,
    title: "同名画作",
    source: {
      usage: "candidate",
      strategy: "source-a",
      version: "s1",
      description: "一个主体",
      role: "whole",
      cost_usd: 0.1,
      ...source,
    },
    original: { file: `${id}.png`, sha256: SHA },
    results,
  };
}
function manifest(samples: Sample[]): Manifest {
  return LabManifest.parse({
    version: 1,
    run_id: "comparison",
    size: "s38x52",
    colors: 16,
    transparent: false,
    samples,
  });
}

test("source attempts and fees count every sample once across several processors and retain source failures", () => {
  const failed = sample("failure", { cost_usd: null }, []);
  delete failed.original;
  failed.error = "供应商未返回图片";
  const summary = summarizeComparison(
    manifest([
      sample("one", {}, [result(), result({ processor: "erp4", version: "e1" })]),
      sample("two", {}, []),
      failed,
      sample("reference", { usage: "reference", cost_usd: 100 }),
      sample("sprite", { role: "sprite", cost_usd: 100 }),
      sample("backdrop", { role: "backdrop", cost_usd: 100 }),
    ]),
  );
  expect(summary.sources).toEqual([
    {
      strategy: "source-a",
      version: "s1",
      attempts: 3,
      received: 2,
      failed: 1,
      unfinished: 1,
      knownCostUsd: 0.2,
      unknownCosts: 1,
    },
  ]);
  expect(summary.processors).toHaveLength(2);
  expect(summary.processors.map((r) => r.attempts)).toEqual([1, 1]);
});

test("source and processor versions have independent denominators and unevaluated failures are never picture misses", () => {
  const summary = summarizeComparison(
    manifest([
      sample("one"),
      sample("two", {}, [{ processor: "native", version: "n1", status: "FAILED", error: "offline" }]),
      sample("three", {}, [
        { processor: "native", version: "n1", status: "REJECTED", actual_size: [38, 53], error: "size" },
      ]),
      sample("four", {}, [result({ evaluation: { ...evaluated, picture_hit: false } })]),
      sample("five", {}, [result({ version: "n2" })]),
      sample("six", { version: "s2" }),
    ]),
  );
  expect(summary.sources).toHaveLength(2);
  expect(summary.processors).toHaveLength(3);
  expect(summary.processors[0]).toEqual({
    strategy: "source-a",
    sourceVersion: "s1",
    processor: "native",
    processorVersion: "n1",
    attempts: 4,
    exactSize: 2,
    ready: 2,
    rejected: 1,
    failed: 1,
    evaluated: 2,
    pictureHits: 1,
  });
});

test("only exact creative card identities pair eligible whole pictures and same titles do not imply a pair", () => {
  const input = manifest([
    sample("one", { creative_card: CARD }),
    sample("two", { creative_card: CARD, strategy: "source-b" }),
    sample("unpaired-one"),
    sample("unpaired-two"),
    sample("different-card", { creative_card: OTHER_CARD }),
    sample("reference", { creative_card: CARD, usage: "reference" }),
    sample("sprite", { creative_card: CARD, role: "sprite" }),
  ]);
  const summary = summarizeComparison(input);
  expect(summary.cards.map((g) => [g.card, g.samples.map((s) => s.id)])).toEqual([[CARD, ["one", "two"]]]);
  expect(summary.withoutCard).toBe(2);
  expect(summary.singletons).toBe(1);
  const html = renderReport(input);
  expect(html).toContain('class="pair-options"');
  expect(html).toContain('class="pair-option"');
  expect(html).toContain("候选 1");
  expect(html).toContain("候选 2");
  expect(html).toContain("揭示来源与结果");
  expect(html).toContain("逐图记录");
  expect(html).toContain("--sample two --processor native");
  expect(html).not.toContain("--sample reference --processor native");
});

test("duplicate sample identities are rejected instead of silently duplicating attempts and costs", () => {
  const one = sample("same-id");
  expect(() => summarizeComparison(manifest([one, one]))).toThrow("Duplicate experiment sample");
});

test("unknown fees remain unknown while measured free calls are displayed as zero", () => {
  const unknown = renderReport(manifest([sample("unknown", { cost_usd: null })]));
  expect(unknown).toContain("费用未知");
  expect(unknown).not.toContain("$0");
  const free = renderReport(manifest([sample("free", { cost_usd: 0 })]));
  expect(free).toContain("$0");
  expect(free).not.toContain("次费用未知");
});

test("an unpaired report retains individual diagnostics and escapes comparison labels and source failures", () => {
  const one = sample("unsafe", { strategy: '<script>alert("source")</script>' });
  one.title = '<script>alert("title")</script>';
  const html = renderReport(manifest([one]));
  expect(html).toContain("本轮尚无同一创意卡的多份候选");
  expect(html).toContain("机器读数");
  expect(html).toContain("转入素材库 · 先预检");
  expect(html).toContain("生产依据");
  expect(html).toContain(SHA);
  expect(html).toContain("&lt;script&gt;");
  expect(html).not.toContain("<script>");
});
