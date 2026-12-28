// 像素画链路「程序 Q 版」（B2-0016 §7）：六种动物的脸型、耳形和固有色，三种手持物与四种表情，
// 叠在色带与远景物件组成的背景上。做法与旋钮见 `generate.ts`。纯程序、免费、确定。
// 绘制继续使用分层形状与自动描边，不依赖额外的通用渲染库。
import { z } from "@erp4/sdk";
import { ART_CRAFT_SIZES, type ArtSize, artSizeByKey } from "../../../../shared/artwork/sizes.ts";
import { SplitMix64, splitMix64 } from "../../../../shared/core/random.ts";
import { type ChainCandidate, type ChainInfo, chainParams, defineLeafChain } from "../kit.ts";
import { CHIBI_DEFAULT, CHIBI_RECOMMENDED, type ChibiKnobs, generateChibi } from "./generate.ts";

export const CHIBI: ChainInfo = {
  key: "art_chibi",
  title: "程序绘制 · Q 版动物",
  version: 4,
  source_kind: "procedural",
};

/** 对外开放的旋钮：给定值就用，不填按候选在推荐区间里抽；其余旋钮总在推荐区间里抽。 */
const knob = (key: "colors" | "subject_scale" | "sparkle", title: string, description: string) => {
  const [lo, hi] = CHIBI_RECOMMENDED[key];
  const base =
    key === "colors"
      ? z.int().min(2).max(16)
      : z
          .number()
          .min(0)
          .max(key === "sparkle" ? 0.06 : 1.3);
  return base.optional().meta({
    title,
    description: key === "colors" ? description : `${description}；不填按候选在 ${lo}–${hi} 里抽`,
  });
};

const Params = chainParams(
  {
    colors: knob("colors", "颜色数", "17×18 为 2–6 色，其余为 6–16 色且不超过画幅上限；留空时按画幅取预算"),
    subject_scale: knob("subject_scale", "主体尺度", "主体占画面的比例感，0–1.3"),
    sparkle: knob("sparkle", "高光密度", "仅适用于场景，17×18 头像请留空。高光数占总格数的比例为 0–0.06"),
  },
  { candidates: { min: 1, max: 16, default: 8 }, count: 1 },
  ART_CRAFT_SIZES.art_chibi,
).superRefine((params, ctx) => {
  const size = artSizeByKey(params.size);
  if (size.composition === "SUBJECT" && params.sparkle !== undefined)
    ctx.addIssue({ code: "custom", path: ["sparkle"], message: "头像没有场景高光，请留空" });
  if (params.colors === undefined) return;
  const range = chibiColorRange(size);
  if (params.colors < range.min || params.colors > range.max)
    ctx.addIssue({
      code: "custom",
      path: ["colors"],
      message: `此画幅的 Q 版绘制颜色预算为 ${range.min}–${range.max} 色`,
    });
});
type P = z.output<typeof Params>;

/** 小头像把有限格子留给轮廓与五官，场景为前景和背景各保留三色。 */
export const chibiColorRange = (size: ArtSize) => ({
  min: size.composition === "SUBJECT" ? size.colors.min : Math.max(6, size.colors.min),
  max: Math.min(16, size.colors.max),
});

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

function candidate(p: P, size: ArtSize, seed: bigint): ChainCandidate {
  const [knobSeed, drawSeed] = splitMix64(seed, 2) as [bigint, bigint];
  const knobs = chibiKnobs(p, new SplitMix64(knobSeed));
  const range = chibiColorRange(size);
  const colors = p.colors ?? Math.min(range.max, Math.max(range.min, knobs.colors));
  const actual = { ...knobs, colors };
  const { grid, title } = generateChibi(size.width, size.height, actual, drawSeed);
  return {
    grid,
    title,
    fidelity: null,
    detail:
      size.composition === "SUBJECT"
        ? `原格头像，${colors} 色预算、主体 ${knobs.subject_scale}，透明留空，保留轮廓与五官`
        : `${colors} 色、主体 ${knobs.subject_scale}、色带 ${knobs.bg_bands} 档、高光 ${knobs.sparkle}`,
  };
}

export const artChibi = defineLeafChain(
  {
    ...CHIBI,
    description: "按画幅免费绘制六种 Q 版动物。17×18 为透明头像，其他画幅为带背景的动物与手持道具。",
  },
  Params,
  (p, size, seed) => splitMix64(BigInt(seed), p.candidates).map((s) => candidate(p, size, s)),
);
