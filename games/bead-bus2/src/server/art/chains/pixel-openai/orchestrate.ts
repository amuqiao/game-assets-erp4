// OpenAI 付费链路共用的编排（B2-0017 §1–§4）：step draw 按每张候选的子种子抽一张卡（`look.ts`，手写主体、指定取景与
// 颜色数覆盖抽签）、写提示词 → 每个候选一个可选的 `images.generate` 子 Job → 读证据、还原成网格（step restore）→ 按
// 链路的落件方式评估、挑选、报告、落件（默认落成画作，`ARTWORK_LANDING`）。生图请求：画布按预设宽高比、质量可选、背景
// 由链路定。给了已买原图（参数 `evidence`，重放）就不买图：第 n 张原图配第 n 张卡，其余照常，免费。
import { createHash } from "node:crypto";
import { choice, evidenceRef, type OrchestrationContext, type ProductionOutput, type ReportBlock, z } from "@erp4/sdk";
import { decodePng, PngError, type RgbaImage } from "@erp4/sdk/png";
import { SplitMix64 } from "../../../../shared/random.ts";
import { VOCAB } from "../../../vocab-data.ts";
import { candidateKeys, IMAGES_GENERATE } from "../../jobs.ts";
import { type ArtSize, artSizeByKey } from "../../sizes.ts";
import { type ChainCandidate, type ChainCommon, type ChainInfo, chainParams, finishChain } from "../kit.ts";
import { type Card, drawCard, FRAMING_TITLES, FRAMINGS, type Framing, LOOK } from "./look.ts";

/** 链路怎么落件：落成哪种产品（`finish`）与都不合格时的失败码。 */
export interface Landing {
  readonly notAdmitted: string;
  readonly finish: typeof finishChain;
}

/** 落成画作：共用评估器与选择器（`finishChain`）。 */
export const ARTWORK_LANDING: Landing = {
  notAdmitted: "BEAD_BUS2_ARTWORK_NOT_ADMITTED",
  finish: finishChain,
};

/** 花费不明或熔断：之后不再买，失败不可重试（ADR-0019 §4，同插画链路）。 */
const PURCHASE_STOPPERS = new Set(["COST_UNKNOWN", "IMAGE_PURCHASE_HALTED"]);
/** `images.generate` 的结果：证据与实际调用的模型；形状不对是平台违约。 */
const ImagesResult = z.strictObject({ evidence_id: z.string(), model: z.string() });

/** 付费链路共有的旋钮：手写主体、指定取景、颜色上限、生图质量。 */
export const PAID_SHAPE = {
  subject_en: z
    .string()
    .min(1)
    .max(200)
    .regex(/^[\x20-\x7e]+$/)
    .optional()
    .meta({ title: "英文主体", description: "画什么（一个可爱的角色）；不填按种子抽（角色池或物件池），每张一个" }),
  framing: choice(Object.fromEntries(FRAMINGS.map((f) => [f, FRAMING_TITLES[f]])) as Record<Framing, string>)
    .optional()
    .meta({ title: "取景", description: "主体在画面里露多少；不填每张按种子从取景池抽（权重按竞品）" }),
  colors: z.int().min(6).max(19).optional().meta({
    title: "颜色数",
    description:
      "还原后合并到至多几色（6–19），也写进提示词；不填每张按子种子从竞品 38×52 的颜色数分布抽（8–19 色，中位 13）",
  }),
  quality: choice({ low: "低（最便宜）", medium: "中", high: "高" })
    .default("low")
    .meta({ title: "生图质量", description: "images.generate 的质量（默认 low，最便宜）" }),
};

/**
 * 付费链路的参数：链路共用参数 + 链路旋钮 + 已买原图 `evidence`（重放：给了就不买图，张数须等于候选数，第 n 张配第 n
 * 张卡；用原 Job 的种子即原来的卡）。
 */
