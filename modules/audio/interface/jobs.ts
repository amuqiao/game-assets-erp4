// `audio.generate` (ADR-0042 §7): the internal platform leaf that buys one clip, on its own queue with a global limit of
// 4 (the worst loss under one root when outcomes turn unknown, ADR-0019 §4). Its root admission hook freezes the game's
// three provider/model pairs (SFX, MUSIC, VOICE; a pair may be empty) into the basis of every root whose call closure
// reaches it (`validate_only` included); children inherit them. A child's admission refuses what its model cannot serve
// (the type, a duration beyond its limit, parameters it does not take, a prompt over its limit; 422, nothing is paid),
// an empty pair of its own type (AUDIO_PROVIDER_NOT_SET), a `model?` outside the type's frozen provider, and image
// references the root did not grant. `audio.custom` is the public orchestrated job that buys 1–4 clips for listening
// (evidence only, no references). Also the daily per-game cleanup of expired evidence and ledger rows
// (`audio.purge_evidence`, INTERNAL, ADR-0017 §3) and its system schedule.
import { DEFAULT_QUEUE, defineJob, defineQueue } from "@erp4/jobs";
import type { ModuleSchedule } from "@erp4/platform";
import { AppError, type Tx, ungrantedReferences } from "@erp4/platform";
import { z } from "zod";
import { checkModel } from "../application/check.ts";
import type { CleanupReport } from "../application/cleanup.ts";
import {
  commitGenerated,
  FROZEN_BASIS_KEY,
  frozenOf as frozenOfBasis,
  type GenerateDeps,
  generateAudio,
  grantsOf,
} from "../application/generate.ts";
import { frozenProviders, type SettingsDeps } from "../application/settings.ts";
import {
  AUDIO_CUSTOM_JOB_TYPE,
  AUDIO_GENERATE_JOB_TYPE,
  AudioGenerateParams,
  AudioGenerateResult,
  type AudioModelNeeds,
} from "../contract/index.ts";

export const AUDIO_QUEUE = defineQueue({ name: "audio.generate", globalConcurrency: 4 });

/**
 * The attempt window: one whole send (the model's request timeout, at most five minutes, plus object writes) must fit,
 * with room for the queue wait; the deadline check before sending refuses what would not finish in time (JOB_TIMEOUT).
 */
export const GENERATE_TIMEOUT_MS = 15 * 60 * 1000;

export const GenerateParams = AudioGenerateParams;
export const GenerateResult = AudioGenerateResult;

/** One custom request buys at most this many clips (one child Job each). */
export const CUSTOM_COUNT_MAX = 4;

// A custom request has no image references (the root binds none, ADR-0042 §6).
const { image_references: _noReferences, ...CUSTOM_SHAPE } = AudioGenerateParams.shape;

/** `audio.custom`: the generation parameters without image references, and how many clips. */
export const CustomParams = z.strictObject({
  ...CUSTOM_SHAPE,
  count: z.int().min(1).max(CUSTOM_COUNT_MAX).default(1).meta({ title: "条数", description: "每条单独买、单独计费" }),
});

export const CustomResult = z.strictObject({ clips: z.array(AudioGenerateResult).min(1) });

/** Child call keys: `clip_1` … `clip_<count>`. */
export const customClipKeys = (count: number): string[] => Array.from({ length: count }, (_, i) => `clip_${i + 1}`);

/** What a request needs of its model (the prompt by its length, the references by their number). */
export function needsOf(params: AudioGenerateParams): AudioModelNeeds {
  const { prompt, image_references, model: _model, ...rest } = params;
  return {
    ...rest,
    prompt_length: prompt.length,
    image_references: image_references?.length,
  };
}

/** The codes it may fail with (COST_UNKNOWN and JOB_TIMEOUT are the engine's, always allowed). */
const GENERATE_CODES = [
  "AUDIO_PROVIDER_NOT_SET",
  "AUDIO_PROVIDER_NOT_CONFIGURED",
  "AUDIO_PROVIDER_REJECTED",
  "AUDIO_IN_FLIGHT",
  "AUDIO_LOST",
  "AUDIO_SEND_DEFERRED",
  "AUDIO_NO_OUTPUT",
  "AUDIO_PURCHASE_HALTED",
  "AUDIO_MODEL_UNSUPPORTED",
  "AUDIO_PROMPT_TOO_LONG",
  "IMAGE_REFERENCE_NOT_GRANTED",
  "IMAGE_REFERENCE_MISSING",
];

function gameOf(gameId: string | null): string {
  if (gameId === null) throw new Error("An audio Job runs without a game");
  return gameId;
}

export const PURGE_EVIDENCE_JOB_TYPE = "audio.purge_evidence";

