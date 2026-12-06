// 画作的两个 Job 的执行体（B2-0005 §3，R35、R36、R59）。`art_generate`：
//   step draw 按种子抽角色与搭配 → 子 Job write（texts.generate，低推理）挑一对、写名称、小故事与英文画面描述 →
//   step prompt 校验并由代码按每张原图的提示词策略拼最终提示词（不合格即 BEAD_BUS2_WRITE_INVALID，不买图）→ `candidates`
//   个可选的生图子 Job（第 i 张用第 i 个策略，R65）→ 读证据 → step assess 跑管线（每张原图切格合并后按方案 × 变体加工成多个候选，R64）→ 挑选（全部
//   原图的全部准入候选按画面规格：损失小 → 保真分高）→（开了可读性时）评审：选中候选一个可选的 `images.match` 子 Job，
//   读数只进报告与属性 → 落件（都不准入即失败）。评审不参与准入与挑选，失败记为「未测」。
// 手写名称与英文描述时跳过抽签与写画面，step prompt 只拼提示词。`art_select` 凭已买证据重跑同一条管线（免费，不知道原提示词）。
import { type GameContext, type OrchestrationContext, type ProducedItem, type ProductionOutput, z } from "@erp4/sdk";
import type { ArtGenerateParams, ArtSelectParams, ProcessParams } from "../job-schemas.ts";
import { VOCAB } from "../vocab-data.ts";
import { artworkAttributes, artworkPng, PNG_MEDIA_TYPE, sourceAttributes } from "./artwork-file.ts";
import { type Assessment, assessImage, type Choice, chooseCandidate, type ProcessSettings } from "./pipeline.ts";
import {
  assemblePrompt,
  checkPicture,
  drawChoices,
  PROMPT_STRATEGIES,
  PROMPT_VERSION,
  type PromptStrategy,
  promptColors,
  promptStrategiesFor,
  WRITE_KEY,
  WRITE_REASONING,
  writeRequest,
} from "./prompt/index.ts";
import {
  artworkReport,
  type CandidateReport,
  type ProcessRecord,
  type PromptRecord,
  type PromptStrategyRef,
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
import { type ArtSize, artSizeByKey, withTransparent } from "./sizes.ts";

/** 平台的文本生成子 Job 类型（ADR-0019 §8–§15）。 */
export const TEXTS_GENERATE = "texts.generate";
/** 平台的生图子 Job 类型（ADR-0019）。 */
export const IMAGES_GENERATE = "images.generate";

/** 候选子 Job 的调用键（B2-0005 §3）：`candidate_1` … `candidate_<n>`。 */
export const candidateKeys = (n: number): string[] => Array.from({ length: n }, (_, i) => `candidate_${i + 1}`);
/** 生图请求（B2-0005 §3）：画布按预设的宽高比，低质量；留空要透明背景，铺满要不透明的整张插画（R63）。 */
export const imageRequest = (size: ArtSize) =>
  ({
    size: size.canvas,
    quality: "low",
    background: size.composition === "SUBJECT" ? "transparent" : "opaque",
  }) as const;
/** 花费不明或熔断：之后不再买，失败不可重试（ADR-0019 §4）。 */
const PURCHASE_STOPPERS = new Set(["COST_UNKNOWN", "IMAGE_PURCHASE_HALTED"]);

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

type Ctx = Pick<GameContext<unknown>, "readEvidence" | "fail">;

/** 一张已买的图：候选名、证据、生图模型与提示词策略（凭证据重选时不知道，为 null）。 */
interface Bought {
  readonly name: string;
  readonly id: string;
  readonly model: string | null;
  readonly strategy: PromptStrategyRef | null;
}

/** 加工参数（R64、R65）。 */
export type ProcessArgs = z.output<typeof ProcessParams>;

/** 读证据、逐张评估（每张按方案 × 变体加工成多个候选）。 */
async function assessEvidence(
  ctx: Pick<GameContext<unknown>, "readEvidence">,
  evidence: readonly Bought[],
  size: ArtSize,
  process: ProcessArgs,
  seed: number,
): Promise<CandidateReport[]> {
  const candidates: CandidateReport[] = [];
  for (const [image, { name, id, model, strategy }] of evidence.entries()) {
    const read = await ctx.readEvidence(id);
    const settings: ProcessSettings = {
      plans: process.plans,
      variants: process.variants,
      loop_steps: process.loop_steps,
      loop_candidates: process.loop_candidates,
      loop_keep: process.loop_keep,
      chain_pick: process.chain_pick,
      seed,
      image,
    };
    const assessment: Assessment = assessImage(read.content, size, settings);
    candidates.push({ name, evidence_id: id, model, strategy, assessment, readability: null });
  }
  return candidates;
}

/** 失败详情：有提示词时末尾附一行摘要。 */
const withPrompt = (detail: string, prompt: PromptRecord | null) =>
  prompt === null ? detail : `${detail}\n${promptSummary(prompt)}`;

/** 属性 `readable`：测得才写，没测或没测成不写。 */
const readableAttribute = (reading: ReadabilityReading | null) =>
  reading?.status === "MEASURED" ? { readable: readableValue(reading) } : {};

/** 挑选；都不准入时以 `BEAD_BUS2_ARTWORK_NOT_ADMITTED` 失败，详情逐张写明差在哪条。 */
function choose(
  ctx: Ctx,
  candidates: readonly CandidateReport[],
  process: ProcessArgs,
  prompt: PromptRecord | null,
): Choice {
  const chosen = chooseCandidate(
    candidates.map((c) => c.assessment),
    process.final_pick,
  );
  if (chosen === null)
    return ctx.fail("BEAD_BUS2_ARTWORK_NOT_ADMITTED", withPrompt(rejectionDetail(candidates), prompt));
  return chosen;
}

/** 选中的加工候选。 */
export const pickedOf = (candidates: readonly CandidateReport[], chosen: Choice) => {
  const picked = candidates[chosen.image]?.assessment.processed[chosen.candidate];
  if (picked === undefined) throw new Error(`no candidate ${chosen.image}/${chosen.candidate}`);
  return picked;
};

/** 落件。`prompt` 为 null 即凭证据重选。 */
function produce(
  size: ArtSize,
  title: string,
  candidates: readonly CandidateReport[],
  chosen: Choice,
  prompt: PromptRecord | null,
  process: ProcessRecord,
): ProductionOutput {
  const picked = pickedOf(candidates, chosen);
  const image = candidates[chosen.image] as CandidateReport;
  const item: ProducedItem = {
    attributes: {
      ...artworkAttributes({ title, size, source_kind: "generated" }, picked.grid, picked.fidelity),
      ...sourceAttributes({
        picture: prompt?.picture ?? null,
        brief: prompt?.brief ?? null,
        prompt_version: prompt?.version ?? null,
        text_model: prompt?.write?.model ?? null,
        image_model: image.model,
      }),
      ...(image.strategy === null
        ? {}
        : { prompt_strategy: image.strategy.key, prompt_strategy_version: image.strategy.version }),
      process_plan: picked.plan,
      process_steps: picked.steps.filter((s) => s.source === "LOOP").length,
      process_changed: Math.round(picked.changed_share * 1000) / 1000,
      ...readableAttribute(image.readability),
      ...(prompt === null ? {} : { vocab_version: prompt.vocab_version }),
    },
    content: { bytes: artworkPng(picked.grid), media_type: PNG_MEDIA_TYPE },
    report: reportFile(artworkReport(size, candidates, chosen, prompt, process)),
  };
  return { items: [item] };
}

type Params = z.output<typeof ArtGenerateParams>;
type Orchestration = OrchestrationContext<Params>;

/**
 * 抽签与写画面（B2-0005 §1、§3.7）：抽签与当时的禁令、模板、数据版本一起进检查点（恢复重跑时不因数据文件改过而变）；
 * 写画面子 Job 失败（被拒、超时、输出不可用）即 `BEAD_BUS2_WRITE_FAILED`（可重试，只重跑写画面）；子 Job 成功但
 * 校验不过即 `BEAD_BUS2_WRITE_INVALID`（不可重试：重试会复用已成功的写画面；重新提交即重新抽签）。
 */
async function drawnPrompt(
  ctx: Orchestration,
  params: Params,
  size: ArtSize,
  colors: number,
  seed: number,
  strategies: readonly PromptStrategy[],
) {
  const pick = <T extends { id: string }>(pools: readonly T[], ids: readonly string[] | undefined) =>
    ids === undefined ? pools : pools.filter((p) => ids.includes(p.id));
  const { draw, bans, template, version } = await ctx.step("draw", async () => ({
    draw: drawChoices(
      pick(VOCAB.characterPools, params.character_pools),
      pick(VOCAB.pairingPools, params.pairing_pools),
      seed,
    ),
    bans: VOCAB.bans,
    template: VOCAB.template,
    version: VOCAB.version,
  }));
  if (draw === null) return ctx.fail("BEAD_BUS2_NO_WORDS", "所选角色池或搭配池里没有可抽的词（都被禁用了）");
  const brief = params.brief ?? null;
  const request = writeRequest(draw, size, colors, brief, template, bans);
  await ctx.submitChild(WRITE_KEY, TEXTS_GENERATE, { ...request }, { required: false });
  const child = (await ctx.awaitChildren([WRITE_KEY])).children[WRITE_KEY];
  if (child === undefined) throw new Error(`awaitChildren returned no outcome for ${WRITE_KEY}`);
  // 子 Job 失败（被拒、超时、输出不可用）：重试会重跑它，所以可重试。
  if (child.state !== "SUCCEEDED") return ctx.fail("BEAD_BUS2_WRITE_FAILED", `${WRITE_KEY} ${child.code}`);
  const result = TextsResult.parse(child.result);
  const built = await ctx.step("prompt", async () => {
    const checked = checkPicture(draw, size, result.output);
    return checked.ok
      ? {
          ok: true as const,
          picture: checked.picture,
          prompts: strategyPrompts(strategies, (s) =>
            assemblePrompt(size, colors, checked.picture.subject_en, checked.picture.scene_en, bans, s),
          ),
        }
      : checked;
  });
  if (!built.ok) return ctx.fail("BEAD_BUS2_WRITE_INVALID", built.reasons.join("\n"));
  const record: PromptRecord = {
    version: PROMPT_VERSION,
    vocab_version: version,
    seed,
    colors,
    brief,
    draw,
    write: { model: result.model, reasoning_effort: WRITE_REASONING, usage: result.usage, output: result.output },
    picture: built.picture,
    prompts: built.prompts,
  };
  return record;
}

/** 手写的画面：不抽签、不调文本模型，只拼提示词（禁令与数据版本同样进检查点）。 */
async function writtenPrompt(
  ctx: Orchestration,
  size: ArtSize,
  colors: number,
  seed: number,
  title: string,
  subjectEn: string,
  sceneEn: string | null,
  strategies: readonly PromptStrategy[],
) {
  const subject = subjectEn.trim();
  const scene = sceneEn?.trim() ?? null;
  const { prompts, version } = await ctx.step("prompt", async () => ({
    prompts: strategyPrompts(strategies, (s) => assemblePrompt(size, colors, subject, scene, VOCAB.bans, s)),
    version: VOCAB.version,
  }));
  const record: PromptRecord = {
    version: PROMPT_VERSION,
    vocab_version: version,
    seed,
    colors,
    brief: null,
    draw: null,
    write: null,
    picture: {
      title: title.trim(),
      story_zh: null,
      subject_en: subject,
      scene_en: scene,
      character_pool: null,
      character: null,
      pairing: null,
      kind: null,
    },
    prompts,
  };
  return record;
}

/** 每张原图一条提示词：策略名、版本与全文。 */
const strategyPrompts = (strategies: readonly PromptStrategy[], assemble: (s: PromptStrategy) => string) =>
  strategies.map((s) => ({ strategy: s.key, strategy_version: s.version, prompt: assemble(s) }));

export async function runArtGenerate(ctx: Orchestration, params: Params): Promise<ProductionOutput> {
  const size = withTransparent(artSizeByKey(params.size), params.transparent);
  const seed = params.seed ?? ctx.seed();
  const colors = promptColors(size, params.colors, seed);
  const strategies = promptStrategiesFor(size.composition, params.candidates, params.prompt_strategies);
  const prompt =
    params.title !== undefined && params.subject_en !== undefined
      ? await writtenPrompt(
          ctx,
          size,
          colors,
          seed,
          params.title,
          params.subject_en,
          params.scene_en ?? null,
          strategies,
        )
      : await drawnPrompt(ctx, params, size, colors, seed, strategies);
  const keys = candidateKeys(params.candidates);
  for (const [index, key] of keys.entries()) {
    const text = (prompt.prompts[index] as PromptRecord["prompts"][number]).prompt;
    await ctx.submitChild(key, IMAGES_GENERATE, { prompt: text, ...imageRequest(size) }, { required: false });
  }
  const { children } = await ctx.awaitChildren(keys);
  const bought: Bought[] = [];
  const failures: string[] = [];
  keys.forEach((key, index) => {
    const child = children[key];
    if (child === undefined) throw new Error(`awaitChildren returned no outcome for ${key}`);
    if (child.state === "SUCCEEDED") {
      const { evidence_id, model } = ImagesResult.parse(child.result);
      const used = prompt.prompts[index] as PromptRecord["prompts"][number];
      bought.push({
        name: `原图 ${index + 1}`,
        id: evidence_id,
        model,
        strategy: { key: used.strategy, version: used.strategy_version },
      });
    } else failures.push(`${key} ${child.code}`);
  });
  if (bought.length === 0) {
    const detail = withPrompt(failures.join("；"), prompt);
    // 花费不明或熔断：照实说明且不可重试；否则重试可以再买。
    if (failures.some((f) => PURCHASE_STOPPERS.has(f.split(" ")[1] as string)))
      ctx.fail("IMAGE_PURCHASE_HALTED", detail);
    ctx.fail("BEAD_BUS2_NO_CANDIDATE", detail);
  }
  const candidates = await ctx.step("assess", () => assessEvidence(ctx, bought, size, params.process, seed));
  const chosen = choose(ctx, candidates, params.process, prompt);
  const measured = params.readability
    ? await measureReadability(ctx, prompt.picture.subject_en, candidates, chosen)
    : candidates;
  return produce(size, prompt.picture.title, measured, chosen, prompt, { ...params.process, seed });
}

/**
 * 评审 · 可读性（B2-0005 §3.12）：选中的候选提交一个可选的 `images.match` 子 Job（网格 PNG + 标签），读数记在它所在的
 * 原图上。子 Job 失败（如本机没有模型）记为「未测」并写明失败码，不让生图失败：评审只产出读数。
 */
async function measureReadability(
  ctx: Orchestration,
  subjectEn: string,
  candidates: readonly CandidateReport[],
  chosen: Choice,
): Promise<CandidateReport[]> {
  const labels = readabilityLabels(subjectEn);
  const key = readabilityKey(chosen.image + 1);
  const image = Buffer.from(artworkPng(pickedOf(candidates, chosen).grid)).toString("base64");
  await ctx.submitChild(key, IMAGES_MATCH, { image, labels }, { required: false });
  const child = (await ctx.awaitChildren([key])).children[key];
  if (child === undefined) throw new Error(`awaitChildren returned no outcome for ${key}`);
  const reading: ReadabilityReading =
    child.state === "SUCCEEDED"
      ? readingOf(MatchResult.parse(child.result), labels)
      : { status: "UNMEASURED", reason: child.code };
  return candidates.map((c, index) => (index === chosen.image ? { ...c, readability: reading } : c));
}

export async function executeArtSelect(
  ctx: GameContext<z.output<typeof ArtSelectParams>>,
  params: z.output<typeof ArtSelectParams>,
): Promise<ProductionOutput> {
  const size = withTransparent(artSizeByKey(params.size), params.transparent);
  const seed = params.seed ?? ctx.seed();
  const evidence = params.evidence.map((id, index) => {
    const key = params.prompt_strategies?.[index];
    const strategy = key === undefined ? null : { key, version: PROMPT_STRATEGIES.get(key).version };
    return { name: `原图 ${index + 1}`, id, model: null, strategy };
  });
  const candidates = await assessEvidence(ctx, evidence, size, params.process, seed);
  return produce(size, params.title, candidates, choose(ctx, candidates, params.process, null), null, {
    ...params.process,
    seed,
  });
}
