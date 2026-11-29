// The level-play scene: renders a `Session` and turns pointer taps into `session.tap`. It owns no rules and no clock
// logic; ticks come from the session, the scene only passes the real frame time in and animates what happened.
import Phaser from "phaser";
import type { FinalOutcome, StepEvent } from "../../../src/shared/index.ts";
import { columnAt, type Layout, layoutFor } from "../layout.ts";
import type { Session } from "../session.ts";
import { beadCenters, colorNumber, drawBoard, LABEL_CAPACITY, Labels } from "./board.ts";

export interface PlaySceneData {
  readonly session: Session;
  readonly onOutcome: (outcome: FinalOutcome) => void;
}

const BEAT_MS = 140;

function outcomeText(outcome: FinalOutcome): string {
  if (outcome.status === "won") return `通关！第 ${outcome.ticks} 刻\n点按再玩一次`;
  return `${outcome.reason === "overflow" ? "候场溢出了" : "时间到了"}\n点按重来`;
}

export class PlayScene extends Phaser.Scene {
  private session!: Session;
  private onOutcome!: (outcome: FinalOutcome) => void;
  private layout!: Layout;
  private centers: { x: number; y: number }[] = [];
  private graphics!: Phaser.GameObjects.Graphics;
  private labels!: Labels;
  private shade!: Phaser.GameObjects.Rectangle;
  private banner!: Phaser.GameObjects.Text;
  private lastTime: number | null = null;
  private reported = false;

  constructor() {
    super("level-play");
  }

  init(data: PlaySceneData): void {
    this.session = data.session;
    this.onOutcome = data.onOutcome;
  }

  create(): void {
    const { width, height } = this.scale;
    this.layout = layoutFor(this.session.level, width, height);
    this.centers = beadCenters(this.session.level.grid, this.layout);
    this.graphics = this.add.graphics();
    this.labels = new Labels(this, LABEL_CAPACITY);
    this.shade = this.add.rectangle(width / 2, height / 2, width, height, 0xffffff, 0.8).setDepth(10);
    this.banner = this.add
      .text(width / 2, height / 2, "", {
        fontFamily: "sans-serif",
        fontSize: `${width * 0.07}px`,
        color: "#1f2937",
        align: "center",
      })
      .setOrigin(0.5)
      .setDepth(11);
    this.cameras.main.setBackgroundColor("#ffffff");
    this.input.on("pointerdown", (pointer: Phaser.Input.Pointer) => this.tapAt(pointer.x, pointer.y));
    this.redraw();
    this.showBanner("点按开始");
  }

  /** The input mapping: a tap on a column is "dispatch that column's front car at the next tick". */
  tapAt(x: number, y: number): void {
    const session = this.session;
    if (session.outcome !== null) {
      session.restart();
      this.reported = false;
      this.lastTime = null;
      this.redraw();
      this.showBanner("点按开始");
      return;
    }
    if (!session.started) {
      session.start();
      this.shade.setVisible(false);
      this.banner.setVisible(false);
      return;
    }
    const column = columnAt(this.layout, x, y);
    if (column !== null) session.tap(column);
  }

  override update(time: number): void {
    const frameMs = this.lastTime === null ? 0 : time - this.lastTime;
    this.lastTime = time;
    const events = this.session.frame(frameMs);
    if (events.length > 0) {
      this.redraw();
      const bead = [...events].reverse().find((event) => event.bead !== null);
      if (bead !== undefined) this.fly(bead);
    }
    const outcome = this.session.outcome;
    if (outcome !== null && !this.reported) {
      this.reported = true;
      this.showBanner(outcomeText(outcome));
      this.onOutcome(outcome);
    }
  }

  private showBanner(text: string): void {
    this.banner.setText(text).setVisible(true);
    this.shade.setVisible(true);
  }

  private redraw(): void {
    drawBoard(this.graphics, this.labels, this.layout, this.centers, this.session.run);
  }

  /** The bead that just moved glides from its belt cell to where it ended up. */
  private fly(event: StepEvent): void {
    const run = this.session.run;
    const bead = event.bead;
    if (bead === null || bead.from !== "conveyor") return;
    const from = this.centers[run.next - 1];
    const boarded = run.dock.findIndex((car) => car.color === bead.color);
    const target = bead.boarded
      ? this.layout.dock[boarded < 0 ? Math.max(0, run.dock.length - 1) : boarded]
      : (this.layout.waiting[run.waiting.length - 1] ?? this.layout.overflow);
    if (from === undefined || target === undefined) return;
    const dot = this.add.circle(from.x, from.y, this.layout.cell * 0.4, colorNumber(bead.color)).setDepth(5);
    this.tweens.add({
      targets: dot,
      x: target.x + target.w / 2,
      y: target.y + target.h / 2,
      duration: BEAT_MS,
      onComplete: () => dot.destroy(),
    });
  }
}