/** Daily, one row per game (ADR-0017 §3); ten minutes after the image cleanup. */
export const PURGE_EVIDENCE_SCHEDULE: ModuleSchedule = {
  key: "purge_evidence",
  name: "清理过期音频证据",
  scope: "GAME",
  cron: "10 4 * * *",
  job: { type: PURGE_EVIDENCE_JOB_TYPE, params: {} },
};

export function audioJobTypes(deps: {
  readonly generate: GenerateDeps;
  readonly settings: SettingsDeps;
  /** The game's evidence and ledger cleanup. */
  readonly purge: (gameId: string) => Promise<CleanupReport>;
}) {
  /** The pairs frozen into the inherited basis, or (a root) the ones its root admission is freezing now. */
  const frozenFor = async (tx: Tx, inherited: Readonly<Record<string, unknown>> | null, gameId: string | null) =>
    inherited?.[FROZEN_BASIS_KEY] === undefined
      ? await frozenProviders(tx, deps.settings, gameId)
      : frozenOfBasis(inherited);
  const generate = defineJob({
    type: AUDIO_GENERATE_JOB_TYPE,
    flow: [{ key: "generate", title: "生成音频并保存证据", kind: "JOB", after: [], paid: true }],
    title: "生成音频",
    description: "向本游戏选定的供应商买一段音频，存为证据",
    visibility: "INTERNAL",
    kind: "PLAIN",
    execution: "LEAF",
    params: GenerateParams,
    result: GenerateResult,
    errors: GENERATE_CODES,
    queue: AUDIO_QUEUE.name,
    timeout_ms: GENERATE_TIMEOUT_MS,
    rootAdmit: async (tx, request) => ({
      basis: { [FROZEN_BASIS_KEY]: await frozenProviders(tx, deps.settings, request.game_id) },
    }),
    admit: async (tx, request) => {
      const inherited = request.parent?.basis ?? null;
      const references = request.params.image_references ?? [];
      const outside = ungrantedReferences(references, inherited === null ? [] : grantsOf(inherited));
      if (outside.length > 0)
        throw new AppError("IMAGE_REFERENCE_NOT_GRANTED", {
          errors: outside.map((index) => ({
            pointer: `/params/image_references/${index}/sha256`,
            code: "NOT_ALLOWED" as const,
            message: "不是根 Job 绑定的参考",
          })),
        });
      checkModel(await frozenFor(tx, inherited, request.game_id), needsOf(request.params), request.params.model);
      return {};
    },
    execute: (ctx, params) =>
      generateAudio(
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
  const custom = defineJob({
    type: AUDIO_CUSTOM_JOB_TYPE,
    title: "自定义生成音频",
    description: "按给定的参数向本游戏选定的供应商买 1–4 段音频，存为证据，不入库",
    visibility: "PUBLIC",
    kind: "PLAIN",
    execution: "ORCHESTRATED",
    params: CustomParams,
    result: CustomResult,
    // 子 Job 是必需的：任一条失败，引擎以 JOB_CHILD_FAILED 结束本 Job；已买到的音频仍是证据，可按根 Job 查到。
    errors: GENERATE_CODES,
    queue: DEFAULT_QUEUE.name,
    childTypes: [AUDIO_GENERATE_JOB_TYPE],
    flow: [
      {
        key: "clips",
        title: "按数量生成音频",
        kind: "CHILD",
        child_types: [AUDIO_GENERATE_JOB_TYPE],
        after: [],
        paid: true,
        note: "每份都要成功，已生成的证据可在根任务中查看",
      },
    ],
    admit: async (tx, request) => {
      const { count: _count, ...asked } = request.params;
      checkModel(await frozenFor(tx, null, request.game_id), needsOf(asked), request.params.model);
      return {};
    },
    run: async (ctx, params) => {
      const keys = customClipKeys(params.count);
      const { count: _count, ...request } = params;
      for (const key of keys) await ctx.submitChild(key, AUDIO_GENERATE_JOB_TYPE, request, { required: true });
      const { children } = await ctx.awaitChildren(keys);
      return {
        clips: keys.map((key) => {
          const child = children[key];
          if (child?.state !== "SUCCEEDED") throw new Error(`required child ${key} did not succeed`);
          return GenerateResult.parse(child.result);
        }),
      };
    },
  });
  const purge = defineJob({
    type: PURGE_EVIDENCE_JOB_TYPE,
    title: "清理过期音频证据",
    description: "删除本游戏过期的音频证据与未记账的音频台账行（未结束的 Job 绑定的证据保留）",
    visibility: "INTERNAL",
    kind: "PLAIN",
    execution: "LEAF",
    params: z.strictObject({}),
    result: z.strictObject({ evidence: z.int().min(0), kept: z.int().min(0), calls: z.int().min(0) }),
    errors: [],
    queue: DEFAULT_QUEUE.name,
    execute: async (ctx) => ({ ...(await deps.purge(gameOf(ctx.game_id))) }),
  });
  return { types: [generate, custom, purge], queues: [AUDIO_QUEUE] };
}
