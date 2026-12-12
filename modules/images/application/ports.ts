// Ports of the images module: the store infrastructure implements (SQL lives there only), the provider adapters, and
// the rows they exchange. Lock order (ADR-0019 §3, ADR-0015): the engine's Job path (`ctx.guard`) first, then the root's
// advisory lock, then the call row, then evidence.
import type { Tx } from "@erp4/platform";
import type { CallFacts, CallState } from "../domain/ledger.ts";
import type { ImageBackground, ImageQuality, ImageSize, ProviderId } from "../domain/models.ts";
import type { CallCost } from "../domain/pricing.ts";

export interface CallKey {
  readonly job_id: string;
  readonly seq: number;
}

export interface CallRecord extends CallFacts, CallKey {
  readonly game_id: string;
  readonly root_job_id: string;
  readonly state: CallState;
  readonly provider: ProviderId;
  readonly model: string;
  readonly sent_by_attempt: number | null;
  readonly cost: CallCost | null;
  readonly response_key: string | null;
  readonly expires_at: Date;
}

export interface NewCall extends CallKey {
  readonly game_id: string;
  readonly root_job_id: string;
  readonly provider: ProviderId;
  readonly model: string;
  readonly now: Date;
  readonly expires_at: Date;
}

/** What step 3 records on receipt (the row stays SENDING). */
export interface Receipt {
  readonly usage: unknown;
  readonly cost: CallCost;
  readonly sha256: string;
  readonly image_key: string | null;
  readonly response_key: string;
}

export interface EvidenceRecord {
  readonly id: string;
  readonly game_id: string;
  readonly job_id: string;
  readonly seq: number;
  readonly root_job_id: string;
  readonly media_type: string;
  readonly size_bytes: number;
  readonly sha256: string;
  readonly object_key: string;
  /** The references the image was made after (ADR-0042 §6), in request order. */
  readonly references: readonly { readonly item_id: string; readonly sha256: string }[];
  readonly created_at: Date;
  readonly expires_at: Date;
}

/** Evidence as read back: whether an item's report pins it (then it never expires, ADR-0018 §4). */
export interface StoredEvidence extends EvidenceRecord {
  readonly pinned: boolean;
}

export interface EvidenceFilter {
  readonly game_id: string;
  readonly ids?: readonly string[];
  readonly job_ids?: readonly string[];
  readonly root_job_id?: string;
  /** Only evidence alive at this time: not expired, or pinned. */
  readonly alive_at: Date;
}

export interface SettingsRecord {
  readonly game_id: string;
  readonly provider: ProviderId;
  readonly default_model: string;
  readonly revision: number;
}

/** The ledger. */
export interface CallStore {
  /** Serialises the send decisions of one root: `pg_advisory_xact_lock(hashtext(root_job_id))` (ADR-0019 §4). */
  lockRoot(tx: Tx, rootJobId: string): Promise<void>;
  /** Locks the call row FOR UPDATE, creating it as OPENED first when missing. */
  lockOrOpen(tx: Tx, call: NewCall): Promise<CallRecord>;
  /** Locks the call row FOR UPDATE; undefined when it does not exist. */
  lock(tx: Tx, key: CallKey): Promise<CallRecord | undefined>;
  /** Whether a call under the root other than `key` halts purchases for this process (`halts` in SQL). */
  halted(tx: Tx, rootJobId: string, bootId: string, key: CallKey): Promise<boolean>;
  markSending(tx: Tx, key: CallKey, attempt: number, bootId: string, now: Date): Promise<void>;
  recordReceipt(tx: Tx, key: CallKey, receipt: Receipt, now: Date): Promise<void>;
  setState(tx: Tx, key: CallKey, state: "REJECTED" | "UNKNOWN" | "RECEIVED" | "RECORDED", now: Date): Promise<void>;
  /** Locks the game's ledger rows that expired before `cutoff` and never reached RECORDED, skipping locked ones. */
  lockExpired(tx: Tx, gameId: string, cutoff: Date, limit: number): Promise<CallRecord[]>;
  remove(tx: Tx, keys: readonly CallKey[]): Promise<void>;
}

