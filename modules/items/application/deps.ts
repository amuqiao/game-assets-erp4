// What the M5 use cases of items share (deletion and the trash, ladder editing, stock, export, the dev clear): the
// stores, the registry and the platform's `references` (every holder of items, ADR-0013 §2: callable once assembly
// froze it; items builds before albums and jobs register theirs). A block that adds a store adds it here and in
// module.ts.
import type { JobEngine } from "@erp4/jobs";
import type { AudioService } from "@erp4/mod-audio";
import type { ImagesService } from "@erp4/mod-images";
import type { Audit, ErrorRegistry, FrozenRegistry, References } from "@erp4/platform";
import type { Catalogs } from "./catalog.ts";
import type { ItemClearStore } from "./clear-ports.ts";
import type { ItemLifecycleStore } from "./lifecycle-ports.ts";
import type { BlobLedger, ItemStore, LadderStore, StockReader } from "./ports.ts";
import type { ItemTrashStore } from "./trash-ports.ts";

export interface ItemsDeps {
  readonly registry: FrozenRegistry;
  readonly errors: ErrorRegistry;
  readonly catalogs: Catalogs;
  readonly items: ItemStore;
  readonly ladders: LadderStore;
  readonly ledger: BlobLedger;
  /** Deletion and the trash (2B). */
  readonly trash: ItemTrashStore;
  /** The stock read of a schedule's condition (M5 2A). */
  readonly stock: StockReader;
  /** The dev clear of a product (2E). */
  readonly clear: ItemClearStore;
  /** The product lifecycle (ADR-0043). */
  readonly lifecycle: ItemLifecycleStore;
  readonly audit: Audit;
  readonly references: References;
  /** Pins of evidence that item reports reference: removing an item for good deletes its pins (ADR-0018 §4). */
  readonly images: Pick<ImagesService, "unpinItems">;
  /** The same for audio evidence (AUDIO blocks, ADR-0042 §7). */
  readonly audio: Pick<AudioService, "unpinItems">;
  /** Admitting the export Job (I10) and reading it back. */
  readonly jobs: Pick<JobEngine, "admit" | "readJob">;
}

/** A use case whose behaviour arrives with its M5 block (roadmap M5 step 1: signatures first). */
export function notImplemented(block: string): never {
  throw new Error(`Not implemented: M5 ${block}`);
}