export function paidParams<S extends z.core.$ZodLooseShape>(
  shape: S,
  limits: Parameters<typeof chainParams>[1],
  sizes?: readonly string[],
) {
  return chainParams(
    {
      ...shape,
      evidence: z.array(evidenceRef()).min(1).max(limits.candidates.max).optional().meta({
        title: "已买原图",
        description:
          "重放：给了就不买图，免费按当前链路重走还原、评估与落件；张数须等于候选数，第 n 张配第 n 张卡（用原 Job 的种子即原来的卡）",
      }),
    },
    limits,
    sizes,
  ).superRefine((raw, issue) => {
    const p = raw as unknown as PaidCommon;
    if (p.evidence !== undefined && p.evidence.length !== p.candidates)
      issue.addIssue({
        code: "custom",
        path: ["evidence"],
        message: `已买原图 ${p.evidence.length} 张，候选数是 ${p.candidates}：两者须相等`,
      });
  });
}

export interface PaidCommon extends ChainCommon {
  readonly evidence?: string[] | undefined;
  readonly subject_en?: string | undefined;
  readonly framing?: Framing | undefined;
  readonly colors?: number | undefined;
  readonly quality: "low" | "medium" | "high";
}

/** 一张图的还原：候选（或做不了的原因）与报告行。 */
export type RestoreOutcome =
  | { readonly ok: true; readonly candidate: ChainCandidate; readonly notes: Readonly<Record<string, string | number>> }
  | { readonly ok: false; readonly problem: string };

/** 一张候选要买的图：提示词与生图背景。 */
export interface ImageAsk {
  readonly prompt: string;
  readonly background: "opaque" | "transparent";
}

/** 一条付费链路：身份、每张候选按卡要买的一张图（调用键 `candidate_<n>`）、还原。 */
export interface PaidChainSpec<P extends PaidCommon> {
  readonly chain: ChainInfo;
  image(card: Card, size: ArtSize, params: P, bans: readonly string[]): ImageAsk;
  restore(image: RgbaImage, size: ArtSize, params: P, card: Card): RestoreOutcome;
  /** 报告「还原」表里链路自己的列（键 → 列名）。 */
  readonly noteColumns: readonly { readonly key: string; readonly label: string }[];
  /** 不给即落成画作。 */
  readonly landing?: Landing;
}

/** 每张候选的子种子：同一个根种子在任何付费链路里给出同样的序列（角色层与背景同种子即同卡）。 */
export function candidateSeeds(seed: number, count: number): bigint[] {
  const rng = new SplitMix64(BigInt(seed));
  return Array.from({ length: count }, () => rng.next());
}

/** 抽卡与提示词：第 n 张候选按第 n 个子种子抽卡、按链路的提示词要一张图。链路的「抽卡」步骤与工具 `art_card` 共用。 */
export function draftCandidates<P extends PaidCommon>(
  spec: PaidChainSpec<P>,
  params: P,
  size: ArtSize,
  seed: number,
): { cards: Card[]; asks: ImageAsk[] } {
  const cards = candidateSeeds(seed, params.candidates).map((s) =>
    drawCard(s, { subject_en: params.subject_en, framing: params.framing, colors: params.colors }),
  );
  return { cards, asks: cards.map((card) => spec.image(card, size, params, VOCAB.bans)) };
}

/** 一条付费链路的预览入口：按链路自己的参数格式解析（默认值、校验只有一份），再抽卡与出提示词。 */
export interface PaidDraft {
  readonly params: z.ZodType;
  draft(input: Readonly<Record<string, unknown>>, seed: number): { cards: Card[]; asks: ImageAsk[] };
}

export function paidDraft<P extends PaidCommon>(params: z.ZodType, spec: PaidChainSpec<P>): PaidDraft {
  return {
    params,
    draft(input, seed) {
      const parsed = params.parse({ ...input, seed }) as P;
      return draftCandidates(spec, parsed, artSizeByKey(parsed.size), seed);
    },
  };
}

/** 抽签用到的数据版本：角色池等四个文件（`VOCAB`）与像素画抽签池（`LOOK`）合起来的短哈希。 */
export function dataVersion(): string {
  return createHash("sha256").update(`${VOCAB.version}:${LOOK.version}`).digest("hex").slice(0, 12);
}

