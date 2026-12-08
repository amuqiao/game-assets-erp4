// OpenAI 付费链路共用的编排（B2-0016 §7、B2-0017）：step draw 按种子抽每张的主体（或用手写的英文主体；不画主体的链路
// 不抽）→ 每个候选一个可选的 `images.generate` 子 Job → 读证据、还原成网格（step restore）→ 按链路的落件方式评估、挑选、
// 报告、落件（默认落成画作，`ARTWORK_LANDING`）。生图子 Job 的请求形状同插画链路（`imageRequest`）：画布按预设宽高比、
// 质量可选、背景由链路定。
import { createHash } from "node:crypto";
import { choice, type OrchestrationContext, type ProductionOutput, type ReportBlock, z } from "@erp4/sdk";
import { decodePng, PngError, type RgbaImage } from "@erp4/sdk/png";
import { SplitMix64 } from "../../../../shared/random.ts";
import { VOCAB } from "../../../vocab-data.ts";
import { candidateKeys, IMAGES_GENERATE } from "../../jobs.ts";
import { type ArtSize, artSizeByKey } from "../../sizes.ts";
import { type ChainCandidate, type ChainCommon, type ChainInfo, finishChain } from "../kit.ts";
import { drawColorCount, LOOK } from "./look.ts";

/** 链路怎么落件：落成哪种产品（`finish`）、都不合格时的失败码、要不要按种子抽主体。 */
export interface Landing {
  readonly drawsSubject: boolean;
  readonly notAdmitted: string;
  readonly finish: typeof finishChain;
}

/** 落成画作：共用评估器与选择器（`finishChain`）。 */
export const ARTWORK_LANDING: Landing = {
  drawsSubject: true,
  notAdmitted: "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
  finish: finishChain,
};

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

/** 一张图的还原：候选（或做不了的原因）与报告行。 */
export type RestoreOutcome =
  | { readonly ok: true; readonly candidate: ChainCandidate; readonly notes: Readonly<Record<string, string | number>> }
  | { readonly ok: false; readonly problem: string };

/** 一张候选要买的一张图：角色（`role`）、提示词与生图背景。 */
export interface ImageAsk {
  readonly role: string;
  readonly prompt: string;
  readonly background: "opaque" | "transparent";
}

/**
 * 一条付费链路：身份、每张候选要买的图（一张整图，或角色 + 背景等几张）、还原。每张图一个可选的 `images.generate` 子
 * Job；候选只有一张图时调用键是 `candidate_<n>`，多张时是 `candidate_<n>_<role>`。一张候选的图缺一张即不成候选。
 */
export interface PaidChainSpec<P extends PaidCommon> {
  readonly chain: ChainInfo;
  /** `seed` 是这一张候选的子种子（同还原用的那个），链路可按它抽场景等变化。 */
  images(subject: string, size: ArtSize, params: ImageParams<P>, bans: readonly string[], seed: bigint): ImageAsk[];
  /** `images` 按角色给出这张候选买到的图。 */
  restore(
    images: Readonly<Record<string, RgbaImage>>,
    size: ArtSize,
    params: ImageParams<P>,
    seed: bigint,
  ): RestoreOutcome;
  /** 报告「还原」表里链路自己的列（键 → 列名）。 */
  readonly noteColumns: readonly { readonly key: string; readonly label: string }[];
  /** 不给即落成画作。 */
  readonly landing?: Landing;
}

/** 按种子给每个候选抽一个主体：全部角色池里可抽的词（被禁的词不在内），按池与词的文件顺序。 */
export function drawSubjects(seed: number, count: number): string[] {
  const words = VOCAB.characterPools.flatMap((p) => p.available);
  if (words.length === 0) throw new Error("no character word is available");
  const rng = new SplitMix64(BigInt(seed));
  return Array.from({ length: count }, () => words[rng.below(words.length)] as string);
}

