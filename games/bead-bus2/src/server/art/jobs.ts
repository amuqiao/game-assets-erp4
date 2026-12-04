// 画作的两个 Job 的执行体（B2-0005 §3.2，R35、R36）。`art_generate`：
//   step plan_input → [两步策略] 子 Job brief → 子 Job expand_1（texts.generate）→ step prompt_1 校验与拼装 → 不合格时子 Job
//   expand_2（带修正原因）→ step prompt_2 → 仍不合格 BEAD_BUS2_PROMPT_INVALID（不买图）→ `candidates` 个可选的生图
//   子 Job（共用同一提示词）→ 读证据 → step assess 跑管线 →（开了可读性时）评审：每张准入候选一个可选的
//   `images.match` 子 Job，读数只进报告与属性 → 挑选 → 落件（1 张时不挑、准入不过即失败）。评审不参与准入与挑选，
//   失败记为「未测」：开关开或关、评审成败，选中的候选与原件都一样。
// 两步策略（`llm_art_director`，默认）在扩写前先有一个构思子 Job `brief`（TEXT）。`art_select` 凭已买证据重跑同一条管线（免费，不知道原提示词）。声明在 `module.ts`。
import { type GameContext, type OrchestrationContext, type ProducedItem, type ProductionOutput, z } from "@erp4/sdk";
import type { ArtGenerateParams, ArtSelectParams } from "../job-schemas.ts";
import { themeFieldsOf } from "../theme.ts";
import { VOCAB } from "../vocab-data.ts";
import { artworkAttributes, artworkPng, PNG_MEDIA_TYPE, type PromptSource, sourceAttributes } from "./artwork-file.ts";
import { type Assessment, assessImage, chooseCandidate } from "./pipeline.ts";
import { NO_SETTING, PROMPT_STRATEGIES, planInput } from "./prompt/index.ts";
import type { PromptInput, PromptSetting } from "./prompt/input.ts";
import type { PromptBuild, PromptStrategy, TextsGenerateRequest } from "./prompt/types.ts";
import {
  artworkReport,
  type CandidateReport,
  type ExpansionRound,
  type PromptRecord,
  promptSummary,
  rejectionDetail,
  reportFile,
} from "./report.ts";
import {
  IMAGES_MATCH,
  MatchResult,
  type ReadabilityReading,
  readabilityKey,
  readabilityLabels,
  readableValue,
  readingOf,
} from "./review/index.ts";
import { type ArtSize, artSizeByKey } from "./sizes.ts";

/** 平台的文本生成子 Job 类型（ADR-0019 §8–§15）。 */
export const TEXTS_GENERATE = "texts.generate";
/** 平台的生图子 Job 类型（ADR-0019）。 */
export const IMAGES_GENERATE = "images.generate";
/** 扩写轮数上限（B2-0005 §3.2：修正 1 次）。 */
export const EXPANSION_ROUNDS = 2;

/** 候选子 Job 的调用键（B2-0005 §3）：`candidate_1` … `candidate_<n>`。 */
export const candidateKeys = (n: number): string[] => Array.from({ length: n }, (_, i) => `candidate_${i + 1}`);
/** 两步策略的构思子 Job 的调用键。 */
export const BRIEF_KEY = "brief";
/** 扩写子 Job 的调用键：`expand_1`、`expand_2`。 */
export const expansionKey = (round: number): string => `expand_${round}`;
/** 生图请求（B2-0005 §3）：画布按预设的宽高比，低质量。 */
export const imageRequest = (size: ArtSize) => ({ size: size.canvas, quality: "low" }) as const;
/** 花费不明或熔断：之后不再买，失败不可重试（ADR-0019 §4）。 */
const PURCHASE_STOPPERS = new Set(["COST_UNKNOWN", "IMAGE_PURCHASE_HALTED"]);
/** 扩写收到但不可用（截断、拒答、非 JSON）：按不合格处理，进修正轮（B2-0005 §3.7）。 */
export const TEXT_OUTPUT_INVALID = "TEXT_OUTPUT_INVALID";

