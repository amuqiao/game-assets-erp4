// 求解与读数的性能门槛（B2-0014 §4，暂定；超出先查原因，不放宽数值）：按预设尺寸分组——
//   单次评估（快档，含 L2）p95：17×18 / 24×28 ≤ 20 ms、30×32 ≤ 100 ms、38×42 ≤ 200 ms、38×52 ≤ 400 ms；
//   精测（含 L1、L2 各 512 局）p95：≤ 2 s、≤ 10 s、≤ 30 s、≤ 30 s；精测未知比例：0、≤ 5%、≤ 20%、≤ 20%。
// 关卡集：测试集 testset-v3（docs/research/assets/prompt-tuning/testset-v3/，13 张，B2-0014 §2），规格用主力预设
// `regular`（R42；17×18 按 R39 是入门目标）。直接读 PNG、按预设 Smax 拆车队，不经出关准入。
// 「每次评估」口径同 RS-03 §3.3：一个候选的受控加难总耗时 ÷ 评估次数（含修补复核、硬约束、L2 与加测），每张画 4 个
// 候选、每候选至多 40 次评估；读数说不清立即交出的候选也算一次评估。精测：每张画前 2 个候选交出的关。
// 设了环境变量 BEAD_BUS2_PERF_REPORT（文件路径）时，每组的统计与逐画样本追加写进该文件（JSON 行），供 RS-05 汇总。
import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { readArtworkPng } from "../../src/server/index.ts";
import {
  Board,
  beadCounts,
  DEFAULT_LAYOUT,
  deriveFleet,
  drawTarget,
  harden,
  l2,
  preciseReadings,
  resolveSpec,
  type SizeKey,
  STREAMS,
  specPreset,
} from "../../src/shared/index.ts";

const GROUPS: readonly {
  readonly sizes: readonly SizeKey[];
  readonly quickMs: number;
  readonly preciseMs: number;
  readonly unknownShare: number;
}[] = [
  { sizes: ["s17x18", "s24x28"], quickMs: 20, preciseMs: 2_000, unknownShare: 0 },
  { sizes: ["s30x32"], quickMs: 100, preciseMs: 10_000, unknownShare: 0.05 },
  { sizes: ["s38x42"], quickMs: 200, preciseMs: 30_000, unknownShare: 0.2 },
  { sizes: ["s38x52"], quickMs: 400, preciseMs: 30_000, unknownShare: 0.2 },
];

const CANDIDATES = 4;
const EVALUATIONS = 40;
const MEASURED = 2;
const DIR = new URL("../../docs/research/assets/prompt-tuning/testset-v3/", import.meta.url);

interface Sample {
  readonly name: string;
  readonly perEvaluation: number[];
  readonly precise: { ms: number; exact: boolean }[];
  unknownCandidates: number;
}

function sample(file: string): Sample {
  const size = file.split("_")[0] as SizeKey;
  const read = readArtworkPng(new Uint8Array(readFileSync(new URL(file, DIR))));
  if (!("grid" in read)) throw new Error(`${file}: ${read.problems.join("; ")}`);
  const grid = read.grid;
  const spec = resolveSpec(specPreset("regular"), size);
  const fleet = deriveFleet(beadCounts(grid.rows), spec.seatCap);
  const target = drawTarget(spec.difficulty, 1n);
  const out: Sample = { name: file, perEvaluation: [], precise: [], unknownCandidates: 0 };
  for (let i = 0; i < CANDIDATES; i++) {
    const t0 = performance.now();
    const candidate = STREAMS.candidate(1n, i);
    const r = harden({
      grid,
      fleet,
      spec,
      model: l2,
      target,
      layout: DEFAULT_LAYOUT,
      candidate,
      limits: { evaluations: EVALUATIONS },
    });
    out.perEvaluation.push((performance.now() - t0) / r.evaluations);
    if (r.status !== "BUILT") {
      out.unknownCandidates++;
      continue;
    }
    if (i >= MEASURED) continue;
    const board = Board.of({ ...grid, columns: r.columns });
    const t1 = performance.now();
    const p = preciseReadings(board, { model: l2, witness: r.witness, seed: 1, candidate });
    out.precise.push({ ms: performance.now() - t1, exact: p.status === "SOLVED" && p.exact });
  }
  return out;
}

const quantile = (xs: readonly number[], p: number): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))] as number;
};
const round = (v: number) => Math.round(v * 10) / 10;

describe("readings performance gates by preset size (provisional, B2-0014 §4)", () => {
  test.each(GROUPS)(
    "per-evaluation p95, precise p95 and precise unknown share within the gates: $sizes",
    ({ sizes, quickMs, preciseMs, unknownShare }) => {
      const files = readdirSync(DIR).filter((f) => sizes.some((s) => f.startsWith(`${s}_`)) && f.endsWith(".png"));
      expect(files.length).toBeGreaterThan(0);
      const samples = files.sort().map(sample);
      const evaluations = samples.flatMap((s) => s.perEvaluation);
      const precise = samples.flatMap((s) => s.precise);
      const unknown = precise.filter((p) => !p.exact).length / Math.max(1, precise.length);
      const report = JSON.stringify({
        sizes,
        samples: samples.map((s) => ({ ...s, perEvaluation: s.perEvaluation.map(round) })),
      });
      const path = process.env.BEAD_BUS2_PERF_REPORT;
      if (path !== undefined) appendFileSync(path, `${report}\n`);
      console.info(
        JSON.stringify({
          sizes,
          perEvaluation: {
            candidates: evaluations.length,
            p50: round(quantile(evaluations, 0.5)),
            p95: round(quantile(evaluations, 0.95)),
            max: round(Math.max(...evaluations)),
          },
          precise: {
            levels: precise.length,
            p50: round(
              quantile(
                precise.map((p) => p.ms),
                0.5,
              ),
            ),
            p95: round(
              quantile(
                precise.map((p) => p.ms),
                0.95,
              ),
            ),
            unknownShare: unknown,
          },
          readingsUnknownCandidates: samples.map((s) => [s.name, s.unknownCandidates]).filter(([, n]) => n !== 0),
        }),
      );
      expect(quantile(evaluations, 0.95)).toBeLessThanOrEqual(quickMs);
      expect(
        quantile(
          precise.map((p) => p.ms),
          0.95,
        ),
      ).toBeLessThanOrEqual(preciseMs);
      expect(unknown).toBeLessThanOrEqual(unknownShare);
    },
    900_000,
  );
});
