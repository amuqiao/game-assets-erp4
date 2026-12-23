// 归档对象台账 `albums.archives`（ADR-0026「正式发布与撤回」，顺序同原件台账 ADR-0018 §1）。登记、回收与修订的登记、
// 撤回都靠台账行锁互斥：回收 `FOR UPDATE SKIP LOCKED` 锁住满期行；登记（INSERT … ON CONFLICT）与修订的 `claim`
// 会等到回收提交，之后行已不在（重新插入 / 报缺失）。引用即 `albums.releases.archives` 里的摘要。

import type { Tx } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import type { ArchiveLedger } from "../application/ports.ts";

type Row = Record<string, unknown>;

async function query(tx: Tx, text: string, values: readonly unknown[] = []): Promise<Row[]> {
  const result = await connOf(tx).client.query(text, values as unknown[]);
  return result.rows as Row[];
}

const REFERENCED = `EXISTS (SELECT 1 FROM albums.releases r
  WHERE r.archives @> jsonb_build_array(jsonb_build_object('sha256', a.sha256)))`;

/** 按摘要排序去重，所有加锁路径同序，避免互相死锁。 */
const ordered = (sha256s: readonly string[]) => [...new Set(sha256s)].sort();

async function lockRows(tx: Tx, sha256s: readonly string[], action: string): Promise<void> {
  if (sha256s.length === 0) return;
  const rows = await query(
    tx,
    "SELECT sha256 FROM albums.archives WHERE sha256 = ANY($1::text[]) ORDER BY sha256 FOR UPDATE",
    [sha256s],
  );
  if (rows.length !== sha256s.length) {
    const found = new Set(rows.map((r) => r.sha256 as string));
    throw new Error(`Archive ledger rows missing at ${action}: ${sha256s.filter((s) => !found.has(s)).join(", ")}`);
  }
}

export function archiveLedger(): ArchiveLedger {
  return {
    async register(tx, sha256, sizeBytes) {
      await query(
        tx,
        `INSERT INTO albums.archives AS a (sha256, size_bytes, unreferenced_since) VALUES ($1, $2, now())
         ON CONFLICT (sha256) DO UPDATE SET unreferenced_since = now() WHERE a.unreferenced_since IS NOT NULL`,
        [sha256, sizeBytes],
      );
    },

    async claim(tx, sha256s) {
      const wanted = ordered(sha256s);
      await lockRows(tx, wanted, "claim");
      if (wanted.length > 0)
        await query(tx, "UPDATE albums.archives SET unreferenced_since = NULL WHERE sha256 = ANY($1::text[])", [
          wanted,
        ]);
    },

    async unreference(tx, sha256s) {
      const wanted = ordered(sha256s);
      await lockRows(tx, wanted, "unreference");
      if (wanted.length > 0)
        await query(
          tx,
          `UPDATE albums.archives AS a SET unreferenced_since = now()
           WHERE a.sha256 = ANY($1::text[]) AND a.unreferenced_since IS NULL AND NOT ${REFERENCED}`,
          [wanted],
        );
    },

    async lockExpired(tx, cutoff, limit) {
      const locked = (
        await query(
          tx,
          `SELECT sha256 FROM albums.archives WHERE unreferenced_since < $1::timestamptz
           ORDER BY unreferenced_since, sha256 LIMIT $2 FOR UPDATE SKIP LOCKED`,
          [cutoff.toISOString(), limit],
        )
      ).map((r) => r.sha256 as string);
      if (locked.length === 0) return locked;
      // 新语句取新快照：持锁之后再复核，已提交的修订引用必然可见。
      const referenced = await query(
        tx,
        `SELECT a.sha256 FROM albums.archives a WHERE a.sha256 = ANY($1::text[]) AND ${REFERENCED}`,
        [locked],
      );
      if (referenced.length > 0)
        throw new Error(
          `Archive ledger marks referenced archives unreferenced: ${referenced.map((r) => r.sha256).join(", ")}`,
        );
      return locked;
    },

    async remove(tx, sha256s) {
      if (sha256s.length === 0) return;
      await query(tx, "DELETE FROM albums.archives WHERE sha256 = ANY($1::text[])", [sha256s]);
    },
  };
}