/** 抽签用到的数据版本：角色池等四个文件（`VOCAB`）与像素画抽签池（`LOOK`）合起来的短哈希。 */
export function dataVersion(): string {
  return createHash("sha256").update(`${VOCAB.version}:${LOOK.version}`).digest("hex").slice(0, 12);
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
  const landing = spec.landing ?? ARTWORK_LANDING;
  const size = artSizeByKey(params.size);
  const seed = params.seed ?? ctx.seed();
  // 每张候选一个子种子：提示词（抽场景等）与还原共用。
  const seeds = new SplitMix64(BigInt(seed));
  const perImage = Array.from({ length: params.candidates }, () => seeds.next());
  const imageParams = perImage.map((s): ImageParams<P> => ({ ...params, colors: params.colors ?? drawColorCount(s) }));
  const { subjects, asks } = await ctx.step("draw", async () => {
    const subjects = !landing.drawsSubject
      ? Array.from({ length: params.candidates }, () => "")
      : params.subject_en === undefined
        ? drawSubjects(seed, params.candidates)
        : Array.from({ length: params.candidates }, () => (params.subject_en as string).trim());
    return {
      subjects,
      asks: subjects.map((s, i) =>
        spec.images(s, size, imageParams[i] as ImageParams<P>, VOCAB.bans, perImage[i] as bigint),
      ),
    };
  });
  const keyOf = (candidate: string, ask: ImageAsk, all: readonly ImageAsk[]) =>
    all.length === 1 ? candidate : `${candidate}_${ask.role}`;
  const calls = candidateKeys(params.candidates).flatMap((candidate, index) =>
    (asks[index] as ImageAsk[]).map((ask, _, all) => ({ index, ask, key: keyOf(candidate, ask, all) })),
  );
  for (const { key, ask } of calls)
    await ctx.submitChild(
      key,
      IMAGES_GENERATE,
      { prompt: ask.prompt, size: size.canvas, quality: params.quality, background: ask.background },
      { required: false },
    );
  const { children } = await ctx.awaitChildren(calls.map((c) => c.key));
  const got = new Map<number, { role: string; id: string; model: string }[]>();
  const failures: string[] = [];
  for (const { index, ask, key } of calls) {
    const child = children[key];
    if (child === undefined) throw new Error(`awaitChildren returned no outcome for ${key}`);
    if (child.state === "SUCCEEDED") {
      const { evidence_id, model } = ImagesResult.parse(child.result);
      got.set(index, [...(got.get(index) ?? []), { role: ask.role, id: evidence_id, model }]);
    } else failures.push(`${key} ${child.code}`);
  }
  // 一张候选的图买齐才算买到。
  const bought = [...got.entries()]
    .filter(([index, images]) => images.length === (asks[index] as ImageAsk[]).length)
    .map(([index, images]) => ({ index, images }))
    .sort((a, b) => a.index - b.index);
  if (bought.length === 0) {
    const detail = failures.join("；");
    if (failures.some((f) => PURCHASE_STOPPERS.has(f.split(" ")[1] as string)))
      ctx.fail("IMAGE_PURCHASE_HALTED", detail);
    ctx.fail("BEAD_BUS2_NO_CANDIDATE", detail);
  }
  const built = await ctx.step("restore", async () => {
    const out: Built[] = [];
    for (const { index, images } of bought) {
      const decoded: Record<string, RgbaImage> = {};
      let unreadable: string | null = null;
      for (const { role, id } of images) {
        const { content } = await ctx.readEvidence(id);
        try {
          decoded[role] = decodePng(content);
        } catch (error) {
          if (!(error instanceof PngError)) throw error;
          unreadable = `图片无法读取（${error.code}${images.length > 1 ? `，${role}` : ""}）：${error.message}`;
          break;
        }
      }
      const params_ = imageParams[index] as ImageParams<P>;
      out.push({
        index,
        subject: subjects[index] as string,
        model: [...new Set(images.map((i) => i.model))].join("、"),
        colors: params_.colors,
        outcome:
          unreadable === null
            ? spec.restore(decoded, size, params_, perImage[index] as bigint)
            : { ok: false, problem: unreadable },
      });
    }
    return out;
  });
  const usable = built.filter((b): b is Built & { outcome: { ok: true } } => b.outcome.ok);
  const unusable = built.filter((b) => !b.outcome.ok);
  const lost = [
    ...failures.map((f) => `生图失败：${f}`),
    ...unusable.map(
      (b) =>
        `原图 ${b.index + 1}${b.subject === "" ? "" : `（${b.subject}）`}：${(b.outcome as { problem: string }).problem}`,
    ),
  ];
  if (usable.length === 0) return ctx.fail(landing.notAdmitted, lost.join("\n"));
  // 名称就是主体（链路记在属性 `chain` 里，不占名字的字数）；不画主体的链路由还原给名称（如背景的场景）。
  const candidates = usable.map((b) => ({ ...b.outcome.candidate, title: b.outcome.candidate.title ?? b.subject }));
  const prompts = asks.map((list) =>
    list.map((a) => (list.length === 1 ? a.prompt : `【${a.role}】${a.prompt}`)).join("\n"),
  );
  return landing.finish(ctx, spec.chain, params, seed, candidates, [paidReport(spec, built, prompts, lost)], {
    vocab_version: dataVersion(),
  });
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
            subject: b.subject === "" ? "—" : b.subject,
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
