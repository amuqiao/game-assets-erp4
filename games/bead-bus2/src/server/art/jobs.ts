// 画作的两个 Job 的执行体（B2-0005 §3，R35、R36）：`art_generate` 买 `candidates` 张（默认 2，1–4；每张一个可选的生图
// 子 Job → 读证据 → 步骤 `assess` 跑管线 → 挑选 → 落件；1 张时不挑、准入不过即失败），`art_select` 凭已买证据重跑同一
// 条管线（免费）。声明在 `module.ts`。
import type { GameContext, OrchestrationContext, ProducedItem, ProductionOutput, z } from "@erp4/sdk";
import type { ArtGenerateParams, ArtSelectParams } from "../job-schemas.ts";
import { themeFieldsOf } from "../theme.ts";
import { artworkAttributes, artworkPng, PNG_MEDIA_TYPE } from "./artwork-file.ts";
import { type Assessment, artPrompt, assessImage, chooseCandidate } from "./pipeline.ts";
import { artworkReport, type CandidateReport, rejectionDetail, reportFile } from "./report.ts";
import { type ArtSize, artSizeByKey } from "./sizes.ts";

/** 候选子 Job 的调用键（B2-0005 §3）：`candidate_1` … `candidate_<n>`。 */
export const candidateKeys = (n: number): string[] => Array.from({ length: n }, (_, i) => `candidate_${i + 1}`);
/** 生图请求（B2-0005 §3）：画布按预设的宽高比，低质量。 */
export const imageRequest = (size: ArtSize) => ({ size: size.canvas, quality: "low" }) as const;
/** 花费不明或熔断：之后不再买，失败不可重试（ADR-0019 §4）。 */
const PURCHASE_STOPPERS = new Set(["COST_UNKNOWN", "IMAGE_PURCHASE_HALTED"]);

type Ctx = Pick<GameContext<unknown>, "readEvidence" | "readInput" | "fail">;

/** 读证据、逐张评估。 */
async function assessEvidence(
  ctx: Pick<GameContext<unknown>, "readEvidence">,
  evidence: readonly { name: string; id: string }[],
  size: ArtSize,
): Promise<CandidateReport[]> {
  const candidates: CandidateReport[] = [];
  for (const { name, id } of evidence) {
    const read = await ctx.readEvidence(id);
    const assessment: Assessment = assessImage(read.content, size);
    candidates.push({ name, evidence_id: id, assessment });
  }
  return candidates;
}

/** 挑选并落件；都不准入时以 `BEAD_BUS2_ARTWORK_NOT_ADMITTED` 失败，详情逐张写明差在哪条。 */
async function produce(ctx: Ctx, size: ArtSize, candidates: readonly CandidateReport[]): Promise<ProductionOutput> {
  const chosen = chooseCandidate(candidates.map((c) => c.assessment));
  const picked = chosen === null ? null : (candidates[chosen]?.assessment.chosen ?? null);
  if (chosen === null || picked === null)
    return ctx.fail("BEAD_BUS2_ARTWORK_NOT_ADMITTED", rejectionDetail(candidates));
  const theme = await ctx.readInput("theme");
  const item: ProducedItem = {
    attributes: artworkAttributes(
      { title: String(theme.attributes.title), size, source_kind: "generated" },
      picked.grid,
      picked.fidelity,
    ),
    content: { bytes: artworkPng(picked.grid), media_type: PNG_MEDIA_TYPE },
    report: reportFile(artworkReport(size, candidates, chosen)),
  };
  return { items: [item] };
}

export async function runArtGenerate(
  ctx: OrchestrationContext<z.output<typeof ArtGenerateParams>>,
  params: z.output<typeof ArtGenerateParams>,
): Promise<ProductionOutput> {
  const size = artSizeByKey(params.size);
  const theme = themeFieldsOf((await ctx.readInput("theme")).content);
  const prompt = artPrompt(theme.subject_en, theme.style_hint, size);
  const keys = candidateKeys(params.candidates);
  for (const key of keys)
    await ctx.submitChild(key, "images.generate", { prompt, ...imageRequest(size) }, { required: false });
  const { children } = await ctx.awaitChildren(keys);
  const bought: { name: string; id: string }[] = [];
  const failures: string[] = [];
  keys.forEach((key, index) => {
    const child = children[key];
    if (child === undefined) throw new Error(`awaitChildren returned no outcome for ${key}`);
    if (child.state === "SUCCEEDED") {
      const id = (child.result as { evidence_id?: unknown }).evidence_id;
      if (typeof id !== "string") throw new Error(`images.generate child ${key} returned no evidence_id`);
      bought.push({ name: `候选 ${index + 1}`, id });
    } else failures.push(`${key} ${child.code}`);
  });
  if (bought.length === 0) {
    const detail = failures.join("；");
    // 花费不明或熔断：照实说明且不可重试；否则重试可以再买。
    if (failures.some((f) => PURCHASE_STOPPERS.has(f.split(" ")[1] as string)))
      ctx.fail("IMAGE_PURCHASE_HALTED", detail);
    ctx.fail("BEAD_BUS2_NO_CANDIDATE", detail);
  }
  const candidates = await ctx.step("assess", () => assessEvidence(ctx, bought, size));
  return produce(ctx, size, candidates);
}

export async function executeArtSelect(
  ctx: GameContext<z.output<typeof ArtSelectParams>>,
  params: z.output<typeof ArtSelectParams>,
): Promise<ProductionOutput> {
  const size = artSizeByKey(params.size);
  const evidence = params.evidence.map((id, index) => ({ name: `候选 ${index + 1}`, id }));
  return produce(ctx, size, await assessEvidence(ctx, evidence, size));
}
