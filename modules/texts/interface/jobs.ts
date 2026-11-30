// `texts.generate` (ADR-0019 §9): the internal platform leaf that makes one text-model request, on its own queue
// (global 4, 50 per minute, ADR-0015 §3). Its root admission hook freezes the game's provider and model into the basis of
// every root whose call closure reaches it (`validate_only` included); children inherit it and the frozen model wins
// over the `model?` parameter. Its own admission hook checks the request's knobs against that model
// (TEXT_PARAM_UNSUPPORTED). Not paid (first version not charged); no automatic retry: a retry requests again.
import { defineJob, defineQueue } from "@erp4/jobs";
import { z } from "zod";
import {
  checkAdmission,
  FROZEN_BASIS_KEY,
  frozenProviderOf,
  type GenerateDeps,
  generateText,
} from "../application/generate.ts";
import { frozenProvider, type SettingsDeps } from "../application/settings.ts";
import { TEXTS_GENERATE_JOB_TYPE } from "../contract/index.ts";
import { REASONING_EFFORTS } from "../domain/models.ts";

export const TEXTS_QUEUE = defineQueue({
  name: "texts.generate",
  globalConcurrency: 4,
  rateLimit: { limitPerPeriod: 50, periodSec: 60 },
});

/** The attempt window: one request (TEXT_PROVIDER_TIMEOUT_MS) with room for the queue wait. */
export const GENERATE_TIMEOUT_MS = 5 * 60 * 1000;

/** Limits of a request (ADR-0019 §9). */
export const TEXT_LIMITS = {
  messages: { min: 1, max: 8 },
  messageChars: 32_000,
  schemaBytes: 16 * 1024,
  outputTokens: { min: 256, max: 16_000, default: 4_000 },
} as const;

const Message = z.strictObject({
  role: z.enum(["system", "user"]).meta({ title: "角色" }),
  content: z.string().min(1).meta({ title: "内容" }),
});

const Output = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("TEXT") }),
  z.strictObject({
    kind: z.literal("JSON"),
    name: z.string().regex(/^[a-z0-9_]{1,64}$/),
    schema: z
      .record(z.string(), z.unknown())
      .refine((schema) => new TextEncoder().encode(JSON.stringify(schema)).length <= TEXT_LIMITS.schemaBytes, {
        message: `schema 超过 ${TEXT_LIMITS.schemaBytes} 字节`,
      }),
  }),
]);

export const GenerateParams = z.strictObject({
  messages: z
    .array(Message)
    .min(TEXT_LIMITS.messages.min)
    .max(TEXT_LIMITS.messages.max)
    .refine((messages) => messages.reduce((n, m) => n + m.content.length, 0) <= TEXT_LIMITS.messageChars, {
      message: `消息合计超过 ${TEXT_LIMITS.messageChars} 字符`,
    })
    .meta({ title: "消息" }),
  output: Output.meta({ title: "输出格式" }),
  max_output_tokens: z
    .int()
    .min(TEXT_LIMITS.outputTokens.min)
    .max(TEXT_LIMITS.outputTokens.max)
    .default(TEXT_LIMITS.outputTokens.default)
    .meta({ title: "输出 token 上限（含推理）" }),
  reasoning_effort: z.enum(REASONING_EFFORTS).optional().meta({ title: "推理强度" }),
  temperature: z.number().min(0).max(2).optional().meta({ title: "temperature" }),
  top_p: z.number().min(0).max(1).optional().meta({ title: "top_p" }),
  model: z.string().min(1).optional().meta({ title: "模型（根受理时冻结的模型优先）" }),
});

const Usage = z.strictObject({
  input_tokens: z.int().min(0),
  cached_input_tokens: z.int().min(0),
  output_tokens: z.int().min(0),
  reasoning_tokens: z.int().min(0),
});

export const GenerateResult = z.strictObject({
  text: z.string(),
  output: z.unknown(),
  model: z.string(),
  finish: z.literal("COMPLETED"),
  usage: Usage.nullable(),
});

/** The codes it may fail with (JOB_TIMEOUT is the engine's, always allowed). */
const GENERATE_CODES = [
  "TEXT_PROVIDER_NOT_SET",
  "TEXT_MODEL_UNKNOWN",
  "TEXT_PROVIDER_NOT_CONFIGURED",
  "TEXT_PARAM_UNSUPPORTED",
  "TEXT_PROVIDER_REJECTED",
  "TEXT_PROVIDER_UNAVAILABLE",
  "TEXT_OUTPUT_INVALID",
];

export function textsJobTypes(deps: { readonly generate: GenerateDeps; readonly settings: SettingsDeps }) {
  const generate = defineJob({
    type: TEXTS_GENERATE_JOB_TYPE,
    title: "文本生成",
    description: "向本游戏选定的文本模型发一次请求（可要求按 JSON Schema 输出），结果含原文、解析后的 JSON 与用量",
    visibility: "INTERNAL",
    kind: "PLAIN",
    execution: "LEAF",
    params: GenerateParams,
    result: GenerateResult,
    errors: GENERATE_CODES,
    queue: TEXTS_QUEUE.name,
    timeout_ms: GENERATE_TIMEOUT_MS,
    rootAdmit: async (tx, request) => ({
      basis: { [FROZEN_BASIS_KEY]: await frozenProvider(tx, deps.settings, request.game_id) },
    }),
    admit: async (tx, request) => {
      // A child sees its root's frozen provider; a root (tests, development) reads the same setting its rootAdmit froze.
      const frozen =
        request.parent === null
          ? await frozenProvider(tx, deps.settings, request.game_id)
          : frozenProviderOf(request.parent.basis);
      checkAdmission(frozen, request.params);
      return {};
    },
    execute: (ctx, params) =>
      generateText(
        deps.generate,
        {
          job_id: ctx.job_id,
          attempt: ctx.attempt,
          basis: ctx.basis,
          deadline_ms: ctx.deadline_ms,
          signal: ctx.signal,
          guard: (tx) => ctx.guard(tx),
        },
        params,
      ),
  });
  return { types: [generate], queues: [TEXTS_QUEUE] };
}
