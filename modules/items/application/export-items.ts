// Exporting the originals of chosen items as one ZIP (I10; ADR-0040 §2.3, ADR-0012 §1; M5 2E): admits an `items.export`
// Job (idempotency key, ADR-0009 §3; every id must name an item of the game: VALIDATION_FAILED `/item_ids/<i>`
// REF_NOT_FOUND) whose leaf packs with the platform's ZIP task (512 MB bound ITEM_EXPORT_TOO_LARGE, same input → same
// bytes) and is downloaded through J12.
import type { JobView } from "@erp4/jobs";
import type { Tx } from "@erp4/platform";
import { type ItemsDeps, notImplemented } from "./deps.ts";

export async function exportItems(
  _tx: Tx,
  _deps: ItemsDeps,
  _gameId: string,
  _request: { readonly item_ids: readonly string[]; readonly idempotencyKey: string | undefined },
): Promise<{ readonly job: JobView; readonly replayed: boolean }> {
  return notImplemented("2E");
}
