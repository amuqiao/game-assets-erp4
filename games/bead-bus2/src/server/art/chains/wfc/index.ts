// 像素画链路「波函数坍缩」（B2-0016 §7）：重叠模型 WFC（Gumin 2016）从手画的小样例花纹学 N×N 模式，铺满整张画作背景；
// 再按种子盖一个带 1 珠黑描边的大主体剪影（`subject.ts`），保证有清楚的轮廓。纯程序、免费、确定。
// 每个候选种子分四条子流：选样例、换色、WFC、主体。WFC 矛盾时按 WFC 子流的前 `MAX_ATTEMPTS` 个种子依次重启（原实现
// Program 也是换种子重试有限次）；仍失败则候选如实拒收（背景退为样例底色，只供报告展示）。
import { choice, z } from "@erp4/sdk";
import { SplitMix64, splitMix64 } from "../../../../shared/random.ts";
import type { ArtSize } from "../../sizes.ts";
import { type ChainCandidate, type ChainInfo, chainParams, defineLeafChain } from "../kit.ts";
import { SAMPLE_KEYS, SAMPLES, type SampleKey } from "./samples.ts";
import { drawSubject } from "./subject.ts";
import { overlappingModel, wfcRun } from "./wfc.ts";

export const WFC: ChainInfo = { key: "art_wfc", title: "波函数坍缩", version: 1, source_kind: "procedural" };

/** 矛盾后最多重启几次（含第一次）。 */
export const MAX_ATTEMPTS = 10;

export const WfcParams = chainParams(
  {
    pattern: choice({ auto: "按种子选", ...Object.fromEntries(SAMPLE_KEYS.map((k) => [k, SAMPLES[k].title])) })
      .default("auto")
      .meta({ title: "背景样例", description: "WFC 学哪张手画样例；默认每个候选按种子选" }),
    n: z
      .int()
      .min(2)
      .max(4)
      .default(4)
      .meta({ title: "模式边长", description: "WFC 的 N×N 模式边长（2–4，默认 4）；越大越贴近样例、越容易矛盾" }),
    subject_scale: z
      .number()
      .min(0.5)
      .max(1)
      .default(1)
      .meta({ title: "主体大小", description: "主体相对画面短边的大小（0.5–1，默认 1）" }),
  },
  { candidates: { min: 1, max: 16, default: 4 }, count: 1 },
);
type P = z.output<typeof WfcParams>;

/** 换色分组：同组内换，保持明暗关系；`a` 黑与 `d` 白不换。 */
const GROUPS = [
  ["b", "i", "k", "r", "v"],
  ["c", "e", "m", "x"],
  ["f", "g", "h", "j", "l", "n", "o", "p", "q", "s", "t", "u", "w", "y"],
] as const;

function recolor(rows: readonly string[], rng: SplitMix64): { rows: string[]; map: Map<string, string> } {
  const map = new Map<string, string>();
  for (const group of GROUPS) {
    const free: string[] = [...group];
    for (const key of new Set(rows.join("")))
      if ((group as readonly string[]).includes(key)) map.set(key, free.splice(rng.below(free.length), 1)[0] as string);
  }
  return { rows: rows.map((r) => [...r].map((c) => map.get(c) ?? c).join("")), map };
}

/** 点缀色可换成的亮色。 */
const BRIGHT = ["f", "j", "l", "n", "o", "p", "q", "s", "t", "u", "w", "y"] as const;
/** 每块点缀换几种颜色。 */
const ACCENT_COLORS = 3;

/** 彩纸屑式点缀：`keys` 颜色的每个四连通块各自从 `pool` 里抽一色。 */
function confetti(rows: readonly string[], keys: ReadonlySet<string>, pool: readonly string[], rng: SplitMix64) {
  const height = rows.length;
  const width = (rows[0] as string).length;
  const out = rows.map((r) => r.split(""));
  const seen = new Uint8Array(width * height);
  for (let start = 0; start < width * height; start++) {
    const key = (rows[Math.floor(start / width)] as string)[start % width] as string;
    if (seen[start] === 1 || !keys.has(key)) continue;
    const color = pool[rng.below(pool.length)] as string;
    const queue = [start];
    seen[start] = 1;
    for (let head = 0; head < queue.length; head++) {
      const at = queue[head] as number;
      const x = at % width;
      const y = Math.floor(at / width);
      (out[y] as string[])[x] = color;
      for (const [nx, ny] of [
        [x - 1, y],
        [x + 1, y],
        [x, y - 1],
        [x, y + 1],
      ] as const) {
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const n = nx + ny * width;
        if (seen[n] === 1 || (rows[ny] as string)[nx] !== key) continue;
        seen[n] = 1;
        queue.push(n);
      }
    }
  }
  return out.map((r) => r.join(""));
}

function candidate(p: P, width: number, height: number, seed: bigint): ChainCandidate {
  const [sampleSeed, colorSeed, wfcSeed, subjectSeed] = splitMix64(seed, 4) as [bigint, bigint, bigint, bigint];
  const key: SampleKey =
    p.pattern === "auto"
      ? (SAMPLE_KEYS[new SplitMix64(sampleSeed).below(SAMPLE_KEYS.length)] as SampleKey)
      : (p.pattern as SampleKey);
  const sample = SAMPLES[key];
  const colorRng = new SplitMix64(colorSeed);
  const { rows, map } = recolor(sample.rows, colorRng);
  const accents = new Set(sample.accents.map((k) => map.get(k) ?? k));
  const free = BRIGHT.filter((c) => !rows.some((r) => r.includes(c)) || accents.has(c));
  const pool = Array.from(
    { length: Math.min(ACCENT_COLORS, free.length) },
    () => free.splice(colorRng.below(free.length), 1)[0] as string,
  );
  const model = overlappingModel({ rows }, { n: p.n, periodicInput: true, symmetry: sample.symmetry });
  let background: string[] | null = null;
  let attempts = 0;
  for (const s of splitMix64(wfcSeed, MAX_ATTEMPTS)) {
    attempts++;
    background = wfcRun(model, { width, height, periodic: false }, new SplitMix64(s));
    if (background !== null) break;
  }
  const failed = background === null;
  const base =
    background === null
      ? Array.from({ length: height }, () => ((rows[0] as string)[0] as string).repeat(width))
      : confetti(background, accents, pool, colorRng);
  const used = new Set(base.join(""));
  const { rows: out, kind } = drawSubject(base, p.subject_scale, used, new SplitMix64(subjectSeed));
  return {
    grid: { width, height, rows: out },
    fidelity: null,
    detail: `样例 ${sample.title}、N=${p.n}、主体 ${kind}、WFC 第 ${attempts} 次${failed ? "仍矛盾" : "成功"}`,
    ...(failed ? { problems: [`波函数坍缩矛盾：重启 ${MAX_ATTEMPTS} 次仍失败`] } : {}),
  };
}

/** 全部候选：候选种子是 `splitMix64(seed, candidates)` 的前缀（加候选数不改前面的候选）。 */
export function wfcCandidates(p: P, size: ArtSize, seed: number): ChainCandidate[] {
  return splitMix64(BigInt(seed), p.candidates).map((s) => candidate(p, size.width, size.height, s));
}

export const artWfc = defineLeafChain(
  {
    ...WFC,
    description:
      "重叠模型波函数坍缩从手画小样例花纹学 N×N 模式铺满背景，再盖一个带黑描边的大主体剪影；出若干候选（默认 4），共用评估器评估、共用选择器挑选后落件。免费、同参数同种子同图",
  },
  WfcParams,
  wfcCandidates,
);
