// `texts.generate`'s admission check and execution (ADR-0019 §9–§10). One execution sends one request:
//   1. guard the attempt (it is still the live one); the remaining deadline must fit one whole request
//      (TEXT_PROVIDER_TIMEOUT_MS + a margin), otherwise JOB_TIMEOUT (retryable);
//   2. call the provider with the attempt's signal (cancel or deadline aborts the request in flight: it is not charged,
//      so aborting loses one cheap call at most);
//   3. classify the outcome; on success the Job's result is the text, its parsed JSON and the usage.
// No ledger and no breaker: a crash or a retry runs the whole step again and requests again (§3). The log names the
// Job, model, outcome, status, reason, usage and duration — never the messages, the schema, the model's text or the
// provider's error message (they may echo the request, §7).
import { AppError, type Database, type Logger, type Tx } from "@erp4/platform";
import { z } from "zod";
import { type FrozenTextProvider, TEXT_PROVIDER_TIMEOUT_MS } from "../contract/index.ts";
import { TEXT_PROVIDERS } from "../contract/schemas.ts";
import { type ReasoningEffort, type TextProviderId, textModel } from "../domain/models.ts";
import { knobProblems } from "../domain/params.ts";
import type { TextMessage, TextOutputFormat, TextProviderAdapter, TextUsage } from "./ports.ts";
import type { TextSends } from "./sends.ts";

/** The provider and model frozen into the root's basis at admission, inherited by the child. */
export const FROZEN_BASIS_KEY = "text_provider";

/** Room after the provider timeout for the transactions around the request (the deadline gate, §3). */
export const DEADLINE_MARGIN_MS = 5_000;

const FrozenProvider = z.strictObject({ provider: z.enum(TEXT_PROVIDERS), model: z.string().min(1) });

export function frozenProviderOf(basis: Readonly<Record<string, unknown>>): FrozenTextProvider {
  const parsed = FrozenProvider.safeParse(basis[FROZEN_BASIS_KEY]);
  if (!parsed.success) throw new Error(`texts.generate runs without a frozen ${FROZEN_BASIS_KEY} in its basis`);
  return parsed.data;
}

export interface GenerateParams {
  readonly messages: readonly TextMessage[];
  readonly output: TextOutputFormat;
  readonly max_output_tokens: number;
  readonly reasoning_effort?: ReasoningEffort | undefined;
  readonly temperature?: number | undefined;
  readonly top_p?: number | undefined;
  readonly model?: string | undefined;
}

/**
 * Admission (ADR-0019 §9): the request's knobs against the frozen model's capabilities. TEXT_MODEL_UNKNOWN when the
 * frozen model is not in the dictionary, TEXT_PARAM_UNSUPPORTED (with every problem) when a knob does not fit —
 * refused, never dropped.
 */
export function checkAdmission(frozen: FrozenTextProvider, params: GenerateParams): void {
  const model = textModel(frozen.provider, frozen.model);
  if (model === undefined) throw new AppError("TEXT_MODEL_UNKNOWN", { detail: `${frozen.provider} / ${frozen.model}` });
  const problems = knobProblems(model, params);
  if (problems.length > 0) throw new AppError("TEXT_PARAM_UNSUPPORTED", { detail: problems.join("；") });
}

export interface GenerateDeps {
  readonly database: Pick<Database, "transaction">;
  /** The adapter of a provider; throws TEXT_PROVIDER_NOT_CONFIGURED when its account is missing. */
  readonly provider: (id: TextProviderId) => TextProviderAdapter;
  /** The engine's clock (the remaining deadline is measured against it). */
  readonly now: () => Date;
  readonly logger: Logger;
  /**
   * The worker's in-flight requests (ADR-0015 §8): stopping refuses new requests and waits for these. Only the worker
   * executes Jobs, so only it binds one; processes that never execute `texts.generate` have none.
   */
  readonly sends?: TextSends;
}

/** The part of the platform leaf context the execution uses (ADR-0014 §4). */
export interface GenerateContext {
  readonly job_id: string;
  readonly attempt: number;
  readonly basis: Readonly<Record<string, unknown>>;
  readonly deadline_ms: number | null;
  /** Fires on cancel or deadline: aborts the request in flight. */
  readonly signal: AbortSignal;
  guard(tx: Tx): Promise<void>;
}

export interface Generated {
  readonly text: string;
  /** `JSON.parse(text)` when JSON was asked for, null for free text. */
  readonly output: unknown;
  readonly model: string;
  readonly finish: "COMPLETED";
  readonly usage: TextUsage | null;
}

export async function generateText(
  deps: GenerateDeps,
  ctx: GenerateContext,
  params: GenerateParams,
): Promise<Generated> {
  const frozen = frozenProviderOf(ctx.basis);
  await deps.database.transaction((tx) => ctx.guard(tx));
  const left = ctx.deadline_ms === null ? null : ctx.deadline_ms - deps.now().getTime();
  if (left !== null && left < TEXT_PROVIDER_TIMEOUT_MS + DEADLINE_MARGIN_MS)
    throw new AppError("JOB_TIMEOUT", { detail: `剩余 ${Math.max(left, 0)} ms，不够一次完整请求` });
  const adapter = deps.provider(frozen.provider);
  // A stopping worker starts no new paid request (retryable: the Job can run again once the worker is back).
  if (deps.sends?.stopping === true)
    throw new AppError("TEXT_PROVIDER_UNAVAILABLE", { detail: "worker 停机中，不再发出新请求" });
  const started = performance.now();
  const send = () =>
    adapter.generate(
      {
        model: frozen.model,
        messages: params.messages,
        output: params.output,
        max_output_tokens: params.max_output_tokens,
        reasoning_effort: params.reasoning_effort,
        temperature: params.temperature,
        top_p: params.top_p,
      },
      ctx.signal,
    );
  const outcome = await (deps.sends === undefined ? send() : deps.sends.run(send));
  const log = {
    event: "texts.generated",
    job_id: ctx.job_id,
    attempt: ctx.attempt,
    provider: frozen.provider,
    model: frozen.model,
    outcome: outcome.kind,
    duration_ms: Math.round(performance.now() - started),
  };
  switch (outcome.kind) {
    case "REJECTED":
      deps.logger.warn({ ...log, status: outcome.status }, "text provider refused the request");
      throw new AppError("TEXT_PROVIDER_REJECTED", { detail: `HTTP ${outcome.status}` });
    case "UNAVAILABLE":
      deps.logger.warn({ ...log, cause: outcome.cause, status: outcome.status }, "text provider unavailable");
      throw new AppError("TEXT_PROVIDER_UNAVAILABLE", {
        detail: outcome.status === null ? outcome.cause : `${outcome.cause} ${outcome.status}`,
      });
    case "INVALID":
      deps.logger.warn({ ...log, reason: outcome.reason, usage: outcome.usage }, "text output unusable");
      throw new AppError("TEXT_OUTPUT_INVALID", { detail: outcome.reason });
    case "COMPLETED": {
      let output: unknown = null;
      if (params.output.kind === "JSON") {
        try {
          output = JSON.parse(outcome.text);
        } catch {
          deps.logger.warn({ ...log, reason: "NOT_JSON", usage: outcome.usage }, "text output unusable");
          throw new AppError("TEXT_OUTPUT_INVALID", { detail: "NOT_JSON" });
        }
      }
      deps.logger.info({ ...log, usage: outcome.usage }, "text generated");
      return { text: outcome.text, output, model: frozen.model, finish: "COMPLETED", usage: outcome.usage };
    }
  }
}
