// `audio.generate`'s execution (ADR-0042 §7, ADR-0019 §3): buy one clip at most once per Job. The steps, each its own
// transaction where it writes:
//   1. guard the attempt (engine lock order: the Job path first), lock the root (advisory) and the call row, decide;
//      to send: the remaining deadline must fit one whole send of this model, the process must not be stopping, the
//      breaker must not trip (§4); the image references are read and checked outside the transaction (a missing one
//      fails the Job before anything is paid, IMAGE_REFERENCE_MISSING) and the decision is taken again; then SENDING
//      with this attempt and this process's boot id, commit, and track the send in flight.
//   2. call the provider (no cancel signal: aborting a paid request makes its spending unknown).
//   3. on receipt: guard again (lock order only: a canceled attempt still records what it spent), record usage, cost
//      and digest (still SENDING) and charge the cost to the sending attempt under `audio:<job_id>:<seq>`.
//   4. write the audio and the raw response as objects (transient errors retried a few times).
//   5. RECEIVED and the evidence row, in one transaction.
//   6. the engine's success transaction (`commitGenerated`) marks it RECORDED.
// A response without an audio part is AUDIO_NO_OUTPUT with its cost recorded (the spending is certain, so it counts
// for the breaker like any bought clip). A rerun or a new attempt reading SENDING follows `decide` (domain/ledger.ts):
// await, AUDIO_IN_FLIGHT, take over, AUDIO_LOST or UNKNOWN + COST_UNKNOWN. Taking over never charges again.
import { type AttemptCharge, AttemptClosedError } from "@erp4/jobs";
import {
  AppError,
  blobKey,
  type Database,
  IMAGE_REFERENCES_BASIS_KEY,
  type ImageReferenceGrant,
  type Logger,
  type Tx,
} from "@erp4/platform";
import { z } from "zod";
import {
  AUDIO_PROVIDER_BASIS_KEY,
  type AudioGenerateParams,
  type AudioProvider,
  type AudioType,
} from "../contract/index.ts";
import { AUDIO_PROVIDERS } from "../contract/schemas.ts";
import { type CallFacts, decide } from "../domain/ledger.ts";
import { modelEntry } from "../domain/models.ts";
import { isFree } from "../domain/pricing.ts";
import type {
  AudioJobs,
  AudioObjects,
  AudioProviderAdapter,
  AudioReference,
  CallKey,
  CallRecord,
  CallStore,
  EvidenceStore,
} from "./ports.ts";
import type { AudioSends } from "./sends.ts";

/** One `audio.generate` buys one clip: its single call is `seq` 0. */
export const CALL_SEQ = 0;

/** What writing the objects and the evidence may take after a response arrived (part of the deadline check). */
export const OBJECT_WRITE_BUDGET_MS = 30_000;

/** Object writes: tries and the waits between them (transient storage errors; a paid clip is the costliest loss). */
const WRITE_TRIES = 3;
const WRITE_BACKOFF_MS = 200;

const RESPONSE_MEDIA_TYPE = "application/json";

/** The pairs frozen into the root's basis at admission, inherited by the child. */
export const FROZEN_BASIS_KEY = AUDIO_PROVIDER_BASIS_KEY;

const Pair = z.strictObject({ provider: z.enum(AUDIO_PROVIDERS), model: z.string().min(1) });
const Frozen = z.strictObject({ sfx: Pair.nullable(), music: Pair.nullable(), voice: Pair.nullable() });

/** Points a test can pause at (crash windows): after step 1, 3, 4 and 5. Production passes none. */
export type Failpoint = "decided" | "sending" | "receipt-recorded" | "objects-written" | "evidence-created";

