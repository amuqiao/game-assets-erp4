// `images.generate`'s execution (ADR-0019 §3): buy one image at most once per Job. The steps, each its own transaction
// where it writes:
//   1. guard the attempt (engine lock order: the Job path first), lock the root (advisory) and the call row, decide;
//      to send: the remaining deadline must fit one whole send, the process must not be stopping, the breaker must not
//      trip (§4); then SENDING with this attempt and this process's boot id, commit, and track the send in flight.
//   2. call the provider (no cancel signal: aborting a paid request makes its spending unknown).
//   3. on receipt: guard again (lock order only: a canceled attempt still records what it spent), record usage, cost
//      and digest (still SENDING) and charge the cost to the sending attempt under `images:<job_id>:<seq>`.
//   4. write the image and the raw response as objects (transient errors retried a few times).
//   5. RECEIVED and the evidence row, in one transaction.
//   6. the engine's success transaction (`commitGenerated`) marks it RECORDED.
// References (ADR-0042 §6) are read from object storage by digest and checked before step 1: a reference that is gone
// fails the Job (IMAGE_REFERENCE_MISSING) before anything is paid for. Admission let only the root's granted ones in.
// A rerun or a new attempt reading SENDING follows `decide` (domain/ledger.ts): await, IMAGE_IN_FLIGHT, take over,
// IMAGE_LOST or UNKNOWN + COST_UNKNOWN. Taking over never charges again.
import { type AttemptCharge, AttemptClosedError } from "@erp4/jobs";
import { AppError, blobKey, type Database, type Logger, type Tx } from "@erp4/platform";
import { z } from "zod";
import {
  IMAGE_PROVIDER_BASIS_KEY,
  IMAGE_PROVIDER_TIMEOUT_MS,
  IMAGE_REFERENCES_BASIS_KEY,
  type ImageReferenceGrant,
} from "../contract/index.ts";
import { IMAGE_PROVIDERS } from "../contract/schemas.ts";
import { type CallFacts, decide } from "../domain/ledger.ts";
import {
  dimensionsOf,
  type ImageBackground,
  type ImageQuality,
  type ImageSize,
  type ProviderId,
} from "../domain/models.ts";
import { isFree } from "../domain/pricing.ts";
import type {
  CallKey,
  CallRecord,
  CallStore,
  EvidenceStore,
  ImageObjects,
  ImageProvider,
  ImageReference,
  ImagesJobs,
} from "./ports.ts";
import type { ImageSends } from "./sends.ts";

/** One `images.generate` buys one image: its single call is `seq` 0 (ADR-0019 §1). */
export const CALL_SEQ = 0;

/** How long the ledger rows and the evidence are kept (ADR-0019 §5, ADR-0018 §4). */
export const EVIDENCE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** What writing the objects and the evidence may take after a response arrived (part of the deadline check). */
export const OBJECT_WRITE_BUDGET_MS = 30_000;

/** Object writes: tries and the waits between them (transient storage errors; a paid image is the costliest loss). */
const WRITE_TRIES = 3;
const WRITE_BACKOFF_MS = 200;

export const IMAGE_MEDIA_TYPE = "image/png";
const RESPONSE_MEDIA_TYPE = "application/json";

/** The provider and model frozen into the root's basis at admission (ADR-0019 §1), inherited by the child. */
export const FROZEN_BASIS_KEY = IMAGE_PROVIDER_BASIS_KEY;

const FrozenProvider = z.strictObject({ provider: z.enum(IMAGE_PROVIDERS), model: z.string().min(1) });

/** Points a test can pause at (crash windows): after step 1, 3, 4 and 5. Production passes none. */
export type Failpoint = "decided" | "sending" | "receipt-recorded" | "objects-written" | "evidence-created";

