// The audio stores over schema `audio` (ADR-0042 §7, ADR-0019 §3–§5 by analogy): the ledger, evidence and settings. SQL lives here only.
import type { Tx } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import { type SQL, sql } from "drizzle-orm";
import type {
  CallKey,
  CallRecord,
  CallStore,
  EvidenceStore,
  SettingsRecord,
  SettingsStore,
  StoredEvidence,
  TypeSetting,
} from "../application/ports.ts";
import type { AudioProvider } from "../contract/schemas.ts";

const iso = (d: Date) => sql`${d.toISOString()}::timestamptz`;
const uuids = (values: readonly string[]): SQL =>
  sql`ARRAY[${sql.join(
    values.map((v) => sql`${v}`),
    sql`, `,
  )}]::uuid[]`;

async function rowsOf<T>(tx: Tx, query: SQL): Promise<T[]> {
  return (await connOf(tx).db.execute(query)).rows as T[];
}

type CallRow = Omit<CallRecord, "seq" | "sent_by_attempt"> & { seq: number | string; sent_by_attempt: number | null };

const callOf = (row: CallRow): CallRecord => ({ ...row, seq: Number(row.seq) });

const CALL_COLUMNS = sql`job_id, seq, game_id, root_job_id, state, provider, model, sent_by_attempt, sender_boot_id,
  cost, sha256, audio_key, audio_media_type, response_key`;