export interface GenerateDeps {
  readonly database: Pick<Database, "transaction">;
  readonly calls: CallStore;
  readonly evidence: EvidenceStore;
  readonly objects: AudioObjects;
  readonly jobs: Pick<AudioJobs, "readJob">;
  /** The adapter of a provider; throws AUDIO_PROVIDER_NOT_CONFIGURED when its account is missing. */
  readonly provider: (id: AudioProvider) => AudioProviderAdapter;
  readonly sends: AudioSends;
  /** The engine's clock (the remaining deadline is measured against it). */
  readonly now: () => Date;
  readonly newId: () => string;
  readonly sha256: (bytes: Uint8Array) => string;
  /** Waits between object write tries; tests resolve at once. */
  readonly delay: (ms: number) => Promise<void>;
  readonly logger: Logger;
  readonly failpoint?: (point: Failpoint, jobId: string) => Promise<void>;
}

/** The part of the platform leaf context the execution uses (ADR-0014 §4). */
export interface GenerateContext {
  readonly job_id: string;
  readonly attempt: number;
  readonly game_id: string;
  readonly basis: Readonly<Record<string, unknown>>;
  readonly deadline_ms: number | null;
  guard(tx: Tx): Promise<void>;
  recordCost(tx: Tx, charge: AttemptCharge): Promise<boolean>;
}

/** The parameters of one clip; the image references are the digests the root granted. */
export type GenerateParams = AudioGenerateParams;

/** The job result: the evidence, the model the call was made with, and the text the model wrote (lyrics, structure). */
export interface Generated {
  readonly evidence_id: string;
  readonly model: string;
  readonly text?: string;
}

/** The objects of one piece of evidence (ADR-0018 §1): the audio at `evidence/<game>/<id>`, the raw response beside. */
export function evidenceKeys(gameId: string, evidenceId: string): { audio: string; response: string } {
  const audio = `evidence/${gameId}/${evidenceId}`;
  return { audio, response: `${audio}.response.json` };
}

/** The evidence id an audio key was made for (the key is derived from it, so it is not stored twice). */
export function evidenceIdOf(audioKey: string): string {
  const id = audioKey.split("/").at(-1);
  if (id === undefined || id === "") throw new Error(`Not an evidence key: ${audioKey}`);
  return id;
}

export function frozenOf(basis: Readonly<Record<string, unknown>>): z.output<typeof Frozen> {
  const parsed = Frozen.safeParse(basis[FROZEN_BASIS_KEY]);
  if (!parsed.success) throw new Error(`audio.generate runs without a frozen ${FROZEN_BASIS_KEY} in its basis`);
  return parsed.data;
}

const PAIR_OF_TYPE = { SFX: "sfx", MUSIC: "music", VOICE: "voice" } as const;

/** The pair a request of `type` runs on; an empty pair refuses the request (AUDIO_PROVIDER_NOT_SET). */
export function pairOf(frozen: z.output<typeof Frozen>, type: AudioType): z.output<typeof Pair> {
  const pair = frozen[PAIR_OF_TYPE[type]];
  if (pair === null)
    throw new AppError("AUDIO_PROVIDER_NOT_SET", { detail: `本游戏没有设置类型 ${type} 的音频供应商` });
  return pair;
}

const Grants = z.array(z.strictObject({ item_id: z.string(), sha256: z.string() }));

/** The references the root granted (`IMAGE_REFERENCES_BASIS_KEY`), empty when it granted none. */
export function grantsOf(basis: Readonly<Record<string, unknown>>): ImageReferenceGrant[] {
  const value = basis[IMAGE_REFERENCES_BASIS_KEY];
  return value === undefined ? [] : Grants.parse(value);
}

/**
 * Reads the reference bytes by digest and checks them, outside any transaction. Only an attempt that decided to send
 * reads them, before marking the call sent (nothing paid yet); one that takes over, waits or delivers a clip already
 * paid for never does. What is gone fails the Job, not retried.
 */
