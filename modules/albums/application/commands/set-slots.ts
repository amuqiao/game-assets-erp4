// A6 (ADR-0026 §2, ADR-0040 A6): replace the whole slot structure of a draft; revision +1. The `validate_only` check
// runs the same steps and the same reconciliation, and answers the cells (with items) it would remove instead of
// writing. The album row is locked FOR UPDATE (no item is locked: the change only removes items or adds empty cells).
import { AppError, type Tx } from "@erp4/platform";
import type { RemovedCell } from "../../contract/schemas.ts";
import { ALBUM_LIMITS } from "../../contract/schemas.ts";
import { editRefusal } from "../../domain/rules.ts";
import { checkStructure, reconcileStructure, requirementsOf, type SlotInput } from "../../domain/structure.ts";
import { ASSET_PACK, deliveryProductIssues, deliverySlotNameIssues } from "../asset-pack.ts";
import { contractManifest } from "../contract-manifest.ts";
import {
  type AlbumsDeps,
  albumRef,
  issuesError,
  lockForWrite,
  productStatusOf,
  refusalError,
  requireGame,
} from "../deps.ts";
import { unsupportedProduct } from "../operators.ts";
import type { AlbumRecord, CellRecord, SlotRecord } from "../ports.ts";
import { parseSlotSpecs } from "../spec.ts";

export interface SetSlotsInput {
  readonly ifMatch: string | undefined;
  readonly validateOnly: boolean;
  readonly slots: readonly SlotInput[];
}

export type SetSlotsOutcome =
  | { readonly kind: "CHECKED"; readonly removed: RemovedCell[] }
  | { readonly kind: "WRITTEN"; readonly album: AlbumRecord };

/**
 * A manifest-bound album only loses STALE slots: the request must be the current structure minus some of the STALE
 * slots, names and order unchanged (its requirements are compared by the caller's structure check against the cells).
 */
function checkBoundEdit(
  requested: readonly SlotInput[],
  slots: readonly SlotRecord[],
  cells: readonly CellRecord[],
): void {
  const had = requirementsOf(cells);
  const same = (r: SlotInput) =>
    JSON.stringify([...r.requirements].sort((a, b) => a.product_id.localeCompare(b.product_id))) ===
    JSON.stringify(had.get(r.id as string) ?? []);
  const kept = slots.filter((s) => requested.some((r) => r.id === s.id));
  const sameKept =
    requested.length === kept.length &&
    requested.every((r, i) => r.id === kept[i]?.id && r.name === kept[i]?.name && same(r)) &&
    slots.every((s) => s.state === "STALE" || requested.some((r) => r.id === s.id));
  if (!sameKept) throw new AppError("ALBUM_MANIFEST_BOUND");
}

