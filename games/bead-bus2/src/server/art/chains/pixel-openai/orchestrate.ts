// 两条 OpenAI 像素画链路共用的编排（B2-0016 §7）：step draw 按种子抽每张的主体（或用手写的英文主体）→ 每个候选一个
// 可选的 `images.generate` 子 Job → 读证据、还原成网格（step restore）→ 共用底座评估、挑选、报告、落件。生图子 Job 的
// 请求形状同插画链路（`imageRequest`）：画布按预设宽高比、质量可选、背景由链路定。
import { choice, type OrchestrationContext, type ProductionOutput, type ReportBlock, z } from "@erp4/sdk";
import { decodePng, PngError, type RgbaImage } from "@erp4/sdk/png";
import { SplitMix64 } from "../../../../shared/random.ts";
import { VOCAB } from "../../../vocab-data.ts";
import { candidateKeys, IMAGES_GENERATE } from "../../jobs.ts";
import { type ArtSize, artSizeByKey } from "../../sizes.ts";
import { type ChainCandidate, type ChainCommon, type ChainInfo, finishChain } from "../kit.ts";

/** 花费不明或熔断：之后不再买，失败不可重试（ADR-0019 §4，同插画链路）。 */
const PURCHASE_STOPPERS = new Set(["COST_UNKNOWN", "IMAGE_PURCHASE_HALTED"]);
/** `images.generate` 的结果：证据与实际调用的模型；形状不对是平台违约。 */
const ImagesResult = z.strictObject({ evidence_id: z.string(), model: z.string() });

/** 两条链路共有的旋钮：手写主体、颜色上限、生图质量。 */
export const PAID_SHAPE = {
  subject_en: z
    .string()
    .min(1)
    .max(200)
    .regex(/^[\x20-\x7e]+$/)
    .optional()
    .meta({ title: "英文主体", description: "画什么（一个可爱的角色或物件）；不填按种子从角色池抽，每张一个" }),
  colors: z.int().min(6).max(19).optional().meta({
    title: "颜色数",
    description:
      "还原后合并到至多几色（6–19），也写进提示词；不填每张按子种子从竞品 38×52 的颜色数分布抽（8–19 色，中位 13）",
  }),
  quality: choice({ low: "低（最便宜）", medium: "中", high: "高" })
    .default("low")
    .meta({ title: "生图质量", description: "images.generate 的质量（默认 low，最便宜）" }),
};

export interface PaidCommon extends ChainCommon {
  readonly subject_en?: string | undefined;
  readonly colors?: number | undefined;
  readonly quality: "low" | "medium" | "high";
}

/** 一张候选实际用的参数：颜色数已定（手填的，或按子种子抽的）。 */
export type ImageParams<P extends PaidCommon> = Omit<P, "colors"> & { readonly colors: number };

/**
 * 颜色数的抽签表：竞品 38×52 画作 112 张的颜色数与张数（权重）。不填颜色数时每张候选按子种子加权抽一个，免得张张
 * 同一个颜色数（固定 15 时 20 张全是 15 色，竞品 8–19 色、中位 13）。竞品只作参考，可调。
 */
export const COLOR_COUNT_WEIGHTS: readonly { readonly colors: number; readonly weight: number }[] = [
  { colors: 8, weight: 2 },
  { colors: 9, weight: 2 },
  { colors: 10, weight: 4 },
  { colors: 11, weight: 7 },
  { colors: 12, weight: 18 },
  { colors: 13, weight: 24 },
  { colors: 14, weight: 15 },
  { colors: 15, weight: 13 },
  { colors: 16, weight: 15 },
  { colors: 17, weight: 7 },
  { colors: 18, weight: 3 },
  { colors: 19, weight: 2 },
];
const COLOR_COUNT_TOTAL = COLOR_COUNT_WEIGHTS.reduce((sum, c) => sum + c.weight, 0);
/** 颜色数用子种子的独立流（与提示词里抽场景、配色的流错开），加它不改已有的抽签结果。 */
const COLOR_STREAM = 0x636f6c6f72n;

/** 按子种子加权抽一张候选的颜色数（同种子同结果）。 */
export function drawColorCount(seed: bigint): number {
  let ticket = new SplitMix64(seed ^ COLOR_STREAM).below(COLOR_COUNT_TOTAL);
  const picked = COLOR_COUNT_WEIGHTS.find((c) => {
    ticket -= c.weight;
    return ticket < 0;
  });
  if (picked === undefined) throw new Error("color count draw fell outside the weights");
  return picked.colors;
}

/** 一张图的还原：候选（或做不了的原因）与报告行。 */
export type RestoreOutcome =
  | { readonly ok: true; readonly candidate: ChainCandidate; readonly notes: Readonly<Record<string, string | number>> }
  | { readonly ok: false; readonly problem: string };

/** 一条付费链路：身份、提示词、生图背景、还原。 */
export interface PaidChainSpec<P extends PaidCommon> {
  readonly chain: ChainInfo;
  readonly background: "opaque" | "transparent";
  /** `seed` 是这一张候选的子种子（同还原用的那个），链路可按它抽场景等变化。 */
  prompt(subject: string, size: ArtSize, params: ImageParams<P>, bans: readonly string[], seed: bigint): string;
  restore(image: RgbaImage, size: ArtSize, params: ImageParams<P>, seed: bigint): RestoreOutcome;
  /** 报告「还原」表里链路自己的列（键 → 列名）。 */
  readonly noteColumns: readonly { readonly key: string; readonly label: string }[];
}

/** 按种子给每个候选抽一个主体：全部角色池里可抽的词（被禁的词不在内），按池与词的文件顺序。 */
export function drawSubjects(seed: number, count: number): string[] {
  const words = VOCAB.characterPools.flatMap((p) => p.available);
  if (words.length === 0) throw new Error("no character word is available");
  const rng = new SplitMix64(BigInt(seed));
  return Array.from({ length: count }, () => words[rng.below(words.length)] as string);
}

