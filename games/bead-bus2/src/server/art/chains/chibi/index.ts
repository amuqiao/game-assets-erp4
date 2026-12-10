// 像素画链路「程序 Q 版」（B2-0016 §7）：左右对称的 Q 版角色模板（椭圆部件、五官、内侧 1 珠描边、下外缘阴影）叠在值噪声
// 色带背景上（相邻色带异色、部分交界描彩线、大色块再分），少量孤点高光。做法与旋钮见 `generate.ts`。纯程序、免费、确定。
// 思路参考 Dave Bollinger 的 Pixel Robots / pixel-sprite-generator（对称模板 + 自动描边）与值噪声 fBm 色带。
import { z } from "@erp4/sdk";
import { SplitMix64, splitMix64 } from "../../../../shared/core/random.ts";
import { type ChainCandidate, type ChainInfo, chainParams, defineLeafChain } from "../kit.ts";
import { CHIBI_DEFAULT, CHIBI_RECOMMENDED, type ChibiKnobs, generateChibi } from "./generate.ts";

export const CHIBI: ChainInfo = { key: "art_chibi", title: "程序 Q 版", version: 1, source_kind: "procedural" };

/** 对外开放的旋钮：给定值就用，不填按候选在推荐区间里抽；其余旋钮总在推荐区间里抽。 */
const knob = (key: "colors" | "subject_scale" | "sparkle", title: string, description: string) => {
  const [lo, hi] = CHIBI_RECOMMENDED[key];
  const base =
    key === "colors"
      ? z.int().min(6).max(16)
      : z
          .number()
          .min(0)
          .max(key === "sparkle" ? 0.06 : 1.3);
  return base.optional().meta({ title, description: `${description}；不填按候选在 ${lo}–${hi} 里抽` });
};

const Params = chainParams(
  {
    colors: knob("colors", "颜色数", "含描边色，6–16，按预算精确命中"),
    subject_scale: knob("subject_scale", "主体尺度", "主体占画面的比例感，0–1.3"),
    sparkle: knob("sparkle", "高光密度", "孤点高光数 ÷ 总格数，0–0.06；太高会让孤点落进平坦色块"),
  },
  { candidates: { min: 1, max: 16, default: 8 }, count: 1 },
);
type P = z.output<typeof Params>;

/** 整数旋钮：抽到后取整。 */
const INTEGER_KNOBS: ReadonlySet<keyof ChibiKnobs> = new Set(["colors", "bg_bands", "outline"]);

/** 一个候选的旋钮：给定的用给定值，其余在推荐区间里按子流均匀抽（键序固定，前缀稳定）。 */
export function chibiKnobs(p: Pick<P, "colors" | "subject_scale" | "sparkle">, rng: SplitMix64): ChibiKnobs {
  const out: Record<string, number> = {};
  for (const key of Object.keys(CHIBI_DEFAULT) as (keyof ChibiKnobs)[]) {
    const [lo, hi] = CHIBI_RECOMMENDED[key];
    const u = Number(rng.next() >> 11n) / 2 ** 53;
    const drawn = lo + (hi - lo) * u;
    const given = key === "colors" || key === "subject_scale" || key === "sparkle" ? p[key] : undefined;
    out[key] = given ?? (INTEGER_KNOBS.has(key) ? Math.round(drawn) : Math.round(drawn * 1000) / 1000);
  }
  return out as unknown as ChibiKnobs;
}

function candidate(p: P, width: number, height: number, seed: bigint): ChainCandidate {
  const [knobSeed, drawSeed] = splitMix64(seed, 2) as [bigint, bigint];
  const knobs = chibiKnobs(p, new SplitMix64(knobSeed));
  const { grid } = generateChibi(width, height, knobs, drawSeed);
  return {
    grid,
    fidelity: null,
    detail: `${knobs.colors} 色、主体 ${knobs.subject_scale}、色带 ${knobs.bg_bands} 档、高光 ${knobs.sparkle}`,
  };
}

export const artChibi = defineLeafChain(
  {
    ...CHIBI,
    description:
      "左右对称的 Q 版角色（深色描边、阴影、五官）叠在值噪声色带背景上，少量高光点缀；出若干候选（默认 8），共用评估器评估、共用选择器挑选后落件。免费、同参数同种子同图",
  },
  Params,
  (p, size, seed) => splitMix64(BigInt(seed), p.candidates).map((s) => candidate(p, size.width, size.height, s)),
);
