// `audio.generate` (ADR-0042 §7): the internal platform leaf that buys one clip, on its own queue with a global limit of
// 4 (the worst loss under one root when outcomes turn unknown, ADR-0019 §4). Its root admission hook freezes the game's
// two provider/model pairs (SFX and MUSIC) into the basis of every root whose call closure reaches it (`validate_only`
// included); children inherit them, and the frozen model of the request's kind wins over the `model?` parameter. The
// child's admission refuses what that model cannot serve (the duration beyond its limit, a prompt over its limit; 422,
// nothing is paid). No `loop`, no `references`. Also the daily per-game cleanup of expired evidence and ledger rows
// (`audio.purge_evidence`, INTERNAL, ADR-0017 §3) and its system schedule.
import { DEFAULT_QUEUE, defineJob, defineQueue } from "@erp4/jobs";
import type { ModuleSchedule } from "@erp4/platform";
import { AppError, type Tx } from "@erp4/platform";
import { z } from "zod";
import type { CleanupReport } from "../application/cleanup.ts";
import {
  commitGenerated,
  FROZEN_BASIS_KEY,
  frozenOf as frozenOfBasis,
  type GenerateDeps,
  generateAudio,
  pairOf,
} from "../application/generate.ts";
import { frozenProviders, type SettingsDeps } from "../application/settings.ts";
import { AUDIO_GENERATE_JOB_TYPE, AUDIO_KINDS, type AudioModelNeeds, type FrozenAudio } from "../contract/index.ts";
import { AUDIO_DURATION_MAX_MS, AUDIO_PROMPT_MAX, unsupported } from "../domain/models.ts";

export const AUDIO_QUEUE = defineQueue({ name: "audio.generate", globalConcurrency: 4 });

/**
 * The attempt window: one whole send (provider timeout + object writes) must fit, with room for the queue wait; the
 * deadline check before sending refuses what would not finish in time (JOB_TIMEOUT).
 */
export const GENERATE_TIMEOUT_MS = 10 * 60 * 1000;

export const GenerateParams = z.strictObject({
  kind: z
    .enum(AUDIO_KINDS)
    .meta({ title: "种类", description: "SFX 音效；MUSIC 音乐（各用设置里对应的供应商与模型）" }),
  prompt: z.string().min(1).max(AUDIO_PROMPT_MAX).meta({ title: "提示词" }),
  duration_ms: z
    .int()
    .min(100)
    .max(AUDIO_DURATION_MAX_MS)
    .meta({ title: "时长（毫秒）", description: "超出所选模型能力即拒；固定时长的模型出它的长度，由产件截取" }),
  model: z.string().min(1).optional().meta({ title: "模型（根受理时冻结的模型优先）" }),
});

export const GenerateResult = z.strictObject({ evidence_id: z.string(), model: z.string() });

/** Refuses at admission what the frozen model of the request's kind cannot serve (ADR-0042 §7). */
export function checkModel(frozen: FrozenAudio, needs: AudioModelNeeds): void {
  const { provider, model } = pairOf(frozen, needs.kind);
  const [problem] = unsupported(provider, model, needs);
  if (problem !== undefined) throw new AppError(problem.code, { detail: problem.message });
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
    title: "生成音频",
    description: "向本游戏选定的供应商买一段音频，存为证据（7 天）",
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
      checkModel(await frozenFor(tx, request.parent?.basis ?? null, request.game_id), {
        kind: request.params.kind,
        duration_ms: request.params.duration_ms,
        prompt_length: request.params.prompt.length,
      });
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
  return { types: [generate, purge], queues: [AUDIO_QUEUE] };
}