async function readReferences(
  deps: GenerateDeps,
  references: readonly { sha256: string }[],
): Promise<AudioReference[]> {
  const read: AudioReference[] = [];
  for (const { sha256 } of references) {
    const bytes = await deps.objects.readBytes(blobKey(sha256));
    if (bytes === null || deps.sha256(bytes) !== sha256)
      throw new AppError("IMAGE_REFERENCE_MISSING", { detail: `参考原件 ${sha256.slice(0, 12)} 读不到或摘要不符` });
    read.push({ sha256, bytes });
  }
  return read;
}

type Decided =
  | { readonly kind: "SEND"; readonly provider: AudioProviderAdapter; readonly references: readonly AudioReference[] }
  /** Would send, but the references are not read yet: read them outside the transaction, then decide again. */
  | { readonly kind: "READ_REFERENCES" }
  | { readonly kind: "AWAIT"; readonly done: Promise<unknown> }
  | { readonly kind: "ADOPT"; readonly call: CallRecord }
  | { readonly kind: "DELIVER"; readonly generated: Generated }
  | { readonly kind: "COST_UNKNOWN" };

/** One decision under the root lock (ADR-0019 §3). */
function decideOnce(
  deps: GenerateDeps,
  ctx: GenerateContext,
  pair: z.output<typeof Pair>,
  rootJobId: string,
  key: CallKey,
  references: readonly AudioReference[] | null,
): Promise<Decided> {
  return deps.database.transaction(async (tx): Promise<Decided> => {
    await ctx.guard(tx);
    await deps.calls.lockRoot(tx, rootJobId);
    const now = deps.now();
    const call = await deps.calls.lockOrOpen(tx, {
      ...key,
      game_id: ctx.game_id,
      root_job_id: rootJobId,
      provider: pair.provider,
      model: pair.model,
      now,
    });
    const inFlight = deps.sends.get(key.job_id, key.seq);
    const verdict = decide(call satisfies CallFacts, {
      bootId: deps.sends.bootId,
      attempt: ctx.attempt,
      inFlightAttempt: inFlight?.attempt ?? null,
    });
    switch (verdict.kind) {
      case "SEND": {
        const left = ctx.deadline_ms === null ? null : ctx.deadline_ms - now.getTime();
        if (left !== null && left < modelEntry(pair.provider, pair.model).timeout_ms + OBJECT_WRITE_BUDGET_MS)
          throw new AppError("JOB_TIMEOUT", { detail: `剩余 ${Math.max(left, 0)} ms，不够一次完整发送` });
        if (deps.sends.stopping) throw new AppError("AUDIO_SEND_DEFERRED");
        if (await deps.calls.halted(tx, rootJobId, deps.sends.bootId, key)) throw new AppError("AUDIO_PURCHASE_HALTED");
        if (references === null) return { kind: "READ_REFERENCES" };
        const provider = deps.provider(pair.provider);
        await deps.calls.markSending(tx, key, ctx.attempt, deps.sends.bootId, now);
        return { kind: "SEND", provider, references };
      }
      case "AWAIT":
        return { kind: "AWAIT", done: (inFlight as { done: Promise<unknown> }).done };
      case "IN_FLIGHT":
        throw new AppError("AUDIO_IN_FLIGHT");
      case "ADOPT":
        return { kind: "ADOPT", call };
      case "NO_OUTPUT":
        throw new AppError("AUDIO_NO_OUTPUT", { detail: "响应里没有音频" });
      case "MARK_UNKNOWN":
        // Committed with this transaction, then the attempt fails: the spending stays unknown for good.
        await deps.calls.setState(tx, key, "UNKNOWN", now);
        return { kind: "COST_UNKNOWN" };
      case "COST_UNKNOWN":
        return { kind: "COST_UNKNOWN" };
      case "DELIVER": {
        const evidence = await deps.evidence.ofCall(tx, key);
        if (evidence === undefined) throw new Error(`Call ${key.job_id}/${key.seq} is ${call.state} without evidence`);
        return { kind: "DELIVER", generated: await generatedOf(deps, evidence.id, call.model, call.response_key) };
      }
    }
  });
}

