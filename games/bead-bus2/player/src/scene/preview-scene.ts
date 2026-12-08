// 关卡预览场景（`level_preview`）：开局画面画出来后告诉宿主 `PREVIEW_DONE`（ADR-0029 §5），然后沿获胜见证自动演示、
// 通关后循环。不接输入。
import Phaser from "phaser";
import { Game, type Level } from "../../../src/shared/index.ts";
import { advance, type Clock, newClock } from "../clock.ts";
import { WitnessDemo } from "../demo.ts";
import { LOGICAL_SIZE } from "../layout.ts";
import { Painter } from "./draw.ts";

export interface PreviewSceneData {
  readonly level: Level;
  readonly onDrawn: () => void;
}

export class PreviewScene extends Phaser.Scene {
  /** 这一局（测试读它）。 */
  play!: Game;
  private level!: Level;
  private onDrawn!: () => void;
  private painter!: Painter;
  private demo!: WitnessDemo;
  private clock: Clock = newClock();
  private lastTime: number | null = null;

  constructor() {
    super("level-preview");
  }

  init(data: PreviewSceneData): void {
    this.level = data.level;
    this.onDrawn = data.onDrawn;
    this.play = new Game(data.level);
    this.demo = new WitnessDemo(data.level.witness);
  }

  create(): void {
    this.cameras.main.setBackgroundColor("#ffffff");
    this.painter = new Painter(this, this.level, this.scale.width / LOGICAL_SIZE.width);
    this.painter.draw(this.play);
    this.game.events.once(Phaser.Core.Events.POST_RENDER, this.onDrawn);
  }

  override update(time: number): void {
    const frameMs = this.lastTime === null ? 0 : time - this.lastTime;
    this.lastTime = time;
    for (let n = advance(this.clock, frameMs); n > 0; n--) {
      this.demo.before(this.play);
      this.play.step();
    }
    this.play.drainEvents();
    this.play.drainCues();
    this.painter.draw(this.play);
  }
}