interface Built {
  readonly index: number;
  readonly subject: string;
  readonly model: string;
  /** 这张候选的颜色数上限。 */
  readonly colors: number;
  readonly outcome: RestoreOutcome;
}

export async function runPaidChain<P extends PaidCommon>(
  ctx: OrchestrationContext<P>,
  params: P,
  spec: PaidChainSpec<P>,
): Promise<ProductionOutput> {
  const size = artSizeByKey(params.size);
  const seed = params.seed ?? ctx.seed();
  // 每张候选一个子种子：提示词（抽场景等）与还原共用。
  const seeds = new SplitMix64(BigInt(seed));
  const perImage = Array.from({ length: params.candidates }, () => seeds.next());
  const imageParams = perImage.map((s): ImageParams<P> => ({ ...params, colors: params.colors ?? drawColorCount(s) }));
  const { subjects, prompts } = await ctx.step("draw", async () => {
    const subjects =
      params.subject_en === undefined
        ? drawSubjects(seed, params.candidates)
        : Array.from({ length: params.candidates }, () => (params.subject_en as string).trim());
    return {
      subjects,
      prompts: subjects.map((s, i) =>
        spec.prompt(s, size, imageParams[i] as ImageParams<P>, VOCAB.bans, perImage[i] as bigint),
      ),
    };
  });
  const keys = candidateKeys(params.candidates);
  for (const [i, key] of keys.entries())
    await ctx.submitChild(
      key,
      IMAGES_GENERATE,
      { prompt: prompts[i] as string, size: size.canvas, quality: params.quality, background: spec.background },
      { required: false },
    );
  const { children } = await ctx.awaitChildren(keys);
  const bought: { index: number; id: string; model: string }[] = [];
  const failures: string[] = [];
  keys.forEach((key, index) => {
    const child = children[key];
    if (child === undefined) throw new Error(`awaitChildren returned no outcome for ${key}`);
    if (child.state === "SUCCEEDED") {
      const { evidence_id, model } = ImagesResult.parse(child.result);
      bought.push({ index, id: evidence_id, model });
    } else failures.push(`${key} ${child.code}`);
  });
  if (bought.length === 0) {
    const detail = failures.join("；");
    if (failures.some((f) => PURCHASE_STOPPERS.has(f.split(" ")[1] as string)))
      ctx.fail("IMAGE_PURCHASE_HALTED", detail);
    ctx.fail("BEAD_BUS2_NO_CANDIDATE", detail);
  }
  const built = await ctx.step("restore", async () => {
    const out: Built[] = [];
    for (const { index, id, model } of bought) {
      const { content } = await ctx.readEvidence(id);
      let image: RgbaImage;
      try {
        image = decodePng(content);
      } catch (error) {
        if (!(error instanceof PngError)) throw error;
        out.push({
          index,
          subject: subjects[index] as string,
          model,
          colors: (imageParams[index] as ImageParams<P>).colors,
          outcome: { ok: false, problem: `图片无法读取（${error.code}）：${error.message}` },
        });
        continue;
      }
      const outcome = spec.restore(image, size, imageParams[index] as ImageParams<P>, perImage[index] as bigint);
      out.push({
        index,
        subject: subjects[index] as string,
        model,
        colors: (imageParams[index] as ImageParams<P>).colors,
        outcome,
      });
    }
    return out;
  });
  const usable = built.filter((b): b is Built & { outcome: { ok: true } } => b.outcome.ok);
  const unusable = built.filter((b) => !b.outcome.ok);
  const lost = [
    ...failures.map((f) => `生图失败：${f}`),
    ...unusable.map((b) => `原图 ${b.index + 1}（${b.subject}）：${(b.outcome as { problem: string }).problem}`),
  ];
  if (usable.length === 0) return ctx.fail("BEAD_BUS2_ARTWORK_NOT_ADMITTED", lost.join("\n"));
  const candidates = usable.map((b) => ({
    ...b.outcome.candidate,
    title: `${spec.chain.title}·${b.subject}`.slice(0, 40),
  }));
  return finishChain(ctx, spec.chain, params, seed, candidates, [paidReport(spec, built, prompts, lost)]);
}

/** 链路自己的报告块：每张原图的主体、模型、还原读数与提示词；买不到或还原不了的写明原因。 */
function paidReport<P extends PaidCommon>(
  spec: PaidChainSpec<P>,
  built: readonly Built[],
  prompts: readonly string[],
  lost: readonly string[],
): ReportBlock {
  return {
    kind: "SECTION",
    title: "生图与还原",
    summary: `原图 ${built.length} 张可读，${built.filter((b) => b.outcome.ok).length} 张还原成候选`,
    collapsed: true,
    blocks: [
      {
        kind: "TABLE",
        title: "还原",
        columns: [
          { key: "n", label: "原图" },
          { key: "subject", label: "主体" },
          { key: "model", label: "生图模型" },
          { key: "colors", label: "颜色数上限" },
          ...spec.noteColumns,
        ],
        rows: built
          .filter((b) => b.outcome.ok)
          .map((b) => ({
            n: b.index + 1,
            subject: b.subject,
            model: b.model,
            colors: b.colors,
            ...(b.outcome as { notes: Record<string, string | number> }).notes,
          })),
      },
      ...(lost.length === 0 ? [] : [{ kind: "LIST" as const, title: "未成候选", entries: [...lost] }]),
      { kind: "LIST", title: "提示词", entries: prompts.map((p, i) => `原图 ${i + 1}：${p}`) },
    ],
  };
}
