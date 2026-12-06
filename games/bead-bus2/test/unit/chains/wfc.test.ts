// 像素画链路「波函数坍缩」（B2-0016 §7）：WFC 核心可复现、输出的每个 N×N 窗都是样例里的模式、矛盾如实返回；
// 链路同参数同种子同网格、尺寸与调色板键合法、铺满无空格、加候选数不改前面的候选。
import { describe, expect, test } from "vitest";
import { WfcParams, wfcCandidates } from "../../../src/server/art/chains/wfc/index.ts";
import { SAMPLE_KEYS, SAMPLES } from "../../../src/server/art/chains/wfc/samples.ts";
import { overlappingModel, wfcRun } from "../../../src/server/art/chains/wfc/wfc.ts";
import { artSizeByKey } from "../../../src/server/art/sizes.ts";
import { PALETTE } from "../../../src/shared/palette.ts";
import { SplitMix64 } from "../../../src/shared/random.ts";

const KEYS = new Set(PALETTE.map((c) => c.key));
const SAMPLE = { rows: ["aab.", "abb.", "....", "b..a"].map((r) => r.replaceAll(".", "c")) };

/** 网格里所有 N×N 窗（环绕时包括跨边的窗）。 */
function windows(rows: readonly string[], n: number, wrap: boolean): Set<string> {
  const h = rows.length;
  const w = (rows[0] as string).length;
  const out = new Set<string>();
  for (let y = 0; y < (wrap ? h : h - n + 1); y++)
    for (let x = 0; x < (wrap ? w : w - n + 1); x++) {
      let key = "";
      for (let dy = 0; dy < n; dy++) for (let dx = 0; dx < n; dx++) key += (rows[(y + dy) % h] as string)[(x + dx) % w];
      out.add(key);
    }
  return out;
}

describe("overlapping WFC", () => {
  test("pattern weights count every sample window once per symmetry", () => {
    const model = overlappingModel(SAMPLE, { n: 2, periodicInput: true, symmetry: 2 });
    const total = model.weights.reduce((a, b) => a + b, 0);
    expect(total).toBe(16 * 2);
    expect(new Set(model.patterns.map((p) => p.join(","))).size).toBe(model.patterns.length);
  });

  test("same seed, same output", () => {
    const model = overlappingModel(SAMPLES.bricks, { n: 3, periodicInput: true, symmetry: 1 });
    const run = () => wfcRun(model, { width: 20, height: 24, periodic: false }, new SplitMix64(42n));
    expect(run()).not.toBeNull();
    expect(run()).toEqual(run());
  });

  test("every N×N window of the output is a sample pattern", () => {
    for (const key of SAMPLE_KEYS) {
      const sample = SAMPLES[key];
      const model = overlappingModel(sample, { n: 3, periodicInput: true, symmetry: 1 });
      let rows: string[] | null = null;
      for (let s = 1n; rows === null && s < 20n; s++)
        rows = wfcRun(model, { width: 24, height: 20, periodic: false }, new SplitMix64(s));
      expect(rows, key).not.toBeNull();
      const allowed = windows(sample.rows, 3, true);
      for (const w of windows(rows as string[], 3, false)) expect(allowed.has(w), `${key} ${w}`).toBe(true);
    }
  });

  test("periodic output wraps: windows across the edges are sample patterns too", () => {
    const model = overlappingModel(SAMPLE, { n: 2, periodicInput: true, symmetry: 1 });
    let rows: string[] | null = null;
    for (let s = 1n; rows === null && s < 20n; s++)
      rows = wfcRun(model, { width: 8, height: 8, periodic: true }, new SplitMix64(s));
    expect(rows).not.toBeNull();
    const allowed = windows(SAMPLE.rows, 2, true);
    for (const w of windows(rows as string[], 2, true)) expect(allowed.has(w), w).toBe(true);
  });

  test("a contradiction is returned as null", () => {
    // 非周期取窗、N 等于样例边长：只有一个模式，它与自己错位不相容，任何方向都没有邻居。
    const model = overlappingModel({ rows: ["abc", "def", "ghi"] }, { n: 3, periodicInput: false, symmetry: 1 });
    expect(wfcRun(model, { width: 6, height: 6, periodic: false }, new SplitMix64(1n))).toBeNull();
  });
});

describe("art_wfc candidates", () => {
  const size = artSizeByKey("s38x52");
  const params = WfcParams.parse({ candidates: 3 });

  test("same params and seed give the same grids; more candidates keep the earlier ones", () => {
    const a = wfcCandidates(params, size, 11);
    expect(wfcCandidates(params, size, 11)).toEqual(a);
    const more = wfcCandidates(WfcParams.parse({ candidates: 4 }), size, 11);
    expect(more.slice(0, 3)).toEqual(a);
  });

  test.each(["s38x52", "s24x28"])("grids fill %s with palette keys and carry a dark outline", (key) => {
    const s = artSizeByKey(key);
    for (const c of wfcCandidates(WfcParams.parse({ size: key, candidates: 4 }), s, 5)) {
      expect(c.grid.width).toBe(s.width);
      expect(c.grid.rows).toHaveLength(s.height);
      for (const row of c.grid.rows) {
        expect(row).toHaveLength(s.width);
        for (const ch of row) expect(KEYS.has(ch)).toBe(true);
      }
      expect(c.grid.rows.join("")).toContain("a");
    }
  });
});