interface Built {
  readonly index: number;
  readonly card: Card;
  readonly model: string;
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
  const { cards, asks } = await ctx.step("draw", async () => draftCandidates(spec, params, size, seed));
  const { bought, failures } =
    params.evidence === undefined
      ? await buyImages(ctx, params, size, asks)
      : { bought: params.evidence.map((id, index) => ({ index, id, model: REPLAYED })), failures: [] };
  if (bought.length === 0) {
    const detail = failures.join("；");
    if (failures.some((f) => PURCHASE_STOPPERS.has(f.split(" ")[1] as string)))
      ctx.fail("IMAGE_PURCHASE_HALTED", detail);
    ctx.fail("BEAD_BUS2_NO_CANDIDATE", detail);
  }
  const built = await ctx.step("restore", async () => {
    const out: Built[] = [];
    for (const { index, id, model } of bought) {
      const card = cards[index] as Card;
      const { content } = await ctx.readEvidence(id);
      let outcome: RestoreOutcome;
      try {
        outcome = spec.restore(decodePng(content), size, params, card);
      } catch (error) {
        if (!(error instanceof PngError)) throw error;
        outcome = { ok: false, problem: `图片无法读取（${error.code}）：${error.message}` };
      }
      out.push({ index, card, model, outcome });
    }
    return out;
  });
  const usable = built.filter((b): b is Built & { outcome: { ok: true } } => b.outcome.ok);
  const unusable = built.filter((b) => !b.outcome.ok);
  const lost = [
    ...failures.map((f) => `生图失败：${f}`),
    ...unusable.map((b) => `原图 ${b.index + 1}（${b.card.subject}）：${(b.outcome as { problem: string }).problem}`),
  ];
  if (usable.length === 0) return ctx.fail(landing.notAdmitted, lost.join("\n"));
  // 名称就是主体（链路记在属性 `chain` 里，不占名字的字数）；不画主体的链路由还原给名称（如背景的场景）。
  const candidates = usable.map((b) => ({
    ...b.outcome.candidate,
    title: b.outcome.candidate.title ?? b.card.subject,
  }));
  return landing.finish(
    ctx,
    spec.chain,
    params,
    seed,
    candidates,
    [
      paidReport(
        spec,
        built,
        asks.map((a) => a.prompt),
        lost,
      ),
    ],
    { vocab_version: dataVersion() },
  );
}

/** 重放时原图的「生图模型」列：原图是别的 Job 买的。 */
const REPLAYED = "已买原图（重放）";

/** 每张候选一个可选的 `images.generate` 子 Job（调用键 `candidate_<n>`）；买到的与失败的分开。 */
async function buyImages<P extends PaidCommon>(
  ctx: OrchestrationContext<P>,
  params: P,
  size: ArtSize,
  asks: readonly ImageAsk[],
): Promise<{ bought: { index: number; id: string; model: string }[]; failures: string[] }> {
  const keys = candidateKeys(params.candidates);
  for (const [index, key] of keys.entries()) {
    const ask = asks[index] as ImageAsk;
    await ctx.submitChild(
      key,
      IMAGES_GENERATE,
      { prompt: ask.prompt, size: size.canvas, quality: params.quality, background: ask.background },
      { required: false },
    );
  }
  const { children } = await ctx.awaitChildren(keys);
  const bought: { index: number; id: string; model: string }[] = [];
  const failures: string[] = [];
  for (const [index, key] of keys.entries()) {
    const child = children[key];
    if (child === undefined) throw new Error(`awaitChildren returned no outcome for ${key}`);
    if (child.state === "SUCCEEDED") {
      const { evidence_id, model } = ImagesResult.parse(child.result);
      bought.push({ index, id: evidence_id, model });
    } else failures.push(`${key} ${child.code}`);
  }
  return { bought, failures };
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
          { key: "framing", label: "取景" },
          { key: "interaction", label: "互动" },
          { key: "model", label: "生图模型" },
          { key: "colors", label: "颜色数上限" },
          ...spec.noteColumns,
        ],
        rows: built
          .filter((b) => b.outcome.ok)
          .map((b) => ({
            n: b.index + 1,
            subject: b.card.subject,
            framing: FRAMING_TITLES[b.card.framing],
            interaction: b.card.interaction ?? "—",
            model: b.model,
            colors: b.card.colors,
            ...(b.outcome as { notes: Record<string, string | number> }).notes,
          })),
      },
      ...(lost.length === 0 ? [] : [{ kind: "LIST" as const, title: "未成候选", entries: [...lost] }]),
      { kind: "LIST", title: "提示词", entries: prompts.map((p, i) => `原图 ${i + 1}：${p}`) },
    ],
  };
}