export function callStore(): CallStore {
  const lock = async (tx: Tx, key: CallKey) =>
    (
      await rowsOf<CallRow>(
        tx,
        sql`SELECT ${CALL_COLUMNS} FROM audio.calls WHERE job_id = ${key.job_id}::uuid AND seq = ${key.seq} FOR UPDATE`,
      )
    ).map(callOf)[0];
  return {
    async lockRoot(tx, rootJobId) {
      await connOf(tx).db.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${rootJobId}))`);
    },
    async lockOrOpen(tx, call) {
      await connOf(tx).db.execute(
        sql`INSERT INTO audio.calls (job_id, seq, game_id, root_job_id, state, provider, model, created_at, updated_at)
            VALUES (${call.job_id}::uuid, ${call.seq}, ${call.game_id}, ${call.root_job_id}::uuid, 'OPENED',
              ${call.provider}, ${call.model}, ${iso(call.now)}, ${iso(call.now)})
            ON CONFLICT (job_id, seq) DO NOTHING`,
      );
      const row = await lock(tx, call);
      if (row === undefined) throw new Error(`Call ${call.job_id}/${call.seq} vanished in its own transaction`);
      return row;
    },
    lock,
    async halted(tx, rootJobId, bootId, key) {
      const rows = await rowsOf<{ one: number }>(
        tx,
        sql`SELECT 1 AS one FROM audio.calls
            WHERE root_job_id = ${rootJobId}::uuid AND state IN ('SENDING', 'UNKNOWN')
              AND NOT (job_id = ${key.job_id}::uuid AND seq = ${key.seq})
              AND (state = 'UNKNOWN' OR (sha256 IS NULL AND sender_boot_id IS DISTINCT FROM ${bootId}::uuid))
            LIMIT 1`,
      );
      return rows.length > 0;
    },
    async markSending(tx, key, attempt, bootId, now) {
      await connOf(tx).db.execute(
        sql`UPDATE audio.calls SET state = 'SENDING', sent_by_attempt = ${attempt}, sender_boot_id = ${bootId}::uuid,
              updated_at = ${iso(now)}
            WHERE job_id = ${key.job_id}::uuid AND seq = ${key.seq}`,
      );
    },
    async recordReceipt(tx, key, receipt, now) {
      await connOf(tx).db.execute(
        sql`UPDATE audio.calls SET usage = ${JSON.stringify(receipt.usage ?? null)}::jsonb,
              cost = ${JSON.stringify(receipt.cost)}::jsonb, sha256 = ${receipt.sha256},
              audio_key = ${receipt.audio_key}, audio_media_type = ${receipt.audio_media_type}, response_key = ${receipt.response_key}, updated_at = ${iso(now)}
            WHERE job_id = ${key.job_id}::uuid AND seq = ${key.seq}`,
      );
    },
    async setState(tx, key, state, now) {
      await connOf(tx).db.execute(
        sql`UPDATE audio.calls SET state = ${state}, updated_at = ${iso(now)}
            WHERE job_id = ${key.job_id}::uuid AND seq = ${key.seq}`,
      );
    },
    async lockExpired(tx, gameId, cutoff, limit) {
      return (
        await rowsOf<CallRow>(
          tx,
          sql`SELECT ${CALL_COLUMNS} FROM audio.calls
              WHERE game_id = ${gameId} AND state <> 'RECORDED' AND created_at < ${iso(cutoff)}
              ORDER BY created_at, job_id, seq LIMIT ${limit} FOR UPDATE SKIP LOCKED`,
        )
      ).map(callOf);
    },
    async remove(tx, keys) {
      for (const key of keys)
        await connOf(tx).db.execute(
          sql`DELETE FROM audio.calls WHERE job_id = ${key.job_id}::uuid AND seq = ${key.seq}`,
        );
    },
  };
}

type EvidenceRow = Omit<StoredEvidence, "size_bytes" | "seq"> & { size_bytes: string | number; seq: string | number };

const evidenceOf = (row: EvidenceRow): StoredEvidence => ({
  ...row,
  seq: Number(row.seq),
  size_bytes: Number(row.size_bytes),
  created_at: new Date(row.created_at),
});

const EVIDENCE_COLUMNS = sql`id, game_id, job_id, seq, root_job_id, media_type, size_bytes, sha256, object_key,
  created_at`;
/** Whether an item's report pins the evidence row (ADR-0018 §4). */
const PINNED = sql`EXISTS (SELECT 1 FROM audio.evidence_pins p WHERE p.evidence_id = audio.evidence.id)`;
/** The read columns: the stored ones and `pinned`. */
const READ_COLUMNS = sql`${EVIDENCE_COLUMNS}, ${PINNED} AS pinned`;
const aliveSince = (since: Date | null) =>
  since === null ? sql`TRUE` : sql`(created_at > ${iso(since)} OR ${PINNED})`;

export function evidenceStore(): EvidenceStore {
  return {
    async insert(tx, e) {
      await connOf(tx).db.execute(
        sql`INSERT INTO audio.evidence (${EVIDENCE_COLUMNS})
            VALUES (${e.id}::uuid, ${e.game_id}, ${e.job_id}::uuid, ${e.seq}, ${e.root_job_id}::uuid, ${e.media_type},
              ${e.size_bytes}, ${e.sha256}, ${e.object_key}, ${iso(e.created_at)})`,
      );
    },
    async ofCall(tx, key) {
      const rows = await rowsOf<EvidenceRow>(
        tx,
        sql`SELECT ${READ_COLUMNS} FROM audio.evidence WHERE job_id = ${key.job_id}::uuid AND seq = ${key.seq}`,
      );
      return rows.map(evidenceOf)[0];
    },
    async get(tx, gameId, id) {
      const rows = await rowsOf<EvidenceRow>(
        tx,
        sql`SELECT ${READ_COLUMNS} FROM audio.evidence WHERE game_id = ${gameId} AND id = ${id}::uuid`,
      );
      return rows.map(evidenceOf)[0];
    },
    async list(tx, filter, offset, limit) {
      const conditions = [sql`game_id = ${filter.game_id}`, aliveSince(filter.alive_since)];
      if (filter.ids !== undefined) conditions.push(sql`id = ANY(${uuids(filter.ids)})`);
      if (filter.job_ids !== undefined) conditions.push(sql`job_id = ANY(${uuids(filter.job_ids)})`);
      if (filter.root_job_id !== undefined) conditions.push(sql`root_job_id = ${filter.root_job_id}::uuid`);
      const where = sql.join(conditions, sql` AND `);
      const rows = await rowsOf<EvidenceRow>(
        tx,
        sql`SELECT ${READ_COLUMNS} FROM audio.evidence WHERE ${where}
            ORDER BY created_at DESC, id DESC OFFSET ${offset} LIMIT ${limit}`,
      );
      const [count] = await rowsOf<{ n: number }>(
        tx,
        sql`SELECT count(*)::int AS n FROM audio.evidence WHERE ${where}`,
      );
      return { rows: rows.map(evidenceOf), total: count?.n ?? 0 };
    },
    async lockShared(tx, gameId, ids, since) {
      const rows = await rowsOf<{ id: string }>(
        tx,
        sql`SELECT id FROM audio.evidence WHERE game_id = ${gameId} AND id = ANY(${uuids(ids)})
              AND ${aliveSince(since)}
            ORDER BY id FOR SHARE`,
      );
      return rows.map((r) => r.id);
    },
    async lockExpired(tx, gameId, cutoff, limit) {
      return (
        await rowsOf<EvidenceRow>(
          tx,
          sql`SELECT ${READ_COLUMNS} FROM audio.evidence
              WHERE game_id = ${gameId} AND created_at < ${iso(cutoff)} AND NOT ${PINNED}
              ORDER BY created_at, id LIMIT ${limit} FOR UPDATE SKIP LOCKED`,
        )
      ).map(evidenceOf);
    },
    async pin(tx, gameId, itemId, ids) {
      if (ids.length === 0) return [];
      const found = (
        await rowsOf<{ id: string }>(
          tx,
          sql`SELECT id FROM audio.evidence WHERE game_id = ${gameId} AND id = ANY(${uuids(ids)})
              ORDER BY id FOR SHARE`,
        )
      ).map((r) => r.id);
      if (found.length > 0)
        await connOf(tx).db.execute(
          sql`INSERT INTO audio.evidence_pins (evidence_id, item_id)
              SELECT unnest(${uuids(found)}), ${itemId}::uuid ON CONFLICT DO NOTHING`,
        );
      const have = new Set(found);
      return ids.filter((id) => !have.has(id));
    },
    async unpinItems(tx, itemIds) {
      if (itemIds.length === 0) return;
      await connOf(tx).db.execute(sql`DELETE FROM audio.evidence_pins WHERE item_id = ANY(${uuids(itemIds)})`);
    },
    async remove(tx, ids) {
      if (ids.length === 0) return;
      await connOf(tx).db.execute(sql`DELETE FROM audio.evidence WHERE id = ANY(${uuids(ids)})`);
    },
  };
}

interface SettingsRow {
  readonly game_id: string;
  readonly sfx_provider: AudioProvider | null;
  readonly sfx_model: string | null;
  readonly music_provider: AudioProvider | null;
  readonly music_model: string | null;
  readonly voice_provider: AudioProvider | null;
  readonly voice_model: string | null;
  readonly revision: string | number;
}

/** A pair is empty when both columns are null (the table's check keeps them together). */
const pairOf = (provider: AudioProvider | null, model: string | null): TypeSetting | null =>
  provider === null || model === null ? null : { provider, default_model: model };

const settingsOf = (row: SettingsRow): SettingsRecord => ({
  game_id: row.game_id,
  sfx: pairOf(row.sfx_provider, row.sfx_model),
  music: pairOf(row.music_provider, row.music_model),
  voice: pairOf(row.voice_provider, row.voice_model),
  revision: Number(row.revision),
});

export function settingsStore(): SettingsStore {
  const read = async (tx: Tx, gameId: string, lock: boolean) =>
    (
      await rowsOf<SettingsRow>(
        tx,
        sql`SELECT game_id, sfx_provider, sfx_model, music_provider, music_model, voice_provider, voice_model, revision
            FROM audio.settings
            WHERE game_id = ${gameId} ${lock ? sql`FOR UPDATE` : sql``}`,
      )
    ).map(settingsOf)[0];
  return {
    get: (tx, gameId) => read(tx, gameId, false),
    async lockForWrite(tx, gameId) {
      // The first save has no row to lock: a transaction-scoped advisory lock serialises it with any other writer.
      await connOf(tx).db.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`audio.settings:${gameId}`}))`);
      return read(tx, gameId, true);
    },
    async save(tx, record, now) {
      await connOf(tx).db.execute(
        sql`INSERT INTO audio.settings (game_id, sfx_provider, sfx_model, music_provider, music_model, voice_provider,
              voice_model, revision, updated_at)
            VALUES (${record.game_id}, ${record.sfx?.provider ?? null}, ${record.sfx?.default_model ?? null},
              ${record.music?.provider ?? null}, ${record.music?.default_model ?? null},
              ${record.voice?.provider ?? null}, ${record.voice?.default_model ?? null}, ${record.revision}, ${iso(now)})
            ON CONFLICT (game_id) DO UPDATE SET sfx_provider = EXCLUDED.sfx_provider, sfx_model = EXCLUDED.sfx_model,
              music_provider = EXCLUDED.music_provider, music_model = EXCLUDED.music_model,
              voice_provider = EXCLUDED.voice_provider, voice_model = EXCLUDED.voice_model,
              revision = EXCLUDED.revision, updated_at = EXCLUDED.updated_at`,
      );
    },
  };
}