export async function setSlots(
  tx: Tx,
  deps: AlbumsDeps,
  gameId: string,
  albumId: string,
  input: SetSlotsInput,
): Promise<SetSlotsOutcome> {
  const game = requireGame(deps, gameId);
  const album = await lockForWrite(tx, deps, gameId, albumId, input.ifMatch, { optional: input.validateOnly });
  const refusal = editRefusal({ state: album.state, deleted: false });
  if (refusal !== null) throw refusalError(refusal);

  const [slots, cells] = [await deps.store.slots(tx, album.id), await deps.store.cells(tx, album.id)];
  const bound = album.manifest;
  if (bound !== null && input.slots.some((s) => s.spec !== undefined)) throw new AppError("ALBUM_MANIFEST_BOUND");
  const requested = parseSlotSpecs(game, input.slots);
  const contract = game.asset_contracts?.find((c) => c.digest === bound?.contract_digest);
  if (bound?.contract_digest) {
    if (!contract) throw new AppError("ALBUM_MANIFEST_BOUND");
    const required = new Set(contract.definition.selections.map((s) => s.position));
    const mandatory = slots.filter((s) => required.has(s.name));
    checkBoundEdit(
      input.slots.filter((s) => required.has(s.name)),
      mandatory,
      cells,
    );
    for (const [i, s] of input.slots.entries()) {
      if (
        s.requirements.length !== 1 ||
        s.requirements[0]?.count !== 1 ||
        (s.id && mandatory.some((m) => m.id === s.id && m.name !== s.name))
      )
        throw issuesError("VALIDATION_FAILED", [
          { path: ["slots", i], code: "NOT_ALLOWED", message: "每个位置只能选择一件成品，必需槽不可替换" },
        ]);
    }
  } else if (bound) checkBoundEdit(input.slots, slots, cells);
  const unsupported = unsupportedProduct(
    game,
    album.exporter,
    input.slots.flatMap((s) => s.requirements.map((r) => r.product_id)),
  );
  if (unsupported)
    throw issuesError("VALIDATION_FAILED", [
      { path: ["slots"], code: "NOT_ALLOWED", message: "该册无法交付产品 " + unsupported },
    ]);
  const structureRefusal = checkStructure(
    input.slots,
    { slotIds: new Set(slots.map((s) => s.id)), cells },
    await productStatusOf(tx, deps, gameId),
    ALBUM_LIMITS,
  );
  if (structureRefusal !== null)
    throw issuesError(structureRefusal.code, structureRefusal.issues, structureRefusal.detail);
  if (album.exporter === ASSET_PACK) {
    // Names and products of new or renamed slots are judged for delivery (ADR-0044 §7); the others keep what they were.
    const before = new Map(slots.map((s) => [s.id, s.name]));
    const changed = input.slots.map((s) => s.id === undefined || before.get(s.id) !== s.name);
    const issues = [
      ...deliverySlotNameIssues(
        input.slots.map((s, i) => ({ name: s.name, checked: changed[i] as boolean })),
        (i) => ["slots", i, "name"],
      ),
      ...deliveryProductIssues(
        requireGame(deps, gameId),
        input.slots.flatMap((s, i) =>
          bound?.contract_digest || changed[i] === true
            ? s.requirements.map((r, j) => ({
                name: s.name,
                product_id: r.product_id,
                path: ["slots", i, "requirements", j, "product_id"],
              }))
            : [],
        ),
        contract,
      ),
    ];
    if (issues.length > 0) throw issuesError("VALIDATION_FAILED", issues, "册位不能作为素材包交付");
  }
  const plan = reconcileStructure(requested, { slots, cells }, deps.newId);
  const leaving = plan.removed.filter((c) => c.item_id !== null);

  if (input.validateOnly) {
    const summaries = await deps.items.summaries(
      tx,
      gameId,
      leaving.map((c) => c.item_id as string),
    );
    return {
      kind: "CHECKED",
      removed: leaving.map((c, index) => ({
        slot_id: c.slot_id,
        cell_id: c.id,
        item: summaries[index] ?? { id: c.item_id as string, purged: true as const },
      })),
    };
  }

  await deps.store.writeStructure(tx, album.id, {
    slots: plan.slots,
    removedSlotIds: plan.removedSlotIds,
    clearedSpecSlotIds: plan.productChangedSlotIds.filter(
      (id) => !requested.some((s) => s.id === id && s.spec !== undefined),
    ),
    removedCellIds: plan.removed.map((c) => c.id),
    renumbered: plan.renumbered,
    added: plan.added,
  });
  const next = bound?.contract_digest
    ? contractManifest(
        gameId,
        bound.pack,
        bound.contract_digest,
        await deps.store.slots(tx, album.id),
        await deps.store.cells(tx, album.id),
      )
    : undefined;
  const written = await deps.store.update(tx, album.id, next ? { manifest_digest: next.digest } : {});
  const before = requirementsOf(cells);
  await deps.audit.record(tx, {
    object: albumRef(written),
    action: "ALBUM_SET_SLOTS",
    before: {
      revision: album.revision,
      slots: slots.map((s) => ({ id: s.id, name: s.name, requirements: before.get(s.id) ?? [], spec: s.spec })),
    },
    after: {
      revision: written.revision,
      slots: plan.slots.map((s, i) => ({
        id: s.id,
        name: s.name,
        requirements: input.slots[i]?.requirements ?? [],
        ...(s.spec === undefined ? {} : { spec: s.spec }),
      })),
      removed: leaving.map((c) => ({ slot_id: c.slot_id, cell_id: c.id, item_id: c.item_id })),
    },
  });
  return { kind: "WRITTEN", album: written };
}