/** `texts.generate` 的结果（ADR-0019 §9）：本游戏严格读取，形状不对是平台违约，不是悄悄跳过。 */
export const TextsResult = z.strictObject({
  text: z.string(),
  output: z.unknown(),
  model: z.string(),
  finish: z.literal("COMPLETED"),
  usage: z
    .strictObject({
      input_tokens: z.int().min(0),
      cached_input_tokens: z.int().min(0),
      output_tokens: z.int().min(0),
      reasoning_tokens: z.int().min(0),
    })
    .nullable(),
});

/** `images.generate` 的结果（ADR-0019）：证据与实际调用的模型；形状不对是平台违约。 */
const ImagesResult = z.strictObject({ evidence_id: z.string(), model: z.string() });

type Ctx = Pick<GameContext<unknown>, "readEvidence" | "readInput" | "fail">;

/** 一张已买的图：候选名、证据与生图模型（凭证据重选时不知道模型，为 null）。 */
interface Bought {
  readonly name: string;
  readonly id: string;
  readonly model: string | null;
}

/** 读证据、逐张评估。 */
async function assessEvidence(
  ctx: Pick<GameContext<unknown>, "readEvidence">,
  evidence: readonly Bought[],
  size: ArtSize,
): Promise<CandidateReport[]> {
  const candidates: CandidateReport[] = [];
  for (const { name, id, model } of evidence) {
    const read = await ctx.readEvidence(id);
    const assessment: Assessment = assessImage(read.content, size);
    candidates.push({ name, evidence_id: id, model, assessment, readability: null });
  }
  return candidates;
}

/** 失败详情：有提示词时末尾附一行摘要。 */
const withPrompt = (detail: string, prompt: PromptRecord | null) =>
  prompt === null ? detail : `${detail}\n${promptSummary(prompt)}`;

/** 属性 `readable`：测得才写，没测或没测成不写。 */
const readableAttribute = (reading: ReadabilityReading | null) =>
  reading?.status === "MEASURED" ? { readable: readableValue(reading) } : {};

/** 挑选并落件；都不准入时以 `BEAD_BUS2_ARTWORK_NOT_ADMITTED` 失败，详情逐张写明差在哪条。 */
async function produce(
  ctx: Ctx,
  size: ArtSize,
  candidates: readonly CandidateReport[],
  prompt: PromptRecord | null,
  setting: PromptSetting,
  vocabVersion: string | null,
): Promise<ProductionOutput> {
  const chosen = chooseCandidate(candidates.map((c) => c.assessment));
  const picked = chosen === null ? null : (candidates[chosen]?.assessment.chosen ?? null);
  if (chosen === null || picked === null)
    return ctx.fail("BEAD_BUS2_ARTWORK_NOT_ADMITTED", withPrompt(rejectionDetail(candidates), prompt));
  const theme = await ctx.readInput("theme");
  const strategy: PromptSource = prompt === null ? "none" : prompt.strategy;
  const item: ProducedItem = {
    attributes: {
      ...artworkAttributes(
        { title: String(theme.attributes.title), size, source_kind: "generated" },
        picked.grid,
        picked.fidelity,
      ),
      ...sourceAttributes({
        strategy,
        version: prompt?.version ?? null,
        text_model: prompt === null ? null : textModelOf(prompt),
        image_model: candidates[chosen]?.model ?? null,
      }),
      ...readableAttribute(candidates[chosen]?.readability ?? null),
      ...(vocabVersion === null ? {} : { vocab_version: vocabVersion }),
      ...Object.fromEntries(Object.entries(setting).filter(([, value]) => value !== null)),
    },
    content: { bytes: artworkPng(picked.grid), media_type: PNG_MEDIA_TYPE },
    report: reportFile(artworkReport(size, candidates, chosen, prompt)),
  };
  return { items: [item] };
}

type Orchestration = OrchestrationContext<z.output<typeof ArtGenerateParams>>;

/**
 * 提示词（B2-0005 §3.2、§3.7）：最多扩写两轮（第二轮带上一轮的不合格原因）；扩写子 Job 被拒、不可用或超时即
 * `BEAD_BUS2_PROMPT_EXPAND_FAILED`（可重试：重试只重跑失败的扩写），输出不可用与校验不过进修正轮，两轮都不合格即
 * `BEAD_BUS2_PROMPT_INVALID`（不可重试：重试会复用两次已成功的扩写）。一次扩写供全部候选共用。
 */
