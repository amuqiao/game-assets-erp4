// Where everything sits on the canvas, as a pure function of the level and the canvas size (so taps and drawing agree,
// and both are testable without a renderer). Top to bottom: the conveyor (the artwork's beads in belt order), the
// waiting beads, the dock, the car columns. Sizes derive from the canvas width, so the 2x canvas of high-density
// screens (ADR-0029 §1) needs no other change.
import type { TestLevel } from "../../src/shared/index.ts";

/** Logical (CSS) size reported to the host; the canvas is drawn at `RENDER_SCALE` times this. */
export const LOGICAL_SIZE = { width: 480, height: 640 } as const;
export const RENDER_SCALE = 2;
export const CANVAS_SIZE = { width: LOGICAL_SIZE.width * RENDER_SCALE, height: LOGICAL_SIZE.height * RENDER_SCALE };

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface Layout {
  readonly width: number;
  readonly height: number;
  /** Side of one conveyor cell. */
  readonly cell: number;
  readonly conveyor: Rect;
  readonly waiting: readonly Rect[];
  /** Where the bead that makes the waiting beads overflow lands (the cell after the last waiting slot). */
  readonly overflow: Rect;
  readonly dock: readonly Rect[];
  /** The whole strip of each column: a tap anywhere in it dispatches that column's front car. */
  readonly columns: readonly Rect[];
  /** Where a column's front car sits (its "parking slot"); the rest stack behind it. */
  readonly heads: readonly Rect[];
}

const row = (count: number, area: Rect, gap: number): Rect[] => {
  const w = Math.min(area.h, (area.w - gap * (count - 1)) / count);
  const total = w * count + gap * (count - 1);
  const x0 = area.x + (area.w - total) / 2;
  return Array.from({ length: count }, (_, i) => ({ x: x0 + i * (w + gap), y: area.y + (area.h - w) / 2, w, h: w }));
};

export function layoutFor(level: TestLevel, width: number, height: number): Layout {
  const margin = width * 0.04;
  const inner = width - 2 * margin;
  const conveyorArea: Rect = { x: margin, y: margin, w: inner, h: height * 0.36 };
  const cell = Math.min(conveyorArea.w / level.width, conveyorArea.h / level.height);
  const conveyor: Rect = {
    x: conveyorArea.x + (conveyorArea.w - cell * level.width) / 2,
    y: conveyorArea.y,
    w: cell * level.width,
    h: cell * level.height,
  };
  const gap = width * 0.01;
  const waitingRow = row(level.waiting + 1, { x: margin, y: height * 0.42, w: inner, h: height * 0.07 }, gap);
  const waiting = waitingRow.slice(0, level.waiting);
  const overflow = waitingRow[level.waiting] as Rect;
  const dock = row(level.dock, { x: margin, y: height * 0.51, w: inner, h: height * 0.1 }, gap);
  const columnsTop = height * 0.64;
  const count = level.columns.length;
  const columnWidth = inner / count;
  const columns = Array.from(
    { length: count },
    (_, c): Rect => ({ x: margin + c * columnWidth, y: columnsTop, w: columnWidth, h: height - columnsTop }),
  );
  const heads = columns.map((column): Rect => {
    const side = Math.min(column.w * 0.8, height * 0.12);
    return { x: column.x + (column.w - side) / 2, y: column.y + margin, w: side, h: side };
  });
  return { width, height, cell, conveyor, waiting, overflow, dock, columns, heads };
}

/** The column under a point (canvas pixels), or null. This is the input mapping: a tap → "dispatch column c". */
export function columnAt(layout: Layout, x: number, y: number): number | null {
  const at = layout.columns.findIndex((r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h);
  return at < 0 ? null : at;
}