export async function generateAudio(
  deps: GenerateDeps,
  ctx: GenerateContext,
  params: GenerateParams,
): Promise<Generated> {
  const frozenPair = pairOf(frozenOf(ctx.basis), params.type);
  // `model?` overrides the type's default model within the frozen provider (admission checked it belongs to it).
  const pair = { provider: frozenPair.provider, model: params.model ?? frozenPair.model };
  const job = await deps.database.transaction((tx) => deps.jobs.readJob(tx, ctx.job_id));
  if (job === undefined) throw new Error(`Job ${ctx.job_id} does not exist`);
  const key: CallKey = { job_id: ctx.job_id, seq: CALL_SEQ };
  await deps.failpoint?.("decided", ctx.job_id);

  const granted = grantsOf(ctx.basis);
  const asked = (params.image_references ?? []).map(({ sha256 }) => {
    if (!granted.some((g) => g.sha256 === sha256)) throw new Error(`Reference ${sha256} was not granted by the root`);
    return { sha256 };
  });
  let references: readonly AudioReference[] | null = asked.length === 0 ? [] : null;
  let decided = await decideOnce(deps, ctx, pair, job.root_job_id, key, references);
  if (decided.kind === "READ_REFERENCES") {
    references = await readReferences(deps, asked);
    decided = await decideOnce(deps, ctx, pair, job.root_job_id, key, references);
    if (decided.kind === "READ_REFERENCES") throw new Error("decided to read references twice");
  }
  switch (decided.kind) {
    case "COST_UNKNOWN":
      throw new AppError("COST_UNKNOWN", { detail: "上一次发送的结果不明" });
    case "DELIVER":
      return decided.generated;
    case "AWAIT":
      return (await decided.done) as Generated;
    case "ADOPT":
      return adopt(deps, ctx, decided.call);
    case "SEND": {
      const done = sendAndStore(deps, ctx, decided.provider, pair.model, params, decided.references);
      deps.sends.track(key.job_id, key.seq, ctx.attempt, done);
      return done;
    }
  }
}