async function preparePrompt(ctx: Orchestration, strategy: PromptStrategy, input: PromptInput): Promise<PromptRecord> {
  const rounds: ExpansionRound[] = [];
  const brief = strategy.brief === undefined ? null : await prepareBrief(ctx, strategy.brief(input), rounds);
  let repair: readonly string[] | null = null;
  for (let round = 1; round <= EXPANSION_ROUNDS; round += 1) {
    const request = strategy.expansion(input, repair, brief);
    const key = expansionKey(round);
    await ctx.submitChild(key, TEXTS_GENERATE, { ...request }, { required: false });
    const child = (await ctx.awaitChildren([key])).children[key];
    if (child === undefined) throw new Error(`awaitChildren returned no outcome for ${key}`);
    if (child.state !== "SUCCEEDED" && child.code !== TEXT_OUTPUT_INVALID) {
      const earlier = expansions(rounds).map((r) => `${r.key}：${r.reasons.join("；")}`);
      ctx.fail("BEAD_BUS2_PROMPT_EXPAND_FAILED", [...earlier, `${key} ${child.code}`].join("\n"));
    }
    const result = child.state === "SUCCEEDED" ? TextsResult.parse(child.result) : null;
    const built: PromptBuild = await ctx.step(`prompt_${round}`, async () =>
      result === null
        ? { ok: false, reasons: [`扩写输出不可用（${TEXT_OUTPUT_INVALID}：截断、拒答或不是 JSON）`] }
        : strategy.build(input, result.output),
    );
    rounds.push({
      key,
      model: result?.model ?? null,
      reasoning_effort: request.reasoning_effort ?? null,
      usage: result?.usage ?? null,
      output: result?.output ?? null,
      reasons: built.ok ? [] : built.reasons,
    });
    if (built.ok)
      return { strategy: strategy.name, version: strategy.version, rounds, plan: built.plan, prompt: built.prompt };
    repair = built.reasons;
  }
  return ctx.fail(
    "BEAD_BUS2_PROMPT_INVALID",
    expansions(rounds)
      .map((r) => `${r.key}：${r.reasons.join("；")}`)
      .join("\n"),
  );
}

/** 扩写模型：最后一轮（合格的那轮）扩写实际用的模型。 */
function textModelOf(prompt: PromptRecord): string {
  const model = expansions(prompt.rounds).at(-1)?.model;
  if (model === undefined || model === null) throw new Error("a valid prompt has no expansion model");
  return model;
}

/** 扩写轮（不含构思）：失败详情只列扩写轮的不合格原因。 */
const expansions = (rounds: readonly ExpansionRound[]) => rounds.filter((r) => r.key !== BRIEF_KEY);

/**
 * 两步策略的构思（RS-15 `llm_art_director`）：一个 `texts.generate` 子 Job（TEXT），原文交给扩写，并作为一轮记进报告。
 * 被拒、不可用或超时即 `BEAD_BUS2_PROMPT_EXPAND_FAILED`（可重试）。
 */
async function prepareBrief(ctx: Orchestration, request: TextsGenerateRequest, rounds: ExpansionRound[]) {
  await ctx.submitChild(BRIEF_KEY, TEXTS_GENERATE, { ...request }, { required: false });
  const child = (await ctx.awaitChildren([BRIEF_KEY])).children[BRIEF_KEY];
  if (child === undefined) throw new Error(`awaitChildren returned no outcome for ${BRIEF_KEY}`);
  if (child.state !== "SUCCEEDED") return ctx.fail("BEAD_BUS2_PROMPT_EXPAND_FAILED", `${BRIEF_KEY} ${child.code}`);
  const result = TextsResult.parse(child.result);
  rounds.push({
    key: BRIEF_KEY,
    model: result.model,
    reasoning_effort: request.reasoning_effort ?? null,
    usage: result.usage,
    output: result.text,
    reasons: [],
  });
  return result.text;
}

