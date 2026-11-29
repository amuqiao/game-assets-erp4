// Drawing the board from a run's state: the conveyor, the waiting beads, the dock and the car columns. Pure drawing, no
// rules and no clock: the scenes call it whenever the state changed (play) or once (preview).
import type Phaser from "phaser";
import type { RunState } from "../../../src/shared/index.ts";
import { type Grid, PALETTE, type TestCar } from "../../../src/shared/index.ts";
import type { Layout, Rect } from "../layout.ts";

export const colorNumber = (color: number): number => {
  const [r, g, b] = (PALETTE[color - 1] ?? PALETTE[0])?.rgb ?? [0, 0, 0];
  return (r << 16) | (g << 8) | b;
};

const INK = 0x1f2937;
const FAINT = 0xd1d5db;
const SLOT = 0x9ca3af;

/** The cell centre of each bead in belt (row-major) order. */
export function beadCenters(grid: Grid, layout: Layout): { x: number; y: number }[] {
  const centers: { x: number; y: number }[] = [];
  grid.forEach((line, y) => {
    [...line].forEach((cell, x) => {
      if (cell !== ".")
        centers.push({
          x: layout.conveyor.x + (x + 0.5) * layout.cell,
          y: layout.conveyor.y + (y + 0.5) * layout.cell,
        });
    });
  });
  return centers;
}

/** A fixed set of Text objects reused between redraws (creating text per frame would churn canvases). */
export class Labels {
  private readonly texts: Phaser.GameObjects.Text[];
  private used = 0;

  constructor(scene: Phaser.Scene, capacity: number) {
    this.texts = Array.from({ length: capacity }, () =>
      scene.add.text(0, 0, "", { fontFamily: "sans-serif", color: "#ffffff" }).setOrigin(0.5).setVisible(false),
    );
  }

  begin(): void {
    this.used = 0;
  }

  put(x: number, y: number, text: string, size: number, color = "#ffffff"): void {
    const label = this.texts[this.used];
    if (label === undefined) throw new Error("board: more labels than the pool holds");
    this.used += 1;
    label.setPosition(x, y).setText(text).setColor(color).setFontSize(size).setVisible(true);
  }

  end(): void {
    for (let i = this.used; i < this.texts.length; i++) (this.texts[i] as Phaser.GameObjects.Text).setVisible(false);
  }
}

/** Texts one board needs at most: dock seats, column heads and column counts. */
export const LABEL_CAPACITY = 40;

function car(g: Phaser.GameObjects.Graphics, r: Rect, color: number): void {
  g.fillStyle(colorNumber(color), 1).fillRoundedRect(r.x, r.y, r.w, r.h, r.w * 0.18);
  g.lineStyle(Math.max(2, r.w * 0.04), INK, 0.35).strokeRoundedRect(r.x, r.y, r.w, r.h, r.w * 0.18);
}

function slots(g: Phaser.GameObjects.Graphics, rects: readonly Rect[]): void {
  g.lineStyle(2, SLOT, 1);
  for (const r of rects) g.strokeRoundedRect(r.x, r.y, r.w, r.h, r.w * 0.18);
}

export function drawBoard(
  g: Phaser.GameObjects.Graphics,
  labels: Labels,
  layout: Layout,
  centers: readonly { x: number; y: number }[],
  run: RunState,
): void {
  g.clear();
  labels.begin();
  // Conveyor: bead i is on the belt until it moves; the next one is ringed.
  const radius = layout.cell * 0.4;
  run.beads.forEach((color, i) => {
    const at = centers[i] as { x: number; y: number };
    if (i < run.next) g.fillStyle(FAINT, 0.5).fillCircle(at.x, at.y, radius * 0.5);
    else g.fillStyle(colorNumber(color), 1).fillCircle(at.x, at.y, radius);
  });
  const upcoming = centers[run.next];
  if (upcoming !== undefined)
    g.lineStyle(Math.max(2, layout.cell * 0.12), INK, 1).strokeCircle(upcoming.x, upcoming.y, radius * 1.2);

  // Waiting beads.
  slots(g, layout.waiting);
  run.waiting.forEach((color, i) => {
    const over = i >= layout.waiting.length;
    const r = over ? layout.overflow : (layout.waiting[i] as Rect);
    if (over) g.lineStyle(3, 0xcf1322, 1).strokeRoundedRect(r.x, r.y, r.w, r.h, r.w * 0.18);
    g.fillStyle(colorNumber(color), 1).fillCircle(r.x + r.w / 2, r.y + r.h / 2, r.w * 0.38);
  });

  // Dock.
  slots(g, layout.dock);
  run.dock.forEach((dockCar, i) => {
    const r = layout.dock[i] as Rect;
    car(g, r, dockCar.color);
    labels.put(r.x + r.w / 2, r.y + r.h / 2, String(dockCar.seats), r.w * 0.5);
  });

  // Columns: the front car in the parking slot, the others peeking out behind it.
  run.columns.forEach((cars: readonly TestCar[], c) => {
    const head = layout.heads[c] as Rect;
    const strip = layout.columns[c] as Rect;
    g.lineStyle(2, FAINT, 1).strokeRoundedRect(strip.x + 2, strip.y, strip.w - 4, strip.h - 2, 8);
    slots(g, [head]);
    const peek = head.h * 0.16;
    for (let behind = Math.min(cars.length - 1, 4); behind >= 1; behind--)
      car(
        g,
        { x: head.x, y: head.y + head.h + (behind - 1) * peek, w: head.w, h: head.h * 0.3 },
        (cars[behind] as TestCar).color,
      );
    const front = cars[0];
    if (front !== undefined) {
      car(g, head, front.color);
      labels.put(head.x + head.w / 2, head.y + head.h / 2, String(front.seats), head.w * 0.45);
    }
    labels.put(
      strip.x + strip.w / 2,
      strip.y + strip.h - layout.width * 0.04,
      `${cars.length}`,
      layout.width * 0.035,
      "#6b7280",
    );
  });
  labels.end();
}
