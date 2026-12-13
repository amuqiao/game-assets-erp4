// Evidence reads (ADR-0042 §7, ADR-0018 §2, ADR-0040 V1 / V2): the list, the bytes, the admission lock other modules
// take on evidence their Job binds, and the read inside a Job (digest checked; a missing row or object is
// EVIDENCE_EXPIRED, the only code for missing evidence).
import { AppError, type Database, type Page, type PageQuery, pageOffset, pageResult, type Tx } from "@erp4/platform";
import type { z } from "zod";
import type { AudioEvidenceContent } from "../contract/index.ts";
import type { AudioEvidence } from "../contract/schemas.ts";
import type { AudioObjects, EvidenceStore, StoredEvidence } from "./ports.ts";

export interface EvidenceDeps {
  readonly evidence: EvidenceStore;
  readonly objects: AudioObjects;
  readonly sha256: (bytes: Uint8Array) => string;
  readonly now: () => Date;
  /** How long evidence is kept after creation, in ms; null keeps it for ever (module setting `evidence_retention_days`). */
  readonly retention_ms: number | null;
}

/** The time before which evidence is expired (unless pinned) at `now`; null when it never expires. */
export const aliveSince = (now: Date, retentionMs: number | null): Date | null =>
  retentionMs === null ? null : new Date(now.getTime() - retentionMs);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ids that can be evidence or Job ids (uuid); anything else matches nothing instead of failing the cast. */
export const uuidsOf = (ids: readonly string[]) => ids.filter((id) => UUID.test(id));

export function evidenceView(row: StoredEvidence, retentionMs: number | null): z.output<typeof AudioEvidence> {
  return {
    id: row.id,
    job_id: row.job_id,
    root_job_id: row.root_job_id,
    media_type: row.media_type,
    size_bytes: row.size_bytes,
    created_at: row.created_at.toISOString(),
    expires_at: retentionMs === null ? null : new Date(row.created_at.getTime() + retentionMs).toISOString(),
    pinned: row.pinned,
  };
}

export interface EvidenceQuery extends PageQuery {
  readonly id?: readonly string[] | undefined;
  readonly job_id?: readonly string[] | undefined;
  readonly root_job_id?: string | undefined;
}

/** V1: newest first; expired evidence is not offered unless a report pins it (its bytes answer 410 until removed). */
export async function listEvidence(
  tx: Tx,
  deps: EvidenceDeps,
  gameId: string,
  query: EvidenceQuery,
): Promise<Page<z.output<typeof AudioEvidence>>> {
  const ids = query.id === undefined ? undefined : uuidsOf(query.id);
  const jobIds = query.job_id === undefined ? undefined : uuidsOf(query.job_id);
  const root = query.root_job_id;
  if ((root !== undefined && uuidsOf([root]).length === 0) || ids?.length === 0 || jobIds?.length === 0)
    return pageResult([], 0, query);
  const { rows, total } = await deps.evidence.list(
    tx,
    {
      game_id: gameId,
      alive_since: aliveSince(deps.now(), deps.retention_ms),
      ...(ids === undefined ? {} : { ids }),
      ...(jobIds === undefined ? {} : { job_ids: jobIds }),
      ...(root === undefined ? {} : { root_job_id: root }),
    },
    pageOffset(query),
    query.page_size,
  );
  return pageResult(
    rows.map((row) => evidenceView(row, deps.retention_ms)),
    total,
    query,
  );
}

/** V2: the evidence row to stream; NOT_FOUND when there is none, EVIDENCE_EXPIRED once it expired unpinned. */
export async function evidenceToDownload(
  tx: Tx,
  deps: EvidenceDeps,
  gameId: string,
  evidenceId: string,
): Promise<StoredEvidence> {
  const row = uuidsOf([evidenceId]).length === 0 ? undefined : await deps.evidence.get(tx, gameId, evidenceId);
  if (row === undefined) throw new AppError("NOT_FOUND", { detail: `证据 ${evidenceId}` });
  if (!row.pinned && deps.retention_ms !== null && row.created_at.getTime() + deps.retention_ms <= deps.now().getTime())
    throw new AppError("EVIDENCE_EXPIRED");
  return row;
}

/** `AudioService.lockEvidence`: FOR SHARE on the alive evidence among `ids`, against the cleanup's FOR UPDATE. */
export async function lockEvidence(
  tx: Tx,
  deps: EvidenceDeps,
  gameId: string,
  ids: readonly string[],
): Promise<readonly string[]> {
  const candidates = uuidsOf(ids);
  if (candidates.length === 0) return [];
  return deps.evidence.lockShared(tx, gameId, candidates, aliveSince(deps.now(), deps.retention_ms));
}

/**
 * `AudioService.pinEvidence`: pins the game's evidence among `ids` for an item whose report references it (ADR-0018
 * §4); returns the ids not found (unknown, of another game, or already removed) — the caller decides the failure.
 */
export async function pinEvidence(
  tx: Tx,
  deps: EvidenceDeps,
  gameId: string,
  itemId: string,
  ids: readonly string[],
): Promise<readonly string[]> {
  const unique = [...new Set(ids)];
  const valid = uuidsOf(unique);
  const invalid = unique.filter((id) => !valid.includes(id));
  return [...invalid, ...(await deps.evidence.pin(tx, gameId, itemId, valid))];
}

/**
 * `AudioService.readEvidence`, inside a Job: the bytes with their digest checked. Expiry is not checked here: evidence
 * an unfinished Job holds is kept past it (ADR-0018 §4); a missing row or object is EVIDENCE_EXPIRED.
 */
export async function readEvidence(
  database: Pick<Database, "transaction">,
  deps: EvidenceDeps,
  gameId: string,
  evidenceId: string,
): Promise<AudioEvidenceContent> {
  const row =
    uuidsOf([evidenceId]).length === 0
      ? undefined
      : await database.transaction((tx) => deps.evidence.get(tx, gameId, evidenceId));
  if (row === undefined) throw new AppError("EVIDENCE_EXPIRED", { detail: `证据 ${evidenceId}` });
  const content = await deps.objects.readBytes(row.object_key);
  if (content === null) throw new AppError("EVIDENCE_EXPIRED", { detail: `证据 ${evidenceId} 的对象已清理` });
  // A digest mismatch is storage corruption, not expiry: an internal error, never disguised as a known failure.
  if (deps.sha256(content) !== row.sha256) throw new Error(`Evidence ${evidenceId} does not match its digest`);
  return { id: row.id, media_type: row.media_type, content };
}
