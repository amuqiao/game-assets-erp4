// 文本模型链路的共用编排（B2-0016 §7）：定题材（step，进检查点）→ 每个候选一个可选的 `texts.generate` 子 Job（要 JSON）
// → 逐个严格校验并由程序画成网格（不合格如实拒收、写明原因，不补不修）→ 交底座 `finishChain` 评估、挑选、落件。
// 子 Job 有失败时以 `BEAD_BUS2_WRITE_FAILED` 失败（可重试，只重跑失败的子 Job）；都成功但没有一份合格即
// `BEAD_BUS2_WRITE_INVALID`。题材：给了 `subjects` 按候选轮流用；没给按种子从角色池不重复地抽（同种子同题材）。
import { choice, type OrchestrationContext, type ProductionOutput, type ReportBlock, z } from "@erp4/sdk";
import { SplitMix64, splitMix64 } from "../../../../shared/random.ts";
import { SUBJECT_MAX } from "../../../job-schemas.ts";
import { VOCAB } from "../../../vocab-data.ts";
import type { Grid } from "../../image.ts";
import { TEXTS_GENERATE, TextsResult } from "../../jobs.ts";
import type { TextsGenerateRequest } from "../../prompt/picture.ts";
import { type ArtSize, artSizeByKey } from "../../sizes.ts";
import { type ChainCandidate, type ChainCommon, type ChainInfo, finishChain } from "../kit.ts";

/** 文本模型链路共用的旋钮：题材与推理强度。 */
export const textChainShape = {
  subjects: z
    .array(z.string().trim().min(1).max(SUBJECT_MAX))
    .min(1)
    .max(6)
    .optional()
    .meta({ title: "题材", description: "英文题材（如 a happy cat），按候选轮流用；不填按种子从角色池抽" }),
  reasoning: choice({ low: "低", medium: "中", high: "高" })
    .default("medium")
    .meta({ title: "推理强度", description: "文本模型的推理强度（默认中：画图要先想清楚部件位置）" }),
};

export interface TextChainParams extends ChainCommon {
  readonly subjects?: readonly string[] | undefined;
  readonly reasoning: "low" | "medium" | "high";
}

/** 一份合格的模型输出画成的网格。 */
export interface Drawing {
  readonly title: string;
  readonly grid: Grid;
  readonly detail: string;
}

export type Drawn =
  | { readonly ok: true; readonly drawing: Drawing }
  | { readonly ok: false; readonly reasons: string[] };

export interface TextChainSpec<P extends TextChainParams> {
  readonly chain: ChainInfo;
  /** 一个候选的 `texts.generate` 参数。 */
  request(subject: string, size: ArtSize, params: P): TextsGenerateRequest;
  /** 严格校验模型输出并画成网格；`seed` 给背景花纹等程序随机。 */
  draw(output: unknown, size: ArtSize, params: P, seed: bigint): Drawn;
}

/** 候选子 Job 的调用键：`draw_1` … `draw_<n>`。 */
export const drawKeys = (n: number): string[] => Array.from({ length: n }, (_, i) => `draw_${i + 1}`);

/** 抽题材的盐：与背景花纹的随机流分开。 */
const SUBJECT_SALT = 0x7375626an;

/** 按种子从角色池的可用词里不重复地抽 `n` 个（词不够时轮流）；一个都没有返回 null。 */
export function drawSubjects(pools: readonly { readonly available: readonly string[] }[], n: number, seed: number) {
  const words = [...new Set(pools.flatMap((p) => p.available.map((w) => w.toLowerCase())))];
  if (words.length === 0) return null;
  const rng = new SplitMix64(BigInt(seed) ^ SUBJECT_SALT);
  for (let i = words.length - 1; i > 0; i--) {
    const j = rng.below(i + 1);
    [words[i], words[j]] = [words[j] as string, words[i] as string];
  }
  return Array.from({ length: n }, (_, i) => `a cute ${words[i % words.length] as string}`);
}

interface Outcome {
  readonly subject: string;
  readonly model: string | null;
  readonly tokens: string;
  readonly status: string;
}

export async function runTextChain<P extends TextChainParams>(
  ctx: OrchestrationContext<unknown>,
  spec: TextChainSpec<P>,
  params: P,
): Promise<ProductionOutput> {
  const size = artSizeByKey(params.size);
  const seed = params.seed ?? ctx.seed();
  const subjects = await ctx.step("subjects", async () =>
    params.subjects === undefined
      ? drawSubjects(VOCAB.characterPools, params.candidates, seed)
      : Array.from({ length: params.candidates }, (_, i) => params.subjects?.[i % params.subjects.length] as string),
  );
  if (subjects === null) return ctx.fail("BEAD_BUS2_NO_WORDS", "角色池里没有可抽的词（都被禁用了），请填题材");
  const keys = drawKeys(params.candidates);
  for (const [i, key] of keys.entries())
    await ctx.submitChild(
      key,
      TEXTS_GENERATE,
      { ...spec.request(subjects[i] as string, size, params) },
      { required: false },
    );
  const { children } = await ctx.awaitChildren(keys);
  const seeds = splitMix64(BigInt(seed), params.candidates);
  const candidates: ChainCandidate[] = [];
  const outcomes: Outcome[] = [];
  const failed: string[] = [];
  const invalid: string[] = [];
  keys.forEach((key, i) => {
    const child = children[key];
    if (child === undefined) throw new Error(`awaitChildren returned no outcome for ${key}`);
    const subject = subjects[i] as string;
    if (child.state !== "SUCCEEDED") {
      failed.push(`${key} ${child.code}`);
      outcomes.push({ subject, model: null, tokens: "", status: `子 Job 失败：${child.code}` });
      return;
    }
    const result = TextsResult.parse(child.result);
    const tokens = result.usage === null ? "未知" : `${result.usage.input_tokens} / ${result.usage.output_tokens}`;
    const drawn = spec.draw(result.output, size, params, seeds[i] as bigint);
    if (!drawn.ok) {
      invalid.push(`${key}（${subject}）：${drawn.reasons.join("；")}`);
      outcomes.push({ subject, model: result.model, tokens, status: `拒收：${drawn.reasons.join("；")}` });
      return;
    }
    outcomes.push({ subject, model: result.model, tokens, status: `合格 → 候选 ${candidates.length + 1}` });
    candidates.push({
      grid: drawn.drawing.grid,
      fidelity: null,
      title: drawn.drawing.title,
      detail: `${subject}；${result.model}；${drawn.drawing.detail}`,
    });
  });
  if (candidates.length === 0) {
    const detail = [...failed, ...invalid].join("\n");
    // 有子 Job 失败时重试可能补上（已成功的子 Job 复用）；都成功但都不合格，重试也一样。
    return failed.length > 0 ? ctx.fail("BEAD_BUS2_WRITE_FAILED", detail) : ctx.fail("BEAD_BUS2_WRITE_INVALID", detail);
  }
  const report: ReportBlock = {
    kind: "TABLE",
    title: "文本模型",
    columns: [
      { key: "key", label: "子 Job" },
      { key: "subject", label: "题材" },
      { key: "model", label: "模型" },
      { key: "tokens", label: "输入 / 输出 token" },
      { key: "status", label: "结果" },
    ],
    rows: outcomes.map((o, i) => ({
      key: keys[i] as string,
      subject: o.subject,
      model: o.model ?? "—",
      tokens: o.tokens || "—",
      status: o.status.slice(0, 300),
    })),
  };
  return finishChain(ctx, spec.chain, params, seed, candidates, [report]);
}