/** Steps 2–5 of a send this attempt decided. */
async function sendAndStore(
  deps: GenerateDeps,
  ctx: GenerateContext,
  provider: AudioProviderAdapter,
  model: string,
  params: GenerateParams,
  references: readonly AudioReference[],
): Promise<Generated> {
  const key: CallKey = { job_id: ctx.job_id, seq: CALL_SEQ };
  await deps.failpoint?.("sending", ctx.job_id);
  const { image_references: _references, model: _model, ...asked } = params;
  const outcome = await provider.generate({ model, params: asked, references });
  const log = { event: "audio.send", job_id: ctx.job_id, attempt: ctx.attempt };

  if (outcome.kind === "REJECTED") {
    deps.logger.warn({ ...log, outcome: "REJECTED", status: outcome.status }, "audio provider refused the request");
    await deps.database.transaction(async (tx) => {
      const call = await sentByThisSend(deps, tx, key, ctx.attempt);
      if (call.sha256 === null) await deps.calls.setState(tx, key, "REJECTED", deps.now());
    });
    throw new AppError("AUDIO_PROVIDER_REJECTED", { detail: `HTTP ${outcome.status}` });
  }
  if (outcome.kind === "UNKNOWN") {
    deps.logger.warn(
      { ...log, outcome: "UNKNOWN", cause: outcome.cause, status: outcome.status },
      "audio send outcome unknown",
    );
    await deps.database.transaction(async (tx) => {
      const call = await sentByThisSend(deps, tx, key, ctx.attempt);
      if (call.sha256 === null) await deps.calls.setState(tx, key, "UNKNOWN", deps.now());
    });
    throw new AppError("COST_UNKNOWN", { detail: `供应商结果不明（${outcome.cause}）` });
  }

  // Step 3: what was spent, charged to the sending attempt, even when the attempt was closed meanwhile.
  const evidenceId = deps.newId();
  const keys = evidenceKeys(ctx.game_id, evidenceId);
  const digest = deps.sha256(outcome.audio?.bytes ?? outcome.response);
  const closed = await deps.database.transaction(async (tx) => {
    let attemptClosed = false;
    try {
      await ctx.guard(tx);
    } catch (error) {
      if (!(error instanceof AttemptClosedError)) throw error;
      attemptClosed = true;
    }
    const call = await sentByThisSend(deps, tx, key, ctx.attempt);
    await deps.calls.recordReceipt(
      tx,
      key,
      {
        usage: outcome.usage,
        cost: outcome.cost,
        sha256: digest,
        audio_key: outcome.audio === null ? null : keys.audio,
        audio_media_type: outcome.audio?.media_type ?? null,
        response_key: keys.response,
      },
      deps.now(),
    );
    if (!isFree(outcome.cost))
      await ctx.recordCost(tx, {
        job_id: ctx.job_id,
        attempt: call.sent_by_attempt as number,
        key: `audio:${key.job_id}:${key.seq}`,
        cost: outcome.cost,
      });
    return attemptClosed;
  });
  deps.logger.info({ ...log, outcome: "RECEIVED", cost: outcome.cost }, "audio received");
  await deps.failpoint?.("receipt-recorded", ctx.job_id);

  // Step 4: the objects. A paid clip whose objects cannot be written is lost (its cost is recorded).
  await writeWithRetry(deps, keys.response, outcome.response, RESPONSE_MEDIA_TYPE);
  if (outcome.audio !== null) await writeWithRetry(deps, keys.audio, outcome.audio.bytes, outcome.audio.media_type);
  await deps.failpoint?.("objects-written", ctx.job_id);

  if (outcome.audio === null) {
    if (closed) throw new AttemptClosedError(ctx.job_id, ctx.attempt);
    throw new AppError("AUDIO_NO_OUTPUT", { detail: "响应里没有音频" });
  }
  // A closed attempt still gets its evidence: the bought clip can be picked again later (ADR-0018 §4).
  const generated = await deliver(deps, ctx, key, evidenceId, outcome.audio, digest, outcome.text);
  if (closed) throw new AttemptClosedError(ctx.job_id, ctx.attempt);
  return generated;
}

/** A sender that is gone hashed the audio: take it over when its objects are complete (no new charge). */
async function adopt(deps: GenerateDeps, ctx: GenerateContext, call: CallRecord): Promise<Generated> {
  const audioKey = call.audio_key as string;
  const mediaType = call.audio_media_type as string;
  const [bytes, response] = await Promise.all([
    deps.objects.readBytes(audioKey),
    call.response_key === null ? null : deps.objects.readBytes(call.response_key),
  ]);
  if (bytes === null || response === null) throw new AppError("AUDIO_LOST", { detail: "收到的音频未写进对象存储" });
  if (deps.sha256(bytes) !== call.sha256) throw new AppError("AUDIO_LOST", { detail: "音频的摘要与台账不符" });
  deps.logger.info({ event: "audio.adopted", job_id: ctx.job_id, attempt: ctx.attempt }, "audio taken over");
  const text = (await documentOf(deps, call.response_key)).text;
  return deliver(
    deps,
    ctx,
    call,
    evidenceIdOf(audioKey),
    { bytes, media_type: mediaType },
    call.sha256 as string,
    text,
  );
}

