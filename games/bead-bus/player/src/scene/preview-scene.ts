// The level-preview scene: the level's starting board, drawn once. `onDrawn` runs after the first rendered frame, which
// is when the host may be told `PREVIEW_DONE` (ADR-0029 §5).
import Phaser from "phaser";
import type { TestLevel } from "../../../src/shared/index.ts";
import { createRun } from "../../../src/shared/index.ts";
import { layoutFor } from "../layout.ts";
import { beadCenters, drawBoard, LABEL_CAPACITY, Labels } from "./board.ts";

export interface PreviewSceneData {
  readonly level: TestLevel;
  readonly onDrawn: () => void;
}

export class PreviewScene extends Phaser.Scene {
  private level!: TestLevel;
  private onDrawn!: () => void;

  constructor() {
    super("level-preview");
  }

  init(data: PreviewSceneData): void {
    this.level = data.level;
    this.onDrawn = data.onDrawn;
  }

  create(): void {
    const layout = layoutFor(this.level, this.scale.width, this.scale.height);
    this.cameras.main.setBackgroundColor("#ffffff");
    drawBoard(
      this.add.graphics(),
      new Labels(this, LABEL_CAPACITY),
      layout,
      beadCenters(this.level.grid, layout),
      createRun(this.level),
    );
    this.game.events.once(Phaser.Core.Events.POST_RENDER, this.onDrawn);
  }
}
