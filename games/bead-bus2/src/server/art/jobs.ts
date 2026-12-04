// 画作的两个 Job 的执行体（B2-0005 §3，R35、R36、R59）。`art_generate`：
//   step draw 按种子抽角色与搭配 → 子 Job write（texts.generate，低推理）挑一对、写名称、小故事与英文画面描述 →
//   step prompt 校验并由代码拼最终提示词（不合格即 BEAD_BUS2_WRITE_INVALID，不买图）→ `candidates` 个可选的生图子 Job
//   （共用同一提示词）→ 读证据 → step assess 跑管线 →（开了可读性时）评审：每张准入候选一个可选的 `images.match`
//   子 Job，读数只进报告与属性 → 挑选 → 落件（1 张时不挑、准入不过即失败）。评审不参与准入与挑选，失败记为「未测」。
// 手写名称与英文描述时跳过抽签与写画面，step prompt 只拼提示词。`art_select` 凭已买证据重跑同一条管线（免费，不知道原提示词）。
import { type GameContext, type OrchestrationContext, type ProducedItem, type ProductionOutput, z } from "@erp4/sdk";
import type { ArtGenerateParams, ArtSelectParams } from "../job-schemas.ts";
import { VOCAB } from "../vocab-data.ts";
import { artworkAttributes, artworkPng, PNG_MEDIA_TYPE, sourceAttributes } from "./artwork-file.ts";
import { type Assessment, assessImage, chooseCandidate } from "./pipeline.ts";
import {
  assemblePrompt,
  checkPicture,
  drawChoices,
  NO_SETTING,
  PROMPT_VERSION,
  type PromptSetting,
  promptColors,
  WRITE_KEY,
  WRITE_REASONING,
  writeRequest,
} from "./prompt/index.ts";
import {
  artworkReport,
  type CandidateReport,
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
import { type ArtSize, artSizeByKey, withTransparent } from "./sizes.ts";

/** 平台的文本生成子 Job 类型（ADR-0019 §8–§15）。 */
export const TEXTS_GENERATE = "texts.generate";
/** 平台的生图子 Job 类型（ADR-0019）。 */
export const IMAGES_GENERATE = "images.generate";

/** 候选子 Job 的调用键（B2-0005 §3）：`candidate_1` … `candidate_<n>`。 */
export const candidateKeys = (n: number): string[] => Array.from({ length: n }, (_, i) => `candidate_${i + 1}`);
/** 生图请求（B2-0005 §3）：画布按预设的宽高比，低质量。 */
/** 生图请求：留空构图要透明背景（直接出透明 PNG，不再画品红底抠图），铺满构图要不透明背景（R60、RS-19）。 */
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

/** 挑选并落件；都不准入时以 `BEAD_BUS2_ARTWORK_NOT_ADMITTED` 失败，详情逐张写明差在哪条。`prompt` 为 null 即凭证据重选。 */
async function produce(
  ctx: Ctx,
  size: ArtSize,
  title: string,
  candidates: readonly CandidateReport[],
  prompt: PromptRecord | null,
  setting: PromptSetting,
): Promise<ProductionOutput> {
  const chosen = chooseCandidate(candidates.map((c) => c.assessment));
  const picked = chosen === null ? null : (candidates[chosen]?.assessment.chosen ?? null);
  if (chosen === null || picked === null)
    return ctx.fail("BEAD_BUS2_ARTWORK_NOT_ADMITTED", withPrompt(rejectionDetail(candidates), prompt));
  const item: ProducedItem = {
    attributes: {
      ...artworkAttributes({ title, size, source_kind: "generated" }, picked.grid, picked.fidelity),
      ...sourceAttributes({
        picture: prompt?.picture ?? null,
        prompt_version: prompt?.version ?? null,
        text_model: prompt?.write?.model ?? null,
        image_model: candidates[chosen]?.model ?? null,
      }),
      ...readableAttribute(candidates[chosen]?.readability ?? null),
      ...(prompt === null ? {} : { vocab_version: prompt.vocab_version }),
      ...Object.fromEntries(Object.entries(setting).filter(([, value]) => value !== null)),
    },
    content: { bytes: artworkPng(picked.grid), media_type: PNG_MEDIA_TYPE },
    report: reportFile(artworkReport(size, candidates, chosen, prompt)),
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
  setting: PromptSetting,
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
  const request = writeRequest(draw, size, template, bans);
  await ctx.submitChild(WRITE_KEY, TEXTS_GENERATE, { ...request }, { required: false });
  const child = (await ctx.awaitChildren([WRITE_KEY])).children[WRITE_KEY];
  if (child === undefined) throw new Error(`awaitChildren returned no outcome for ${WRITE_KEY}`);
  // 子 Job 失败（被拒、超时、输出不可用）：重试会重跑它，所以可重试。
  if (child.state !== "SUCCEEDED") return ctx.fail("BEAD_BUS2_WRITE_FAILED", `${WRITE_KEY} ${child.code}`);
  const result = TextsResult.parse(child.result);
  const built = await ctx.step("prompt", async () => {
    const checked = checkPicture(draw, result.output);
    return checked.ok
      ? {
          ok: true as const,
          picture: checked.picture,
          prompt: assemblePrompt(size, colors, checked.picture.subject_en, setting, bans),
        }
      : checked;
  });
  if (!built.ok) return ctx.fail("BEAD_BUS2_WRITE_INVALID", built.reasons.join("\n"));
  const record: PromptRecord = {
    version: PROMPT_VERSION,
    vocab_version: version,
    seed,
    colors,
    draw,
    write: { model: result.model, reasoning_effort: WRITE_REASONING, usage: result.usage, output: result.output },
    picture: built.picture,
    prompt: built.prompt,
  };
  return record;
}

/** 手写的画面：不抽签、不调文本模型，只拼提示词（禁令与数据版本同样进检查点）。 */
async function writtenPrompt(
  ctx: Orchestration,
  size: ArtSize,
  colors: number,
  seed: number,
  setting: PromptSetting,
  title: string,
  subjectEn: string,
) {
  const subject = subjectEn.trim();
  const { prompt, version } = await ctx.step("prompt", async () => ({
    prompt: assemblePrompt(size, colors, subject, setting, VOCAB.bans),
    version: VOCAB.version,
  }));
  const record: PromptRecord = {
    version: PROMPT_VERSION,
    vocab_version: version,
    seed,
    colors,
    draw: null,
    write: null,
    picture: {
      title: title.trim(),
      story_zh: null,
      subject_en: subject,
      character_pool: null,
      character: null,
      pairing: null,
      kind: null,
    },
    prompt,
  };
  return record;
}

export async function runArtGenerate(ctx: Orchestration, params: Params): Promise<ProductionOutput> {
  const size = withTransparent(artSizeByKey(params.size), params.transparent);
  const setting = {
    time_of_day: params.time_of_day ?? null,
    season: params.season ?? null,
    mood: params.mood ?? null,
  };
  const seed = params.seed ?? ctx.seed();
  const colors = promptColors(size, params.colors, seed);
  const prompt =
    params.title !== undefined && params.subject_en !== undefined
      ? await writtenPrompt(ctx, size, colors, seed, setting, params.title, params.subject_en)
      : await drawnPrompt(ctx, params, size, colors, seed, setting);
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
  const measured = params.readability
    ? await measureReadability(ctx, prompt.picture.subject_en, candidates)
    : candidates;
  return produce(ctx, size, prompt.picture.title, measured, prompt, setting);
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
  const size = withTransparent(artSizeByKey(params.size), params.transparent);
  const evidence = params.evidence.map((id, index) => ({ name: `候选 ${index + 1}`, id, model: null }));
  return produce(ctx, size, params.title, await assessEvidence(ctx, evidence, size), null, NO_SETTING);
}
