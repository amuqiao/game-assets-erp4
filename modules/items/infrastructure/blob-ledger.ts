// The original-file ledger over `items.blobs` (ADR-0018 §1, §4). Registration and reclaim exclude each other through
// the row lock: reclaim locks expired rows FOR UPDATE SKIP LOCKED; a registration (INSERT … ON CONFLICT) or a creation
// (UPDATE) of such a row waits, and finds it gone (re-inserted / reported missing) once the reclaim commits.
import { connOf } from "@erp4/platform/connection";
import { sql } from "drizzle-orm";
import type { BlobLedger } from "../application/ports.ts";
import { arrayOf } from "./sql/conditions.ts";

export function blobLedger(): BlobLedger {
  return {
    async register(tx, sha256, sizeBytes) {
      await connOf(tx).db.execute(
        sql`INSERT INTO items.blobs AS b (sha256, size_bytes, unreferenced_since) VALUES (${sha256}, ${sizeBytes}, now())
            ON CONFLICT (sha256) DO UPDATE SET unreferenced_since = now() WHERE b.unreferenced_since IS NOT NULL`,
      );
    },

    async markReferenced(tx, sha256s) {
      if (sha256s.length === 0) return [];
      const result = await connOf(tx).db.execute(
        sql`UPDATE items.blobs SET unreferenced_since = NULL WHERE sha256 = ANY(${arrayOf(sha256s, "text")}) RETURNING sha256`,
      );
      const marked = new Set((result.rows as { sha256: string }[]).map((r) => r.sha256));
      return sha256s.filter((s) => !marked.has(s));
    },

    async lockExpired(tx, cutoff, limit) {
      const result = await connOf(tx).db.execute(
        sql`SELECT sha256 FROM items.blobs WHERE unreferenced_since < ${cutoff.toISOString()}::timestamptz
            ORDER BY unreferenced_since, sha256 LIMIT ${limit} FOR UPDATE SKIP LOCKED`,
      );
      return (result.rows as { sha256: string }[]).map((r) => r.sha256);
    },

    async remove(tx, sha256s) {
      if (sha256s.length === 0) return;
      await connOf(tx).db.execute(sql`DELETE FROM items.blobs WHERE sha256 = ANY(${arrayOf(sha256s, "text")})`);
    },
  };
}