export interface EvidenceStore {
  insert(tx: Tx, evidence: EvidenceRecord): Promise<void>;
  /** The evidence of a call, if it was created. */
  ofCall(tx: Tx, key: CallKey): Promise<StoredEvidence | undefined>;
  get(tx: Tx, gameId: string, id: string): Promise<StoredEvidence | undefined>;
  /** Newest first, one page. */
  list(
    tx: Tx,
    filter: EvidenceFilter,
    offset: number,
    limit: number,
  ): Promise<{ rows: StoredEvidence[]; total: number }>;
  /** Locks FOR SHARE the evidence among `ids` that exists and is alive (not expired, or pinned) at `at` (admission). */
  lockShared(tx: Tx, gameId: string, ids: readonly string[], at: Date): Promise<string[]>;
  /**
   * Pins the game's evidence among `ids` for `itemId`: locks the existing rows FOR SHARE (against the cleanup's FOR
   * UPDATE; expiry is not checked — the producing Job holds them) and writes the pins; returns the ids not found.
   */
  pin(tx: Tx, gameId: string, itemId: string, ids: readonly string[]): Promise<string[]>;
  /** Deletes every pin of these items. */
  unpinItems(tx: Tx, itemIds: readonly string[]): Promise<void>;
  /** Locks FOR UPDATE SKIP LOCKED the game's unpinned evidence that expired before `cutoff` (cleanup statement ①). */
  lockExpired(tx: Tx, gameId: string, cutoff: Date, limit: number): Promise<StoredEvidence[]>;
  remove(tx: Tx, ids: readonly string[]): Promise<void>;
}

export interface SettingsStore {
  get(tx: Tx, gameId: string): Promise<SettingsRecord | undefined>;
  /** Serialises writers of one game's setting (also the first one, which has no row to lock yet). */
  lockForWrite(tx: Tx, gameId: string): Promise<SettingsRecord | undefined>;
  save(tx: Tx, record: SettingsRecord, now: Date): Promise<void>;
}

/** A reference image sent with a request: the bytes of an input item's content (PNG), checked against its digest. */
export interface ImageReference {
  readonly sha256: string;
  readonly bytes: Uint8Array;
}

/** What `images.generate` asks a provider for: one image, optionally after reference images (ADR-0042 §6). */
export interface ImageRequest {
  readonly model: string;
  readonly prompt: string;
  readonly size: ImageSize;
  readonly quality: ImageQuality;
  readonly background: ImageBackground;
  readonly references: readonly ImageReference[];
}

/** Why an outcome is unknown (each is logged on its own, ADR-0019 §2). */
export type UnknownCause = "TIMEOUT" | "ABORTED" | "NETWORK" | "SERVER" | "MALFORMED";

export type ProviderOutcome =
  /**
   * A response came (money spent): `image` is null when it carried no usable image bytes; `response` is the raw
   * response to keep as evidence; `cost` from the usage and the price table (PENDING without usage).
   */
  | {
      readonly kind: "RECEIVED";
      readonly image: Uint8Array | null;
      readonly response: Uint8Array;
      readonly usage: unknown;
      readonly cost: CallCost;
    }
  /** The provider refused the request (4xx but 408): nothing was spent. */
  | { readonly kind: "REJECTED"; readonly status: number }
  /** May have been spent: a timeout, an abort, a network error, 408 / 5xx, a response cut short. */
  | { readonly kind: "UNKNOWN"; readonly cause: UnknownCause; readonly status: number | null };

/** A provider adapter. Never retries by itself; never observes a cancel signal (ADR-0019 §3). */
export interface ImageProvider {
  generate(request: ImageRequest): Promise<ProviderOutcome>;
}

/** The objects the module writes and reads (a part of the platform's object storage). */
export interface ImageObjects {
  put(key: string, body: Uint8Array, mediaType: string): Promise<void>;
  readBytes(key: string): Promise<Uint8Array | null>;
  delete(key: string): Promise<void>;
}

/** The engine's reads the module needs (the jobs service). */
export interface ImagesJobs {
  readJob(tx: Tx, jobId: string): Promise<{ readonly state: string; readonly root_job_id: string } | undefined>;
  inputHolders(
    tx: Tx,
    refKind: string,
    refIds: readonly string[],
  ): Promise<readonly { readonly ref_id: string; readonly job_id: string }[]>;
}
