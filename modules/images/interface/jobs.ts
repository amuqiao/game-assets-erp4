// `images.generate` (ADR-0019 §1): the internal platform leaf that buys one image, on its own queue with a global
// limit of 4 (the worst loss under one root when outcomes turn unknown, §4). Its root admission hook freezes the
// game's provider and model into the basis of every root whose call closure reaches it (`validate_only` included);
// children inherit it, and the frozen model wins over the `model?` parameter. Also the daily per-game cleanup of
// expired evidence and ledger rows (`images.purge_evidence`, INTERNAL, ADR-0017 §3) and its system schedule; and the
// free image–text matcher `images.match` (ADR-0019 §16) on its own one-at-a-time queue. 「自定义生图」`images.custom`
// 是公开的编排：按 `count` 提交必需的 `images.generate` 子 Job（每个只买一张），结果列出各张证据；它不收参考图。
// 受理时按冻结的模型核对能力（参考张数、透明，ADR-0042 §6）：不支持即 422，不静默降级；`images.generate` 只放行
// 根 Job 授予的参考（`IMAGE_REFERENCES_BASIS_KEY`）。
import { DEFAULT_QUEUE, defineJob, defineQueue } from "@erp4/jobs";
import type { ModuleSchedule } from "@erp4/platform";
import { AppError, type Tx } from "@erp4/platform";
import { z } from "zod";
import type { CleanupReport } from "../application/cleanup.ts";
import {
  commitGenerated,
  FROZEN_BASIS_KEY,
  frozenProviderOf,
  type GenerateDeps,
  generateImage,
  grantsOf,
} from "../application/generate.ts";
import { type ImageMatcher, MATCH_IMAGE_BYTES_MAX, matchImage } from "../application/match.ts";
import { frozenProvider, type SettingsDeps } from "../application/settings.ts";
import type { FrozenImageProvider, ImageModelNeeds } from "../contract/index.ts";
import { IMAGES_CUSTOM_JOB_TYPE, IMAGES_GENERATE_JOB_TYPE, IMAGES_MATCH_JOB_TYPE } from "../contract/index.ts";
import { IMAGE_BACKGROUNDS, IMAGE_QUALITIES, isImageSize, unsupported } from "../domain/models.ts";

export const IMAGES_QUEUE = defineQueue({ name: "images.generate", globalConcurrency: 4 });
/** CPU inference, one at a time per deployment (ADR-0019 §16); polled like the hot queues. */
export const MATCH_QUEUE = defineQueue({ name: "images.match", globalConcurrency: 1, minPollingIntervalMs: 200 });
export const MATCH_TIMEOUT_MS = 2 * 60 * 1000;

const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const PRINTABLE_ASCII = /^[\x20-\x7e]+$/;

export const MatchParams = z.strictObject({
  image: z
    .string()
    .min(1)
    .max(Math.ceil(MATCH_IMAGE_BYTES_MAX / 3) * 4)
    .regex(BASE64)
    .meta({ title: "图（PNG 的 base64，解码后不超过 64 KB、宽高不超过 512）" }),
  labels: z
    .array(z.string().min(1).max(200).regex(PRINTABLE_ASCII))
    .min(2)
    .max(64)
    .refine((labels) => new Set(labels).size === labels.length, { message: "标签不能重复" })
    .meta({ title: "文字标签（可打印 ASCII，互不相同）" }),
});

export const MatchResult = z.strictObject({
  model: z.string(),
  probabilities: z.array(z.number().min(0).max(1)),
});

/**
 * The attempt window: one whole send (provider timeout + object writes) must fit, with room for the queue wait; the
 * deadline check before sending refuses what would not finish in time (JOB_TIMEOUT).
 */
export const GENERATE_TIMEOUT_MS = 10 * 60 * 1000;

export const GenerateParams = z.strictObject({
  prompt: z.string().min(1).max(4000).meta({ title: "提示词" }),
  size: z
    .templateLiteral([z.int().positive(), "x", z.int().positive()])
    .refine(isImageSize, "尺寸宽高须为16的倍数，最长边3840，比例1:3至3:1，总像素655360至8294400")
    .meta({
      title: "尺寸",
      description: "WIDTHxHEIGHT，宽高为16的倍数，最长边3840，比例1:3至3:1，总像素655360至8294400",
      examples: ["1024x1024", "1024x1536", "1024x2048"],
    }),
  quality: z.enum(IMAGE_QUALITIES).meta({ title: "质量" }),
  background: z
    .enum(IMAGE_BACKGROUNDS)
    .optional()
    .meta({ title: "背景", description: "auto 由模型自定（不填即此）；transparent 透明；opaque 不透明" }),
  references: z
    .array(z.strictObject({ sha256: z.string().regex(/^[0-9a-f]{64}$/) }))
    .min(1)
    .max(16)
    .optional()
    .meta({ title: "参考图", description: "原件摘要；只能是根 Job 受理时绑定的参考（ADR-0042 §6）" }),
  model: z.string().min(1).optional().meta({ title: "模型（根受理时冻结的模型优先）" }),
});