export interface GenerateDeps {
  readonly database: Pick<Database, "transaction">;
  readonly calls: CallStore;
  readonly evidence: EvidenceStore;
  readonly objects: ImageObjects;
  readonly jobs: Pick<ImagesJobs, "readJob">;
  /** The adapter of a provider; throws IMAGE_PROVIDER_NOT_CONFIGURED when its account is missing. */
  readonly provider: (id: ProviderId) => ImageProvider;
  readonly sends: ImageSends;
  /** The engine's clock (the remaining deadline is measured against it). */
  readonly now: () => Date;
  readonly newId: () => string;
  readonly sha256: (bytes: Uint8Array) => string;
  /** Width and height of a structurally valid PNG; null when it is not one. */
  readonly pngSize: (bytes: Uint8Array) => { readonly width: number; readonly height: number } | null;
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

export interface GenerateParams {
  readonly prompt: string;
  readonly size: ImageSize;
  readonly quality: ImageQuality;
  readonly background?: ImageBackground | undefined;
  readonly references?: readonly { readonly sha256: string }[] | undefined;
  readonly model?: string | undefined;
}

/** The job result: the evidence and the model the call was made with (the one frozen at admission). */
export interface Generated {
  readonly evidence_id: string;
  readonly model: string;
}

/** The objects of one piece of evidence (ADR-0018 §1): the image at `evidence/<game>/<id>`, the raw response beside. */
export function evidenceKeys(gameId: string, evidenceId: string): { image: string; response: string } {
  const image = `evidence/${gameId}/${evidenceId}`;
  return { image, response: `${image}.response.json` };
}

/** The evidence id an image key was made for (the key is derived from it, so it is not stored twice). */
export function evidenceIdOf(imageKey: string): string {
  const id = imageKey.split("/").at(-1);
  if (id === undefined || id === "") throw new Error(`Not an evidence key: ${imageKey}`);
  return id;
}

const Grants = z.array(z.strictObject({ item_id: z.string(), sha256: z.string() }));

/** The references the root granted (`IMAGE_REFERENCES_BASIS_KEY`), empty when it granted none. */
export function grantsOf(basis: Readonly<Record<string, unknown>>): ImageReferenceGrant[] {
  const value = basis[IMAGE_REFERENCES_BASIS_KEY];
  return value === undefined ? [] : Grants.parse(value);
}

/**
 * The requested references with the item each was granted for; a digest the root did not grant is a bug here
 * (admission refuses it).
 */
function grantedReferences(
  basis: Readonly<Record<string, unknown>>,
  params: GenerateParams,
): { item_id: string; sha256: string }[] {
  const grants = grantsOf(basis);
  return (params.references ?? []).map(({ sha256 }) => {
    const grant = grants.find((g) => g.sha256 === sha256);
    if (grant === undefined) throw new Error(`Reference ${sha256} was not granted by the root`);
    return { item_id: grant.item_id, sha256 };
  });
}

/**
 * Reads the reference bytes by digest and checks them, outside any transaction. Only an attempt that decided to send
 * reads them, before marking the call sent (nothing paid yet); one that takes over, waits or delivers an image
 * already paid for never does. What is gone fails the Job, not retried.
 */
async function readReferences(
  deps: GenerateDeps,
  references: readonly { sha256: string }[],
): Promise<ImageReference[]> {
  const read: ImageReference[] = [];
  for (const { sha256 } of references) {
    const bytes = await deps.objects.readBytes(blobKey(sha256));
    if (bytes === null || deps.sha256(bytes) !== sha256)
      throw new AppError("IMAGE_REFERENCE_MISSING", { detail: `参考原件 ${sha256.slice(0, 12)} 读不到或摘要不符` });
    read.push({ sha256, bytes });
  }
  return read;
}

export function frozenProviderOf(basis: Readonly<Record<string, unknown>>): z.output<typeof FrozenProvider> {
  const parsed = FrozenProvider.safeParse(basis[FROZEN_BASIS_KEY]);
  if (!parsed.success) throw new Error(`images.generate runs without a frozen ${FROZEN_BASIS_KEY} in its basis`);
  return parsed.data;
}

type Decided =
  | { readonly kind: "SEND"; readonly provider: ImageProvider; readonly references: readonly ImageReference[] }
  | { readonly kind: "AWAIT"; readonly done: Promise<unknown> }
  | { readonly kind: "ADOPT"; readonly call: CallRecord }
  | { readonly kind: "DELIVER"; readonly generated: Generated }
  | { readonly kind: "COST_UNKNOWN" }
  /** Would send, but the references are not read yet: read them outside the transaction, then decide again. */
  | { readonly kind: "READ_REFERENCES" };

/**
 * One decision under the root lock (ADR-0019 §3). A send needs the references read first (`references` null: not yet),
 * so it answers READ_REFERENCES without marking anything; the caller reads them and decides again.
 */
function decideOnce(
  deps: GenerateDeps,
  ctx: GenerateContext,
  frozen: z.output<typeof FrozenProvider>,
  rootJobId: string,
  key: CallKey,
  references: readonly ImageReference[] | null,
): Promise<Decided> {
  return deps.database.transaction(async (tx): Promise<Decided> => {
    await ctx.guard(tx);
    await deps.calls.lockRoot(tx, rootJobId);
    const now = deps.now();
    const call = await deps.calls.lockOrOpen(tx, {
      ...key,
      game_id: ctx.game_id,
      root_job_id: rootJobId,
      provider: frozen.provider,
      model: frozen.model,
      now,
      expires_at: new Date(now.getTime() + EVIDENCE_TTL_MS),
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
        if (left !== null && left < IMAGE_PROVIDER_TIMEOUT_MS + OBJECT_WRITE_BUDGET_MS)
          throw new AppError("JOB_TIMEOUT", { detail: `剩余 ${Math.max(left, 0)} ms，不够一次完整发送` });
        if (deps.sends.stopping) throw new AppError("IMAGE_SEND_DEFERRED");
        if (await deps.calls.halted(tx, rootJobId, deps.sends.bootId, key)) throw new AppError("IMAGE_PURCHASE_HALTED");
        if (references === null) return { kind: "READ_REFERENCES" };
        const provider = deps.provider(frozen.provider);
        await deps.calls.markSending(tx, key, ctx.attempt, deps.sends.bootId, now);
        return { kind: "SEND", provider, references };
      }
      case "AWAIT":
        return { kind: "AWAIT", done: (inFlight as { done: Promise<unknown> }).done };
      case "IN_FLIGHT":
        throw new AppError("IMAGE_IN_FLIGHT");
      case "ADOPT":
        return { kind: "ADOPT", call };
      case "CORRUPT":
        throw new AppError("IMAGE_CORRUPT", { detail: "响应里没有图片" });
      case "MARK_UNKNOWN":
        // Committed with this transaction, then the attempt fails: the spending stays unknown for good.
        await deps.calls.setState(tx, key, "UNKNOWN", now);
        return { kind: "COST_UNKNOWN" };
      case "COST_UNKNOWN":
        return { kind: "COST_UNKNOWN" };
      case "DELIVER": {
        const evidence = await deps.evidence.ofCall(tx, key);
        if (evidence === undefined) throw new Error(`Call ${key.job_id}/${key.seq} is ${call.state} without evidence`);
        return { kind: "DELIVER", generated: { evidence_id: evidence.id, model: call.model } };
      }
    }
  });
}

export async function generateImage(
  deps: GenerateDeps,
  ctx: GenerateContext,
  params: GenerateParams,
): Promise<Generated> {
  const frozen = frozenProviderOf(ctx.basis);
  const job = await deps.database.transaction((tx) => deps.jobs.readJob(tx, ctx.job_id));
  if (job === undefined) throw new Error(`Job ${ctx.job_id} does not exist`);
  const rootJobId = job.root_job_id;
  const key: CallKey = { job_id: ctx.job_id, seq: CALL_SEQ };
  const granted = grantedReferences(ctx.basis, params);
  await deps.failpoint?.("decided", ctx.job_id);

  let references: readonly ImageReference[] | null = granted.length === 0 ? [] : null;
  let decided = await decideOnce(deps, ctx, frozen, rootJobId, key, references);
  if (decided.kind === "READ_REFERENCES") {
    references = await readReferences(deps, granted);
    decided = await decideOnce(deps, ctx, frozen, rootJobId, key, references);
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
      return adopt(deps, ctx, decided.call, params, granted);
    case "SEND": {
      const done = sendAndStore(deps, ctx, decided.provider, frozen.model, params, decided.references, granted);
      deps.sends.track(key.job_id, key.seq, ctx.attempt, done);
      return done;
    }
  }
}

/** Steps 2–5 of a send this attempt decided. */
async function sendAndStore(
  deps: GenerateDeps,
  ctx: GenerateContext,
  provider: ImageProvider,
  model: string,
  params: GenerateParams,
  references: readonly ImageReference[],
  granted: readonly ImageReferenceGrant[],
): Promise<Generated> {
  const key: CallKey = { job_id: ctx.job_id, seq: CALL_SEQ };
  await deps.failpoint?.("sending", ctx.job_id);
  const outcome = await provider.generate({
    model,
    prompt: params.prompt,
    size: params.size,
    quality: params.quality,
    background: params.background ?? "auto",
    references,
  });
  const log = { event: "images.send", job_id: ctx.job_id, attempt: ctx.attempt };

  if (outcome.kind === "REJECTED") {
    deps.logger.warn({ ...log, outcome: "REJECTED", status: outcome.status }, "image provider refused the request");
    await deps.database.transaction(async (tx) => {
      const call = await sentByThisSend(deps, tx, key, ctx.attempt);
      if (call.sha256 === null) await deps.calls.setState(tx, key, "REJECTED", deps.now());
    });
    throw new AppError("IMAGE_PROVIDER_REJECTED", { detail: `HTTP ${outcome.status}` });
  }
  if (outcome.kind === "UNKNOWN") {
    deps.logger.warn(
      { ...log, outcome: "UNKNOWN", cause: outcome.cause, status: outcome.status },
      "image send outcome unknown",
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
  const digest = deps.sha256(outcome.image ?? outcome.response);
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
        image_key: outcome.image === null ? null : keys.image,
        response_key: keys.response,
      },
      deps.now(),
    );
    if (!isFree(outcome.cost))
      await ctx.recordCost(tx, {
        job_id: ctx.job_id,
        attempt: call.sent_by_attempt as number,
        key: `images:${key.job_id}:${key.seq}`,
        cost: outcome.cost,
      });
    return attemptClosed;
  });
  deps.logger.info({ ...log, outcome: "RECEIVED", cost: outcome.cost }, "image received");
  await deps.failpoint?.("receipt-recorded", ctx.job_id);

  // Step 4: the objects. A paid image whose objects cannot be written is lost (its cost is recorded).
  await writeWithRetry(deps, keys.response, outcome.response, RESPONSE_MEDIA_TYPE);
  if (outcome.image !== null) await writeWithRetry(deps, keys.image, outcome.image, IMAGE_MEDIA_TYPE);
  await deps.failpoint?.("objects-written", ctx.job_id);

  const problem = outcome.image === null ? "响应里没有图片" : imageProblem(deps, outcome.image, params.size);
  if (problem !== null) {
    if (closed) throw new AttemptClosedError(ctx.job_id, ctx.attempt);
    throw new AppError("IMAGE_CORRUPT", { detail: problem });
  }
  // A closed attempt still gets its evidence: the bought image can be picked again later (ADR-0019 §3, §5).
  const generated = await deliver(deps, ctx, key, evidenceId, outcome.image as Uint8Array, digest, granted);
  if (closed) throw new AttemptClosedError(ctx.job_id, ctx.attempt);
  return generated;
}

