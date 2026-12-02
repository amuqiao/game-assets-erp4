// perf 门槛数据（test/perf/candidate-cpu.json）与 B2-0014 §4 表格一致：样本是 testset-v3 每个尺寸按文件名排序的前
// 2 张画，门槛逐行相同。
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const gates = JSON.parse(readFileSync(new URL("../perf/candidate-cpu.json", import.meta.url), "utf8")) as {
  samples: { artwork: string; gate_cpu_s: number | null }[];
};
const adr = readFileSync(new URL("../../docs/adr/0014-testsets-benchmark-calibration.md", import.meta.url), "utf8");
const testset = readdirSync(new URL("../../docs/research/assets/prompt-tuning/testset-v3/", import.meta.url))
  .filter((f) => /^s\d+x\d+_.+\.png$/.test(f))
  .sort();

/** `s38x52_城市夜景.png` → `38×52 / 城市夜景`（ADR 表格的写法）。 */
const label = (artwork: string) => {
  const m = /^s(\d+)x(\d+)_(.+)\.png$/.exec(artwork);
  if (m === null) throw new Error(artwork);
  return `${m[1]}×${m[2]} / ${m[3]}`;
};

describe("candidate CPU gates", () => {
  test("samples are the first two artworks of each testset-v3 size", () => {
    const sizes = [...new Set(testset.map((f) => f.split("_")[0]))];
    const expected = sizes.flatMap((s) => testset.filter((f) => f.startsWith(`${s}_`)).slice(0, 2));
    expect(gates.samples.map((s) => s.artwork)).toEqual(expected);
  });

  test("the data file matches the B2-0014 §4 table row by row", () => {
    const head = "| 样本（尺寸 / 画作） | 单候选 build + measure CPU 秒门槛 |";
    const at = adr.indexOf(head);
    expect(at).toBeGreaterThan(0);
    const rows = adr
      .slice(at)
      .split("\n")
      .slice(2)
      .filter((_, i, all) => all.slice(0, i + 1).every((l) => l.startsWith("|")))
      .map((line) => line.split("|").map((cell) => cell.trim()));
    const table = rows.map(([, sample, gate]) => [sample, gate === "" || gate === "待校准" ? null : Number(gate)]);
    expect(table).toEqual(gates.samples.map((s) => [label(s.artwork), s.gate_cpu_s]));
  });
});
