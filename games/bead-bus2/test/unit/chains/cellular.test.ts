// 像素画链路「元胞斑块」（B2-0016 §7）：两标签、门槛 5 的多数表决就是 B5678/S45678；斑块场可复现；链路同参数同种子
// 同网格、尺寸与调色板键合法、铺满无空格、加候选数不改前面的候选。
import { describe, expect, test } from "vitest";
import { patchField, regions, vote } from "../../../src/server/art/chains/cellular/automaton.ts";
import { CellularParams, cellularCandidates } from "../../../src/server/art/chains/cellular/index.ts";
import { artSizeByKey } from "../../../src/server/art/sizes.ts";
import { PALETTE } from "../../../src/shared/palette.ts";
import { SplitMix64 } from "../../../src/shared/random.ts";

const KEYS = new Set(PALETTE.map((c) => c.key));

/** B5678/S45678 的直接定义：活邻居（8 邻，界外算死）≥5 则生，活格 ≥4 则存活。 */
function caveStep(field: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(field.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let alive = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < w && ny < h) alive += field[nx + ny * w] as number;
        }
      const self = field[x + y * w] === 1;
      out[x + y * w] = (self && alive >= 4) || (!self && alive >= 5) ? 1 : 0;
    }
  return out;
}

describe("automaton", () => {
  test("two labels with threshold 5 is the B5678/S45678 cave rule away from the border", () => {
    // 边上的格两者对界外的处理不同（表决不计界外票，洞穴规则把界外当死格），只比内部。
    const rng = new SplitMix64(3n);
    const [w, h] = [12, 10];
    const field = Uint8Array.from({ length: w * h }, () => rng.below(2));
    const a = vote(field, w, h, 2, 5, 1);
    const b = caveStep(field, w, h);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) expect(a[x + y * w]).toBe(b[x + y * w]);
  });

  test("patch fields are reproducible and use only the given labels", () => {
    const options = { width: 38, height: 52, labels: 4, levels: 3, jitter: 0.4, iterations: 2, threshold: 5 };
    const a = patchField(options, new SplitMix64(9n));
    expect(patchField(options, new SplitMix64(9n))).toEqual(a);
    expect(a.every((l) => l < 4)).toBe(true);
  });

  test("regions are 4-connected same-label components", () => {
    const field = Uint8Array.from([0, 0, 1, 1, 0, 1, 0, 1, 1]);
    const { id, count } = regions(field, 3, 3);
    expect(count).toBe(4);
    expect(id[0]).toBe(id[1]);
    expect(id[2]).toBe(id[5]);
    expect(id[2]).not.toBe(id[4]);
  });
});

describe("art_cellular candidates", () => {
  const size = artSizeByKey("s38x52");

  test("same params and seed give the same grids; more candidates keep the earlier ones", () => {
    const a = cellularCandidates(CellularParams.parse({ candidates: 3 }), size, 11);
    expect(cellularCandidates(CellularParams.parse({ candidates: 3 }), size, 11)).toEqual(a);
    expect(cellularCandidates(CellularParams.parse({ candidates: 4 }), size, 11).slice(0, 3)).toEqual(a);
  });

  test.each(["s38x52", "s30x32"])("grids fill %s with palette keys", (key) => {
    const s = artSizeByKey(key);
    for (const c of cellularCandidates(CellularParams.parse({ size: key, candidates: 4 }), s, 5)) {
      expect(c.grid.rows).toHaveLength(s.height);
      for (const row of c.grid.rows) {
        expect(row).toHaveLength(s.width);
        for (const ch of row) expect(KEYS.has(ch)).toBe(true);
      }
    }
  });
});
