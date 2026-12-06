// 像素画链路「噪声抖动」（B2-0016 §7）：多倍频值噪声（value noise，Perlin 1985 一脉的格点插值噪声）分层量化到若干调色板色，
// 层与层的交界用 Bayer 有序抖动（ordered dithering，Bayer 1973）过渡——像素画里常见的抖动点缀。纯程序、免费、确定。
// 也是链路底座（`kit.ts`）的第一条验证链路。
import { z } from "@erp4/sdk";
import { PALETTE } from "../../../../shared/palette.ts";
import { SplitMix64, splitMix64 } from "../../../../shared/random.ts";
import { type ChainCandidate, type ChainInfo, chainParams, defineLeafChain } from "../kit.ts";

export const NOISE_DITHER: ChainInfo = {
  key: "art_noise_dither",
  title: "噪声抖动",
  version: 1,
  source_kind: "procedural",
};

const Params = chainParams(
  {
    colors: z
      .int()
      .min(6)
      .max(16)
      .default(11)
      .meta({ title: "颜色数", description: "用几种调色板色（6–16，默认 11）" }),
    scale: z
      .number()
      .min(2)
      .max(24)
      .default(6)
      .meta({ title: "噪声尺度", description: "最粗一层噪声的格点间距（格，2–24，默认 6）；越小色块越碎" }),
    dither: z
      .number()
      .min(0)
      .max(1)
      .default(0.6)
      .meta({ title: "抖动强度", description: "层交界处 Bayer 有序抖动的幅度（0–1，0 即硬边，默认 0.6）" }),
  },
  { candidates: { min: 1, max: 16, default: 4 }, count: 1 },
);
type P = z.output<typeof Params>;

/** 4×4 Bayer 矩阵（0–15）。 */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5] as const;
const unit = (rng: SplitMix64) => Number(rng.next() >> 11n) / 2 ** 53;

/** 三个倍频的值噪声，归一到 [0, 1)。 */
function valueNoise(width: number, height: number, scale: number, rng: SplitMix64): Float64Array {
  const out = new Float64Array(width * height);
  let amp = 1;
  let total = 0;
  for (let octave = 0; octave < 3; octave++) {
    const step = Math.max(1, scale / 2 ** octave);
    const gw = Math.ceil(width / step) + 2;
    const gh = Math.ceil(height / step) + 2;
    const lattice = Float64Array.from({ length: gw * gh }, () => unit(rng));
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const fx = x / step;
        const fy = y / step;
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const tx = fx - x0;
        const ty = fy - y0;
        const at = (i: number, j: number) => lattice[j * gw + i] as number;
        const top = at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx;
        const bottom = at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx;
        out[y * width + x] = (out[y * width + x] as number) + amp * (top * (1 - ty) + bottom * ty);
      }
    total += amp;
    amp /= 2;
  }
  // 按秩归一（直方图均衡）：各层面积大致相等，量化后每色都有珠子。
  const order = Array.from(out.keys()).sort((a, b) => (out[a] as number) - (out[b] as number) || a - b);
  order.forEach((cell, rank) => {
    out[cell] = rank / order.length;
  });
  void total;
  return out;
}

function candidate(p: P, width: number, height: number, seed: bigint): ChainCandidate {
  const [paletteSeed, noiseSeed] = splitMix64(seed, 2) as [bigint, bigint];
  const prng = new SplitMix64(paletteSeed);
  const keys = PALETTE.map((c) => c.key);
  for (let i = keys.length - 1; i > 0; i--) {
    const j = prng.below(i + 1);
    [keys[i], keys[j]] = [keys[j] as string, keys[i] as string];
  }
  const colors = keys.slice(0, p.colors);
  const field = valueNoise(width, height, p.scale, new SplitMix64(noiseSeed));
  const rows = Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => {
      const threshold = ((BAYER[(y % 4) * 4 + (x % 4)] as number) + 0.5) / 16 - 0.5;
      const v = (field[y * width + x] as number) * p.colors + threshold * p.dither;
      return colors[Math.min(p.colors - 1, Math.max(0, Math.floor(v)))] as string;
    }).join(""),
  );
  return {
    grid: { width, height, rows },
    fidelity: null,
    detail: `${p.colors} 色、尺度 ${p.scale}、抖动 ${p.dither}`,
  };
}

export const artNoiseDither = defineLeafChain(
  {
    ...NOISE_DITHER,
    description:
      "多倍频值噪声分层量化到若干调色板色，层交界用 Bayer 有序抖动过渡；出若干候选（默认 4），共用评估器评估、共用选择器挑选后落件。免费、同参数同种子同图",
  },
  Params,
  (p, size, seed) => splitMix64(BigInt(seed), p.candidates).map((s) => candidate(p, size.width, size.height, s)),
);