export async function runArtGenerate(
  ctx: Orchestration,
  params: z.output<typeof ArtGenerateParams>,
): Promise<ProductionOutput> {
  const size = artSizeByKey(params.size);
  const theme = themeFieldsOf((await ctx.readInput("theme")).content);
  const strategy = PROMPT_STRATEGIES[params.prompt_strategy];
  const setting = {
    time_of_day: params.time_of_day ?? null,
    season: params.season ?? null,
    mood: params.mood ?? null,
  };
  // 禁令与词表版本随策略输入进检查点：恢复重跑时不因数据文件改过而变。
  const { input, vocab_version } = await ctx.step("plan_input", async () => ({
    input: planInput(theme, size, setting),
    vocab_version: VOCAB.version,
  }));
  const prompt = await preparePrompt(ctx, strategy, input);
  const keys = candidateKeys(params.candidates);
  for (const key of keys)
    await ctx.submitChild(key, IMAGES_GENERATE, { prompt: prompt.prompt, ...imageRequest(size) }, { required: false });
  const { children } = await ctx.awaitChildren(keys);
  const bought: Bought[] = [];
  const failures: string[] = [];
  keys.forEach((key, index) => {
    const child = children[key];
    if (child === undefined) throw new Error(`awaitChildren returned no outcome for ${key}`);
    if (child.state === "SUCCEEDED") {
      const { evidence_id, model } = ImagesResult.parse(child.result);
      bought.push({ name: `候选 ${index + 1}`, id: evidence_id, model });
    } else failures.push(`${key} ${child.code}`);
  });
  if (bought.length === 0) {
    const detail = withPrompt(failures.join("；"), prompt);
    // 花费不明或熔断：照实说明且不可重试；否则重试可以再买。
    if (failures.some((f) => PURCHASE_STOPPERS.has(f.split(" ")[1] as string)))
      ctx.fail("IMAGE_PURCHASE_HALTED", detail);
    ctx.fail("BEAD_BUS2_NO_CANDIDATE", detail);
  }
  const candidates = await ctx.step("assess", () => assessEvidence(ctx, bought, size));
  const measured = params.readability ? await measureReadability(ctx, theme.subject_en, candidates) : candidates;
  return produce(ctx, size, measured, prompt, setting, vocab_version);
}

/**
 * 评审 · 可读性（B2-0005 §3.12）：准入的候选各提交一个可选的 `images.match` 子 Job（切好的网格 PNG + 标签）。子 Job
 * 失败（如本机没有模型）记为「未测」并写明失败码，不让生图失败：评审只产出读数。
 */
async function measureReadability(
  ctx: Orchestration,
  subjectEn: string,
  candidates: readonly CandidateReport[],
): Promise<CandidateReport[]> {
  const labels = readabilityLabels(subjectEn);
  const measured = candidates.map((c, index) => ({ c, key: readabilityKey(index + 1) }));
  const admitted = measured.filter(({ c }) => c.assessment.problems.length === 0 && c.assessment.chosen !== null);
  if (admitted.length === 0) return [...candidates];
  for (const { c, key } of admitted) {
    const image = Buffer.from(artworkPng((c.assessment.chosen as NonNullable<Assessment["chosen"]>).grid)).toString(
      "base64",
    );
    await ctx.submitChild(key, IMAGES_MATCH, { image, labels }, { required: false });
  }
  const { children } = await ctx.awaitChildren(admitted.map(({ key }) => key));
  const readings = new Map<string, ReadabilityReading>();
  for (const { key } of admitted) {
    const child = children[key];
    if (child === undefined) throw new Error(`awaitChildren returned no outcome for ${key}`);
    readings.set(
      key,
      child.state === "SUCCEEDED"
        ? readingOf(MatchResult.parse(child.result), labels)
        : { status: "UNMEASURED", reason: child.code },
    );
  }
  return measured.map(({ c, key }) => ({ ...c, readability: readings.get(key) ?? null }));
}

export async function executeArtSelect(
  ctx: GameContext<z.output<typeof ArtSelectParams>>,
  params: z.output<typeof ArtSelectParams>,
): Promise<ProductionOutput> {
  const size = artSizeByKey(params.size);
  const evidence = params.evidence.map((id, index) => ({ name: `候选 ${index + 1}`, id, model: null }));
  return produce(ctx, size, await assessEvidence(ctx, evidence, size), null, NO_SETTING, null);
}
