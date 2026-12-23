// Ports of the albums module: the store infrastructure implements (SQL lives there only) and the rows it exchanges.
// Lock order (ADR-0026 §2): items (`items.lockAlive`) → the album row → its cells; the store's locking reads follow it.
import type { Tx } from "@erp4/platform";
import type { AlbumStateValue } from "../domain/rules.ts";
import type { CellState, SlotState } from "../domain/structure.ts";

export interface Archive {
  readonly format: string;
  readonly sha256: string;
  readonly size: number;
}
export interface Release {
  readonly review_digest: string;
  readonly rule_version: string;
  readonly archives: Archive[];
  readonly item_ids: string[];
  readonly published_at: Date;
}
/**
 * 归档对象台账（`albums.archives`，ADR-0026「正式发布与撤回」，顺序同 ADR-0018 §1）。登记在独立小事务里，先于写对象；
 * `claim` 与 `unreference` 在发布、撤回事务里先锁台账行再改状态；回收与它们靠行锁互斥。
 */
export interface ArchiveLedger {
  /** 新行或「无引用」的行记 `unreferenced_since = now()`；有引用的保持空。 */
  register(tx: Tx, sha256: string, sizeBytes: number): Promise<void>;
  /** 锁行并置空（登记修订时）；行已被回收则抛错。 */
  claim(tx: Tx, sha256s: readonly string[]): Promise<void>;
  /** 锁行后统计引用，再无修订引用的记 `unreferenced_since = now()`（撤回删除发布记录之后）。 */
  unreference(tx: Tx, sha256s: readonly string[]): Promise<void>;
  /** 锁住无引用满期的行（跳过被锁的），在锁内复核无引用，最多 `limit` 行。 */
  lockExpired(tx: Tx, cutoff: Date, limit: number): Promise<string[]>;
  remove(tx: Tx, sha256s: readonly string[]): Promise<void>;
}

export interface AlbumRecord {
  readonly content_version: number;
  readonly archives: Archive[];
  readonly id: string;
  readonly game_id: string;
  readonly name: string;
  /** The delivery exporter's format, fixed at creation (`zip` is the platform's). */
  readonly exporter: string;
  /** The slot manifest the album is bound to: its pack key and the digest of the last application; null: not bound. */
  readonly manifest: { readonly pack: string; readonly contract_digest?: string; readonly digest: string } | null;
  readonly state: AlbumStateValue;
  readonly revision: number;
  readonly published_at: Date | null;
  readonly created_at: Date;
  readonly updated_at: Date;
  readonly deleted_at: Date | null;
}

export type SlotStateValue = "ACTIVE" | "STALE";

/** A slot with its delivery fields (ADR-0042 §9): `spec` only a manifest application writes. */
export interface SlotRecord extends SlotState {
  readonly spec: Readonly<Record<string, unknown>> | null;
  readonly state: SlotStateValue;
  readonly title: string | null;
  readonly brief: string | null;
  /** ADR-0044 §4: which object the slot's item is for, the part name (or null) and the rotation number from 1. */
  readonly target: string;
  readonly part: string | null;
  readonly variant: number;
}

/** A slot to insert: the delivery fields default to none, ACTIVE, `target` = the name, no part, variant 1. */
export interface NewSlot {
  readonly id: string;
  readonly name: string;
  readonly position: number;
  readonly spec?: Readonly<Record<string, unknown>> | null;
  readonly title?: string | null;
  readonly brief?: string | null;
  readonly target?: string;
  readonly part?: string | null;
  readonly variant?: number;
}
export type CellRecord = CellState;

/** The fields one write changes; `revision` +1 and `updated_at` = now are always applied. */
export interface AlbumChange {
  readonly name?: string;
  readonly state?: AlbumStateValue;
  /** `true` sets now, `false` clears it. */
  readonly published?: boolean | Date;
  /** Soft deletion: sets `deleted_at` and a new deletion generation. */
  readonly deleted?: true;
  /** The digest of the manifest just applied. */
  readonly manifest_digest?: string;
}

/** The delivery fields one slot is overwritten with (A20). */
export interface SlotUpdate {
  readonly id: string;
  readonly name: string;
  readonly spec: Readonly<Record<string, unknown>> | null;
  readonly state: SlotStateValue;
  readonly title: string | null;
  readonly brief: string | null;
  readonly target: string;
  readonly part: string | null;
  readonly variant: number;
}

export interface NewAlbum {
  readonly id: string;
  readonly game_id: string;
  readonly name: string;
  readonly exporter: string;
  /** Binds the album to a slot manifest (only A20 creates bound albums). */
  readonly manifest?: { readonly pack: string; readonly contract_digest?: string; readonly digest: string };
  readonly slots: readonly (NewSlot & { readonly state?: SlotStateValue })[];
  readonly cells: readonly CellRecord[];
}

/** One album of a list page, with what the page computes for all its albums in batch. */
export interface AlbumListRecord extends AlbumRecord {
  readonly slot_count: number;
  readonly cell_count: number;
  readonly filled_count: number;
  /** The item of the first filled cell in album order. */
  readonly cover_item_id: string | null;
}

export interface AlbumListFilter {
  readonly ids?: readonly string[];
  readonly game_id: string;
  readonly states?: readonly AlbumStateValue[];
  readonly filled?: boolean;
  readonly q?: string;
  readonly created_from?: Date;
  readonly created_to?: Date;
  readonly updated_from?: Date;
  readonly updated_to?: Date;
}

