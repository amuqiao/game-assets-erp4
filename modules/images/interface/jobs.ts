// `images.generate` (ADR-0019 §1): the internal platform leaf that buys one image, on its own queue with a global
// limit of 4 (the worst loss under one root when outcomes turn unknown, §4). Its root admission hook freezes the
// game's provider and model into the basis of every root whose call closure reaches it (`validate_only` included);
// children inherit it, and the frozen model wins over the `model?` parameter.
import { defineJob, defineQueue } from "@erp4/jobs";
import { z } from "zod";
import { commitGenerated, FROZEN_BASIS_KEY, type GenerateDeps, generateImage } from "../application/generate.ts";
import { frozenProvider, type SettingsDeps } from "../application/settings.ts";
import { IMAGES_GENERATE_JOB_TYPE } from "../contract/index.ts";
import { IMAGE_QUALITIES, IMAGE_SIZES } from "../domain/models.ts";

export const IMAGES_QUEUE = defineQueue({ name: "images.generate", globalConcurrency: 4 });

/**
 * The attempt window: one whole send (provider timeout + object writes) must fit, with room for the queue wait; the
 * deadline check before sending refuses what would not finish in time (JOB_TIMEOUT).
 */
export const GENERATE_TIMEOUT_MS = 10 * 60 * 1000;

export const GenerateParams = z.strictObject({
  prompt: z.string().min(1).max(4000).meta({ title: "提示词" }),
  size: z.enum(IMAGE_SIZES).meta({ title: "尺寸" }),
  quality: z.enum(IMAGE_QUALITIES).meta({ title: "质量" }),
  model: z.string().min(1).optional().meta({ title: "模型（根受理时冻结的模型优先）" }),
});

export const GenerateResult = z.strictObject({ evidence_id: z.string() });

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
];

function gameOf(gameId: string | null): string {
  if (gameId === null) throw new Error("images.generate runs without a game");
  return gameId;
}

export function imagesJobTypes(deps: { readonly generate: GenerateDeps; readonly settings: SettingsDeps }) {
  const generate = defineJob({
    type: IMAGES_GENERATE_JOB_TYPE,
    title: "生图",
    description: "向本游戏选定的供应商买一张图，存为证据（7 天）",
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
  return { types: [generate], queues: [IMAGES_QUEUE] };
}
