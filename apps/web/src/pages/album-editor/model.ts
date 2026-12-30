// What the editor derives from the head and the cells (ADR-0026 §1, ADR-0031 §4): the cells grouped under their slots
// in album order, each slot's fill and its state (empty / partial / full — red / yellow / green). Pure functions over
// data already read; nothing here is a business judgement (that is `actions`).
import type { Album, Cell, Slot } from "../../api/queries/albums.ts";

/** A slot without cells (no requirements) is neither empty nor full: nothing to fill, shown grey. */
export type SlotStatus = "empty" | "partial" | "full" | "none" | "omitted";

export interface SlotRow {
  readonly slot: Slot;
  /** The slot's place in the album, from 0. */
  readonly index: number;
  readonly cells: readonly Cell[];
  readonly filled: number;
  readonly status: SlotStatus;
}

export const statusOf = (filled: number, total: number): SlotStatus =>
  total === 0 ? "none" : filled === 0 ? "empty" : filled === total ? "full" : "partial";

export const SLOT_STATUS_TITLE: Readonly<Record<SlotStatus, string>> = {
  empty: "空",
  partial: "部分",
  full: "满",
  omitted: "可选留空",
  none: "无格",
};

/** The slots in album order with their cells; a cell under a slot the head does not have is an error. */
export function slotRows(album: Album, cells: readonly Cell[], optional: ReadonlySet<string> = new Set()): SlotRow[] {
  const bySlot = new Map<string, Cell[]>(album.slots.map((slot) => [slot.id, []]));
  for (const cell of cells) {
    const list = bySlot.get(cell.slot_id);
    if (list === undefined) throw new Error(`cell ${cell.id} belongs to slot ${cell.slot_id}, which the album lacks`);
    list.push(cell);
  }
  return album.slots.map((slot, index) => {
    const list = bySlot.get(slot.id) ?? [];
    const filled = list.filter((cell) => cell.item !== null).length;
    const omitted = list.length === 1 && filled === 0 && optional.has(slot.name);
    return { slot, index, cells: list, filled, status: omitted ? "omitted" : statusOf(filled, list.length) };
  });
}

/** Where a cell is: its slot row and its place in that slot, from 0 (「第 N 格」 shows it from 1). */
export interface CellPlace {
  readonly row: SlotRow;
  readonly cell: Cell;
  readonly position: number;
}

export function findCell(rows: readonly SlotRow[], cellId: string | undefined): CellPlace | undefined {
  if (cellId === undefined) return undefined;
  for (const row of rows) {
    const position = row.cells.findIndex((cell) => cell.id === cellId);
    if (position >= 0) return { row, cell: row.cells[position] as Cell, position };
  }
  return undefined;
}