export const GenerateResult = z.strictObject({ evidence_id: z.string(), model: z.string() });

/** 一次自定义生图最多买几张（每张一个子 Job）。 */
export const CUSTOM_COUNT_MAX = 4;

/** Refuses at admission what the frozen model cannot serve (ADR-0042 §6). */
export function checkModel(frozen: FrozenImageProvider, needs: ImageModelNeeds): void {
  const problems = unsupported(frozen.provider, frozen.model, needs);
  if (problems.length > 0) throw new AppError("IMAGE_MODEL_UNSUPPORTED", { detail: problems.join("；") });
}

export const CustomParams = z.strictObject({
  prompt: GenerateParams.shape.prompt,
  size: GenerateParams.shape.size,
  quality: z.enum(IMAGE_QUALITIES).default("low").meta({ title: "质量", description: "不填为 low" }),
  background: GenerateParams.shape.background,
  count: z.int().min(1).max(CUSTOM_COUNT_MAX).default(1).meta({ title: "张数", description: "每张单独买、单独计费" }),
});

export const CustomResult = z.strictObject({ images: z.array(GenerateResult).min(1) });

/** 子 Job 的调用键：`image_1` … `image_<count>`。 */
export const customImageKeys = (count: number): string[] => Array.from({ length: count }, (_, i) => `image_${i + 1}`);

/** The codes it may fail with (COST_UNKNOWN and JOB_TIMEOUT are the engine's, always allowed). */
const GENERATE_CODES = [
  "IMAGE_PROVIDER_NOT_SET",
  "IMAGE_PROVIDER_NOT_CONFIGURED",
  "IMAGE_PROVIDER_REJECTED",
  "IMAGE_IN_FLIGHT",
  "IMAGE_LOST",
  "IMAGE_SEND_DEFERRED",
  "IMAGE_CORRUPT",
  "IMAGE_PURCHASE_HALTED",
  "IMAGE_MODEL_UNSUPPORTED",
  "IMAGE_REFERENCE_NOT_GRANTED",
  "IMAGE_REFERENCE_MISSING",
];

function gameOf(gameId: string | null): string {
  if (gameId === null) throw new Error("An images Job runs without a game");
  return gameId;
}

export const PURGE_EVIDENCE_JOB_TYPE = "images.purge_evidence";

/** Daily, one row per game (ADR-0017 §3; agent 裁决，M4). */
export const PURGE_EVIDENCE_SCHEDULE: ModuleSchedule = {
  key: "purge_evidence",
  name: "清理过期证据",
  scope: "GAME",
  cron: "0 4 * * *",
  job: { type: PURGE_EVIDENCE_JOB_TYPE, params: {} },
};

