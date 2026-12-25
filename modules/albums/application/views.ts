// Album representations (ADR-0040 §2.5): the head (A3, with ETag), the cells with the filling-dependent actions (A11),
// and list rows (A1). `actions` come from the same rule functions the use cases refuse with (ADR-0010).
import type { ActionState, ErrorRegistry, Tx } from "@erp4/platform";
import type { GameDeclaration } from "@erp4/sdk";
import type { Album, AlbumCells, AlbumRow, Cell } from "../contract/schemas.ts";
import {
  allocateRefusal,
  copyRefusal,
  deleteRefusal,
  editRefusal,
  exportRefusal,
  publishRefusal,
  type Refusal,
  withdrawRefusal,
} from "../domain/rules.ts";
import { orderCells, requirementsOf } from "../domain/structure.ts";
import { contractExportRefusal } from "./asset-pack.ts";
import { type AlbumsDeps, requireGame } from "./deps.ts";
import type { AlbumListRecord, AlbumRecord, CellRecord, SlotRecord } from "./ports.ts";
import { frozenRelease, releaseFormats } from "./release-formats.ts";
import { reviewAlbum } from "./review.ts";
import { publishChecks, slotConditions } from "./spec.ts";

export function actionState(errors: ErrorRegistry, refusal: Refusal | null): ActionState {
  if (refusal === null) return { allowed: true };
  const definition = errors.get(refusal.code);
  if (definition === undefined) throw new Error(`Action reason ${refusal.code} is not a registered error code`);
  return { allowed: false, reason_code: refusal.code, reason: refusal.reason ?? definition.title };
}

const factsOf = (album: AlbumRecord) => ({ state: album.state, deleted: album.deleted_at !== null });

export function albumView(
  errors: ErrorRegistry,
  game: GameDeclaration,
  album: AlbumRecord,
  slots: readonly SlotRecord[],
  cells: readonly CellRecord[],
): Album {
  const requirements = requirementsOf(cells);
  const facts = factsOf(album);
  return {
    id: album.id,
    name: album.name,
    exporter: album.exporter,
    manifest: album.manifest,
    state: album.state,
    revision: album.revision,
    release_formats: releaseFormats(game, album),
    archives: album.archives,
    slots: slots.map((s) => ({
      id: s.id,
      name: s.name,
      requirements: requirements.get(s.id) ?? [],
      spec: s.spec === null ? null : { ...s.spec },
      conditions: slotConditions(game, cells.find((c) => c.slot_id === s.id)?.product_id, s.spec),
      state: s.state,
      title: s.title,
      brief: s.brief,
      target: s.target,
      part: s.part,
      variant: s.variant,
    })),
    published_at: album.published_at?.toISOString() ?? null,
    created_at: album.created_at.toISOString(),
    deleted_at: album.deleted_at?.toISOString() ?? null,
    actions: {
      edit: actionState(errors, editRefusal(facts)),
      withdraw: actionState(errors, withdrawRefusal(facts) ?? frozenRelease(game, album)),
      allocate: actionState(errors, allocateRefusal(facts, cells.length)),
      copy: actionState(errors, copyRefusal(facts)),
      delete: actionState(errors, deleteRefusal(facts)),
    },
  };
}

/** The head as it is now in the transaction. */
export async function readAlbumView(tx: Tx, deps: Pick<AlbumsDeps, "store" | "registry">, album: AlbumRecord) {
  const [slots, cells] = [await deps.store.slots(tx, album.id), await deps.store.cells(tx, album.id)];
  return albumView(deps.registry.errors, requireGame(deps, album.game_id), album, slots, cells);
}

/** Cells with their items' summaries, in the given order. */
export async function cellViews(
  tx: Tx,
  deps: Pick<AlbumsDeps, "items">,
  gameId: string,
  cells: readonly CellRecord[],
): Promise<Cell[]> {
  const ids = [...new Set(cells.flatMap((c) => (c.item_id === null ? [] : [c.item_id])))];
  const summaries = new Map((await deps.items.summaries(tx, gameId, ids)).map((s) => [s.id, s]));
  return cells.map((c) => ({
    id: c.id,
    slot_id: c.slot_id,
    product_id: c.product_id,
    item: c.item_id === null ? null : (summaries.get(c.item_id) ?? { id: c.item_id, purged: true as const }),
  }));
}

export async function albumCellsView(tx: Tx, deps: AlbumsDeps, album: AlbumRecord): Promise<AlbumCells> {
  const [slots, cells] = [await deps.store.slots(tx, album.id), await deps.store.cells(tx, album.id)];
  const ordered = orderCells(slots, cells);
  const facts = factsOf(album);
  const checks = await publishChecks(tx, deps, album, slots, ordered);
  const review = await reviewAlbum(tx, deps, album);
  return {
    review_album: { notes: review.notes, name: album.name, slots: slots.map(({ id, name }) => ({ id, name })) },
    review_digest: review.digest,
    cells: await cellViews(tx, deps, album.game_id, ordered),
    actions: {
      publish: actionState(deps.registry.errors, publishRefusal(facts, ordered, checks)),
      export: actionState(
        deps.registry.errors,
        exportRefusal(facts) ??
          frozenRelease(requireGame(deps, album.game_id), album) ??
          (album.archives.length ? null : contractExportRefusal(requireGame(deps, album.game_id), album)),
      ),
    },
    problems: [
      ...checks.stale.map((s) => ({
        slot_index: s.slot_index,
        code: "SLOT_STALE" as const,
        message: `册位「${s.name}」已不在清单里`,
      })),
      ...checks.unmet.map((c) => ({
        slot_index: c.slot_index,
        cell_id: c.cell_id,
        code: "CELL_SPEC_MISMATCH" as const,
        message: `册位「${c.slot_name}」的格里的件不满足条件`,
      })),
      ...checks.unapproved.map((p) => ({ ...p, unapproved_item_ids: [...p.unapproved_item_ids] })),
      ...checks.delivery.map((p) => ({
        ...(p.slot_index === undefined ? {} : { slot_index: p.slot_index }),
        ...(p.cell_id === undefined ? {} : { cell_id: p.cell_id }),
        code: p.code,
        message: p.message,
      })),
    ],
  };
}

export function albumRowView(errors: ErrorRegistry, row: AlbumListRecord): AlbumRow {
  const facts = factsOf(row);
  return {
    id: row.id,
    name: row.name,
    state: row.state,
    revision: row.revision,
    slot_count: row.slot_count,
    fill: { cell_count: row.cell_count, filled_count: row.filled_count },
    cover: row.cover_item_id === null ? null : { item_id: row.cover_item_id },
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
    actions: {
      copy: actionState(errors, copyRefusal(facts)),
      delete: actionState(errors, deleteRefusal(facts)),
    },
  };
}
