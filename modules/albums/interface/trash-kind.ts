// The album trash kind (ADR-0020 §3, ADR-0013 §3): restored after items in the same batch (an album's cells need their
// items back first), purged before them. Restoring clears the cells whose item is not in the library and lists them
// (`cleared_cells`), turns a published album back into a draft and bumps its revision; purging deletes the rows.
// The behaviour arrives with M5 2B; the registration is written now so the trash module and the host see the kind.
import type { TrashKind } from "@erp4/platform";
import type { AlbumsDeps } from "../application/deps.ts";

function notImplemented(block: string): never {
  throw new Error(`Not implemented: M5 ${block}`);
}

export function albumTrashKind(_deps: AlbumsDeps): TrashKind {
  return {
    kind: "ALBUM",
    restoreAfter: ["ITEM"],
    list: async () => notImplemented("2B"),
    order: async () => notImplemented("2B"),
    restore: async () => notImplemented("2B"),
    purge: async () => notImplemented("2B"),
  };
}