export interface AlbumListPlan {
  readonly filter: AlbumListFilter;
  /** Fields with `-` for descending; the id breaks ties. */
  readonly sort: readonly string[];
  readonly offset: number;
  readonly limit: number;
}

export interface PlacementRecord {
  readonly album_id: string;
  readonly album_name: string;
  readonly album_state: AlbumStateValue;
  readonly slot_id: string;
  readonly slot_index: number;
  readonly cell_id: string;
  readonly item_id: string;
}

export interface AlbumStore {
  recordRelease(tx: Tx, album: AlbumRecord, release: Release): Promise<void>;
  /** 删除当前修订的发布记录（含它对件的保护）；归档台账由调用方随后处理。 */
  withdrawRelease(tx: Tx, album: AlbumRecord): Promise<void>;
  /**
   * Makes the caller's fresh transaction a consistent read-only snapshot (`REPEATABLE READ READ ONLY`): every later read
   * sees the same committed state. Must be the transaction's first statement (allocation and export executions).
   */
  snapshot(tx: Tx): Promise<void>;
  /** The album of the game, deleted ones included, without locking; malformed ids name none. */
  find(tx: Tx, gameId: string, albumId: string): Promise<AlbumRecord | undefined>;
  /**
   * Serialises manifest applications of one pack until the transaction ends (the first one creates the album, the next
   * ones find it), then the album bound to `(game, pack)` locked FOR UPDATE — deleted ones included, the pair is unique
   * over the whole table.
   */
  lockPack(tx: Tx, gameId: string, pack: string): Promise<AlbumRecord | undefined>;
  /** The album row locked FOR UPDATE (every multi-cell write and head write) or FOR SHARE (copy's source). */
  lock(tx: Tx, gameId: string, albumId: string, mode: "UPDATE" | "SHARE"): Promise<AlbumRecord | undefined>;
  /** Slots in order. */
  slots(tx: Tx, albumId: string): Promise<SlotRecord[]>;
  /** Every cell, in album order. */
  cells(tx: Tx, albumId: string): Promise<CellRecord[]>;
  /** The album's cells among `cellIds` locked FOR UPDATE (after the album row); malformed ids name none. */
  lockCells(tx: Tx, albumId: string, cellIds: readonly string[]): Promise<CellRecord[]>;
  insert(tx: Tx, album: NewAlbum): Promise<AlbumRecord>;
  /** Applies `change`, adds 1 to the revision and sets `updated_at`; returns the new row. */
  update(tx: Tx, albumId: string, change: AlbumChange): Promise<AlbumRecord>;
  /** Sets `updated_at` only (placements do not add to the revision). */
  touch(tx: Tx, albumId: string): Promise<void>;
  /** Writes a reconciled structure; positions and ordinals are rewritten under the album row lock. */
  writeStructure(
    tx: Tx,
    albumId: string,
    plan: {
      readonly slots: readonly {
        readonly id: string;
        readonly name: string;
        readonly position: number;
        readonly isNew: boolean;
        readonly spec?: Readonly<Record<string, unknown>> | null;
      }[];
      readonly removedSlotIds: readonly string[];
      /** Kept slots whose spec goes (their products changed). */
      readonly clearedSpecSlotIds: readonly string[];
      readonly removedCellIds: readonly string[];
      readonly renumbered: readonly { readonly id: string; readonly ordinal: number }[];
      readonly added: readonly Omit<CellRecord, "item_id">[];
    },
  ): Promise<void>;
  /** A manifest application (A20): overwrites these slots' delivery fields (and names). */
  updateSlots(tx: Tx, albumId: string, slots: readonly SlotUpdate[]): Promise<void>;
  /** A manifest application: appends slots (state ACTIVE) and their cells. */
  addSlots(tx: Tx, albumId: string, slots: readonly NewSlot[], cells: readonly CellRecord[]): Promise<void>;
  /** A manifest application: removes cells (their items leave the album). */
  removeCells(tx: Tx, albumId: string, cellIds: readonly string[]): Promise<void>;
  /** Defers `cells_album_item` for the rest of the transaction, so swaps within one write pass. */
  deferItemUniqueness(tx: Tx): Promise<void>;
  setItems(tx: Tx, changes: readonly { readonly cell_id: string; readonly item_id: string | null }[]): Promise<void>;
  /**
   * Checks `cells_album_item` now (IMMEDIATE, in a savepoint): returns the items that sit in more than one cell of the
   * album after the writes (23505 caught and mapped), or none.
   */
  duplicatedItems(tx: Tx, albumId: string): Promise<ReadonlySet<string>>;
  /** Distinct items placed in the album (no lock). */
  itemIds(tx: Tx, albumId: string): Promise<string[]>;
  /** The game's albums that are not deleted: id, name, delivery exporter, state, and whether some slot has a spec. */
  configRows(
    tx: Tx,
    gameId: string,
  ): Promise<{ id: string; name: string; exporter: string; state: AlbumStateValue; has_spec: boolean }[]>;
  list(tx: Tx, plan: AlbumListPlan): Promise<{ rows: AlbumListRecord[]; total: number }>;
  /** Placements of an item in the game's albums that are not deleted, by album id. */
  placements(
    tx: Tx,
    gameId: string,
    itemId: string,
    page: { readonly offset: number; readonly limit: number },
  ): Promise<{ rows: PlacementRecord[]; total: number }>;
  /** Albums not deleted holding each of `itemIds` (plain read, no lock: ADR-0026 §2). */
  holders(tx: Tx, itemIds: readonly string[]): Promise<{ item_id: string; album_id: string; album_name: string }[]>;
}