export function imagesJobTypes(deps: {
  readonly generate: GenerateDeps;
  readonly matcher: ImageMatcher;
  readonly settings: SettingsDeps;
  /** The game's evidence and ledger cleanup. */
  readonly purge: (gameId: string) => Promise<CleanupReport>;
}) {
  const generate = defineJob({
    type: IMAGES_GENERATE_JOB_TYPE,
    flow: [{ key: "generate", title: "生成图片并保存证据", kind: "JOB", after: [], paid: true }],
    title: "生图",
    description: "向本游戏选定的供应商买一张图，存为证据",
    visibility: "INTERNAL",
    kind: "PLAIN",
    execution: "LEAF",
    params: GenerateParams,
    result: GenerateResult,
    errors: GENERATE_CODES,
    queue: IMAGES_QUEUE.name,
    timeout_ms: GENERATE_TIMEOUT_MS,
    rootAdmit: async (tx, request) => ({
      basis: { [FROZEN_BASIS_KEY]: await frozenProvider(tx, deps.settings, request.game_id) },
    }),
    admit: async (tx, request) => {
      const inherited = request.parent?.basis ?? null;
      const references = request.params.references ?? [];
      const grants = inherited === null ? [] : grantsOf(inherited);
      const errors = references.flatMap((r, index) =>
        grants.some((g) => g.sha256 === r.sha256)
          ? []
          : [
              {
                pointer: `/params/references/${index}/sha256`,
                code: "NOT_ALLOWED" as const,
                message: "不是根 Job 绑定的参考",
              },
            ],
      );
      if (errors.length > 0) throw new AppError("IMAGE_REFERENCE_NOT_GRANTED", { errors });
      checkModel(await frozenOf(tx, inherited, request.game_id), {
        references: references.length,
        transparent: request.params.background === "transparent",
      });
      return {};
    },
    execute: (ctx, params) =>
      generateImage(
        deps.generate,
        {
          job_id: ctx.job_id,
          attempt: ctx.attempt,
          game_id: gameOf(ctx.game_id),
          basis: ctx.basis,
          deadline_ms: ctx.deadline_ms,
          guard: (tx) => ctx.guard(tx),
          recordCost: (tx, charge) => ctx.recordCost(tx, charge),
        },
        params,
      ),
    commit: async (tx, success) => ({
      result: await commitGenerated(deps.generate, tx, success.job_id, success.result),
    }),
  });
  /** The provider frozen into the inherited basis, or (a root) the one its root admission is freezing now. */
  const frozenOf = async (tx: Tx, inherited: Readonly<Record<string, unknown>> | null, gameId: string | null) =>
    inherited?.[FROZEN_BASIS_KEY] === undefined
      ? await frozenProvider(tx, deps.settings, gameId)
      : frozenProviderOf(inherited);
  const purge = defineJob({
    type: PURGE_EVIDENCE_JOB_TYPE,
    title: "清理过期证据",
    description: "删除本游戏过期的证据与未记账的生图台账行（未结束的 Job 绑定的证据保留）",
    visibility: "INTERNAL",
    kind: "PLAIN",
    execution: "LEAF",
    params: z.strictObject({}),
    result: z.strictObject({ evidence: z.int().min(0), kept: z.int().min(0), calls: z.int().min(0) }),
    errors: [],
    queue: DEFAULT_QUEUE.name,
    execute: async (ctx) => ({ ...(await deps.purge(gameOf(ctx.game_id))) }),
  });
  const match = defineJob({
    type: IMAGES_MATCH_JOB_TYPE,
    title: "图文匹配",
    description: "用本机模型判断一张小图更像哪条文字标签，返回与标签同序的概率（免费）",
    visibility: "INTERNAL",
    kind: "PLAIN",
    execution: "LEAF",
    params: MatchParams,
    result: MatchResult,
    errors: ["IMAGE_MATCH_INPUT_INVALID", "IMAGE_MATCHER_UNAVAILABLE"],
    queue: MATCH_QUEUE.name,
    timeout_ms: MATCH_TIMEOUT_MS,
    execute: async (_ctx, params) => ({ ...(await matchImage(deps.matcher, params)) }),
  });
  const custom = defineJob({
    type: IMAGES_CUSTOM_JOB_TYPE,
    title: "自定义生图",
    description: "按给定的提示词向本游戏选定的供应商买 1–4 张图，存为证据，不入库",
    visibility: "PUBLIC",
    kind: "PLAIN",
    execution: "ORCHESTRATED",
    params: CustomParams,
    result: CustomResult,
    // 子 Job 是必需的：任一张失败，引擎以 JOB_CHILD_FAILED 结束本 Job；已买到的图仍是证据，可按根 Job 查到。
    errors: GENERATE_CODES,
    queue: DEFAULT_QUEUE.name,
    childTypes: [IMAGES_GENERATE_JOB_TYPE],
    flow: [
      {
        key: "images",
        title: "按数量生成图片",
        kind: "CHILD",
        child_types: [IMAGES_GENERATE_JOB_TYPE],
        after: [],
        paid: true,
        note: "每份都要成功，已生成的证据可在根任务中查看",
      },
    ],
    admit: async (tx, request) => {
      checkModel(await frozenOf(tx, null, request.game_id), {
        references: 0,
        transparent: request.params.background === "transparent",
      });
      return {};
    },
    run: async (ctx, params) => {
      const keys = customImageKeys(params.count);
      const { count: _count, ...request } = params;
      for (const key of keys) await ctx.submitChild(key, IMAGES_GENERATE_JOB_TYPE, request, { required: true });
      const { children } = await ctx.awaitChildren(keys);
      return {
        images: keys.map((key) => {
          const child = children[key];
          if (child?.state !== "SUCCEEDED") throw new Error(`required child ${key} did not succeed`);
          return GenerateResult.parse(child.result);
        }),
      };
    },
  });
  return { types: [generate, match, purge, custom], queues: [IMAGES_QUEUE, MATCH_QUEUE] };
}
