// Reclaiming long-unreferenced files (ADR-0018 §4), in the caller's transaction: lock expired ledger rows FOR UPDATE
// SKIP LOCKED → delete their objects → delete the rows → the caller commits. A registration or creation touching one
// of those rows waits for the lock, so the ledger never says "there" while the object is gone. Registered as the
// platform system schedule in M5; until then it is only called by tests.
import { blobKey, type ObjectStorage, type Tx } from "@erp4/platform";
import type { BlobLedger } from "./ports.ts";

export async function reclaimBlobs(
  tx: Tx,
  deps: { readonly ledger: BlobLedger; readonly storage: Pick<ObjectStorage, "delete"> },
  options: { readonly unreferencedBefore: Date; readonly limit: number },
): Promise<string[]> {
  const expired = await deps.ledger.lockExpired(tx, options.unreferencedBefore, options.limit);
  for (const sha256 of expired) await deps.storage.delete(blobKey(sha256));
  await deps.ledger.remove(tx, expired);
  return expired;
}
