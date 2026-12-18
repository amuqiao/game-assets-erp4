// The daily reclaim Job (`items.reclaim_blobs`, ADR-0018 §4) and the module's system schedule: batches of 500 in
// transactions of their own until one comes back short, the cutoff counted from the time the Job was accepted.
import type { LeafContext } from "@erp4/jobs";
import type { Tx } from "@erp4/platform";
import { expect, test } from "vitest";
import type { BlobLedger } from "../../application/ports.ts";
import { itemsJobTypes, RECLAIM_JOB_TYPE, RECLAIM_SCHEDULE } from "../../interface/jobs.ts";

test("reclaims batch by batch until a short one, from the accepted time minus the retention days", async () => {
  const cutoffs: Date[] = [];
  const sizes = [500, 500, 7];
  let transactions = 0;
  const deleted: string[] = [];
  const ledger = {
    lockExpired: async (_tx: Tx, cutoff: Date, limit: number) => {
      expect(limit).toBe(500);
      cutoffs.push(cutoff);
      const batch = cutoffs.length * 1000;
      return Array.from({ length: sizes.shift() ?? 0 }, (_, i) => (batch + i).toString(16).padStart(64, "0"));
    },
    remove: async () => {},
  } as unknown as BlobLedger;
  const { types } = itemsJobTypes({
    database: {
      transaction: async <T>(work: (tx: Tx) => Promise<T>) => {
        transactions += 1;
        return work({} as Tx);
      },
    },
    items: { records: async () => [], rendersByIds: async () => [] },
    ledger,
    storage: { delete: async (key: string) => void deleted.push(key) },
    readObject: async () => null,
  });
  const reclaim = types.find((t) => t.type === RECLAIM_JOB_TYPE);
  if (reclaim === undefined || reclaim.execution !== "LEAF") throw new Error("reclaim type missing");
  expect(reclaim.visibility).toBe("INTERNAL");
  const accepted = new Date("2026-11-29T00:00:00Z");
  const execute = reclaim.execute as (
    ctx: LeafContext<unknown>,
    params: { retention_days: number },
  ) => Promise<unknown>;
  const result = await execute({ now: () => accepted } as unknown as LeafContext<unknown>, { retention_days: 30 });
  expect(result).toEqual({ reclaimed: 1007 });
  expect(transactions).toBe(3);
  expect(deleted).toHaveLength(1007);
  expect(new Set(cutoffs.map((c) => c.toISOString()))).toEqual(new Set(["2026-10-30T00:00:00.000Z"]));
  expect(RECLAIM_SCHEDULE).toMatchObject({ scope: "PLATFORM", job: { type: RECLAIM_JOB_TYPE } });
});
