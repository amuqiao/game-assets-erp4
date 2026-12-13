// A2 (ADR-0026 §1–§2): a new draft with its slots expanded into empty cells. The structure is checked by the same rule
// as `:set-slots` (every slot is new, so a deactivated product cannot be asked for at all).
import type { Tx } from "@erp4/platform";
import { ALBUM_LIMITS } from "../../contract/schemas.ts";
import { checkStructure, expandStructure, type SlotInput } from "../../domain/structure.ts";
import { ASSET_PACK, deliveryProductIssues, deliverySlotNameIssues } from "../asset-pack.ts";
import { type AlbumsDeps, albumRef, auditHead, issuesError, productStatusOf, requireGame } from "../deps.ts";
import { exporterOf } from "../operators.ts";
import type { AlbumRecord } from "../ports.ts";

export interface CreateAlbumInput {
  readonly name: string;
  /** The delivery exporter's format (`zip` is the platform's). */
  readonly exporter: string;
  readonly slots?: readonly Omit<SlotInput, "id">[] | undefined;
}

export async function createAlbum(
  tx: Tx,
  deps: AlbumsDeps,
  gameId: string,
  input: CreateAlbumInput,
): Promise<AlbumRecord> {
  const game = requireGame(deps, gameId);
  exporterOf(game, input.exporter);
  const slots = input.slots ?? [];
  const refusal = checkStructure(
    slots,
    { slotIds: new Set(), cells: [] },
    await productStatusOf(tx, deps, gameId),
    ALBUM_LIMITS,
  );
  if (refusal !== null) throw issuesError(refusal.code, refusal.issues, refusal.detail);
  if (input.exporter === ASSET_PACK) {
    // Delivered as an asset pack (ADR-0044 §7): slot names are delivery keys, products must declare a mapping.
    const issues = [
      ...deliverySlotNameIssues(
        slots.map((s) => ({ name: s.name, checked: true })),
        (i) => ["slots", i, "name"],
      ),
      ...deliveryProductIssues(
        game,
        slots.flatMap((s, i) =>
          s.requirements.map((r, j) => ({
            product_id: r.product_id,
            path: ["slots", i, "requirements", j, "product_id"],
          })),
        ),
      ),
    ];
    if (issues.length > 0) throw issuesError("VALIDATION_FAILED", issues, "册位不能作为素材包交付");
  }
  const structure = expandStructure(slots, deps.newId);
  const album = await deps.store.insert(tx, {
    id: deps.newId(),
    game_id: gameId,
    name: input.name,
    exporter: input.exporter,
    slots: structure.slots,
    cells: structure.cells.map((c) => ({ ...c, item_id: null })),
  });
  await deps.audit.record(tx, {
    object: albumRef(album),
    action: "ALBUM_CREATE",
    after: {
      ...auditHead(album),
      exporter: album.exporter,
      slots: slots.map((s) => ({ name: s.name, requirements: s.requirements })),
    },
  });
  return album;
}