/** A sender that is gone hashed the image: take it over when its objects are complete (no new charge). */
async function adopt(
  deps: GenerateDeps,
  ctx: GenerateContext,
  call: CallRecord,
  params: GenerateParams,
  granted: readonly ImageReferenceGrant[],
): Promise<Generated> {
  const imageKey = call.image_key as string;
  const [image, response] = await Promise.all([
    deps.objects.readBytes(imageKey),
    call.response_key === null ? null : deps.objects.readBytes(call.response_key),
  ]);
  if (image === null || response === null) throw new AppError("IMAGE_LOST", { detail: "收到的图未写进对象存储" });
  if (deps.sha256(image) !== call.sha256) throw new AppError("IMAGE_CORRUPT", { detail: "图的摘要与台账不符" });
  const problem = imageProblem(deps, image, params.size);
  if (problem !== null) throw new AppError("IMAGE_CORRUPT", { detail: problem });
  deps.logger.info({ event: "images.adopted", job_id: ctx.job_id, attempt: ctx.attempt }, "image taken over");
  return deliver(deps, ctx, call, evidenceIdOf(imageKey), image, call.sha256 as string, granted);
}

/** Step 5: RECEIVED and the evidence row together. */
async function deliver(
  deps: GenerateDeps,
  ctx: GenerateContext,
  key: CallKey,
  evidenceId: string,
  image: Uint8Array,
  digest: string,
  references: readonly ImageReferenceGrant[],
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
      media_type: IMAGE_MEDIA_TYPE,
      size_bytes: image.length,
      sha256: digest,
      object_key: evidenceKeys(ctx.game_id, evidenceId).image,
      references: references.map((r) => ({ item_id: r.item_id, sha256: r.sha256 })),
      created_at: now,
      expires_at: new Date(now.getTime() + EVIDENCE_TTL_MS),
    });
    return call.model;
  });
  await deps.failpoint?.("evidence-created", ctx.job_id);
  return { evidence_id: evidenceId, model };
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

/** Why the bytes are not the image asked for (not a PNG, another size), or null. */
function imageProblem(deps: GenerateDeps, image: Uint8Array, size: ImageSize): string | null {
  const actual = deps.pngSize(image);
  if (actual === null) return "不是合法的 PNG";
  const expected = dimensionsOf(size);
  if (actual.width !== expected.width || actual.height !== expected.height)
    return `尺寸 ${actual.width}x${actual.height}，要求 ${size}`;
  return null;
}

async function writeWithRetry(deps: GenerateDeps, key: string, body: Uint8Array, mediaType: string): Promise<void> {
  for (let tried = 1; ; tried += 1) {
    try {
      await deps.objects.put(key, body, mediaType);
      return;
    } catch (error) {
      if (tried >= WRITE_TRIES) {
        deps.logger.error({ event: "images.object_write_failed", key, err: error }, "evidence object not written");
        throw new AppError("IMAGE_LOST", { detail: "收到的图写不进对象存储" });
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
    throw new Error(`Call ${jobId}/${CALL_SEQ} has no received image ${result.evidence_id}`);
  if (call.state === "RECEIVED") await deps.calls.setState(tx, key, "RECORDED", deps.now());
  return { evidence_id: evidence.id, model: call.model };
}