/** Step 5: RECEIVED and the evidence row together. */
async function deliver(
  deps: GenerateDeps,
  ctx: GenerateContext,
  key: CallKey,
  evidenceId: string,
  audio: { readonly bytes: Uint8Array; readonly media_type: string },
  digest: string,
  text: string | null,
): Promise<Generated> {
  const model = await deps.database.transaction(async (tx) => {
    const call = await deps.calls.lock(tx, key);
    if (call?.state !== "SENDING") throw new Error(`Call ${key.job_id}/${key.seq} left SENDING before its evidence`);
    const now = deps.now();
    await deps.calls.setState(tx, key, "RECEIVED", now);
    await deps.evidence.insert(tx, {
      id: evidenceId,
      game_id: ctx.game_id,
      job_id: key.job_id,
      seq: key.seq,
      root_job_id: call.root_job_id,
      media_type: audio.media_type,
      size_bytes: audio.bytes.length,
      sha256: digest,
      object_key: evidenceKeys(ctx.game_id, evidenceId).audio,
      created_at: now,
    });
    return call.model;
  });
  await deps.failpoint?.("evidence-created", ctx.job_id);
  return resultOf(evidenceId, model, text);
}

const resultOf = (evidenceId: string, model: string, text: string | null): Generated => ({
  evidence_id: evidenceId,
  model,
  ...(text === null ? {} : { text }),
});

/** The evidence document of a call: the request sent, the text the model wrote and the raw response. */
async function documentOf(
  deps: Pick<GenerateDeps, "objects">,
  responseKey: string | null,
): Promise<{ text: string | null }> {
  const bytes = responseKey === null ? null : await deps.objects.readBytes(responseKey);
  if (bytes === null) throw new AppError("AUDIO_LOST", { detail: "证据文档未写进对象存储" });
  const parsed = z
    .looseObject({ text: z.string().nullable().optional() })
    .parse(JSON.parse(new TextDecoder().decode(bytes)));
  return { text: parsed.text ?? null };
}

async function generatedOf(
  deps: Pick<GenerateDeps, "objects">,
  evidenceId: string,
  model: string,
  responseKey: string | null,
): Promise<Generated> {
  return resultOf(evidenceId, model, (await documentOf(deps, responseKey)).text);
}

/** The call row this send set to SENDING: anything else is a broken invariant (only this send may move it). */
async function sentByThisSend(deps: GenerateDeps, tx: Tx, key: CallKey, attempt: number): Promise<CallRecord> {
  const call = await deps.calls.lock(tx, key);
  if (
    call === undefined ||
    call.state !== "SENDING" ||
    call.sender_boot_id !== deps.sends.bootId ||
    call.sent_by_attempt !== attempt
  )
    throw new Error(`Call ${key.job_id}/${key.seq} is not this send's any more`);
  return call;
}

async function writeWithRetry(deps: GenerateDeps, key: string, body: Uint8Array, mediaType: string): Promise<void> {
  for (let tried = 1; ; tried += 1) {
    try {
      await deps.objects.put(key, body, mediaType);
      return;
    } catch (error) {
      if (tried >= WRITE_TRIES) {
        deps.logger.error({ event: "audio.object_write_failed", key, err: error }, "evidence object not written");
        throw new AppError("AUDIO_LOST", { detail: "收到的音频写不进对象存储" });
      }
      await deps.delay(WRITE_BACKOFF_MS * 2 ** (tried - 1));
    }
  }
}

/** The engine's success transaction (step 6): RECEIVED → RECORDED, the evidence id as the result. */
export async function commitGenerated(
  deps: Pick<GenerateDeps, "calls" | "evidence" | "now">,
  tx: Tx,
  jobId: string,
  result: Generated,
): Promise<Generated> {
  const key: CallKey = { job_id: jobId, seq: CALL_SEQ };
  const call = await deps.calls.lock(tx, key);
  const evidence = await deps.evidence.ofCall(tx, key);
  if (call === undefined || evidence?.id !== result.evidence_id || !["RECEIVED", "RECORDED"].includes(call.state))
    throw new Error(`Call ${jobId}/${CALL_SEQ} has no received audio ${result.evidence_id}`);
  if (call.state === "RECEIVED") await deps.calls.setState(tx, key, "RECORDED", deps.now());
  return resultOf(evidence.id, call.model, result.text ?? null);
}
