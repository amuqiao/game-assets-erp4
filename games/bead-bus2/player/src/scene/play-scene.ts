// 关卡试玩场景：画一局游戏，把点按换成输入。规则在会话里，tick 循环在 `Game` 里；场景只把真实帧长交给时钟、跑出
// 整数个 tick，把事件转给宿主，再画此刻的画面。
import Phaser from "phaser";
import { Game, type GameEvent, type Level } from "../../../src/shared/index.ts";
import { advance, type Clock, newClock } from "../clock.ts";
import { LOGICAL_SIZE } from "../layout.ts";
import { inputAt } from "../targets.ts";
import { Painter } from "./draw.ts";

export interface PlaySceneData {
  readonly level: Level;
  readonly onEvent: (event: GameEvent) => void;
}

export class PlayScene extends Phaser.Scene {
  /** 这一局（测试读它）。 */
  play!: Game;
  private onEvent!: (event: GameEvent) => void;
  private level!: Level;
  private painter!: Painter;
  private clock: Clock = newClock();
  private lastTime: number | null = null;

  constructor() {
    super("level-play");
  }

  init(data: PlaySceneData): void {
    this.level = data.level;
    this.onEvent = data.onEvent;
    this.play = new Game(data.level);
  }

  create(): void {
    this.cameras.main.setBackgroundColor("#ffffff");
    this.painter = new Painter(this, this.level, this.scale.width / LOGICAL_SIZE.width);
    this.input.on("pointerdown", (pointer: Phaser.Input.Pointer) => this.tapAt(pointer.x, pointer.y));
    this.flush();
    this.painter.draw(this.play);
  }

  /** 画布像素里的一次点按 → 一个输入（下一 tick 生效）。 */
  tapAt(x: number, y: number): void {
    const k = this.scale.width / LOGICAL_SIZE.width;
    const input = inputAt(this.play, x / k, y / k);
    if (input !== null) this.play.send(input);
  }

  override update(time: number): void {
    const frameMs = this.lastTime === null ? 0 : time - this.lastTime;
    this.lastTime = time;
    for (let n = advance(this.clock, frameMs); n > 0; n--) {
      this.play.step();
      this.flush();
    }
    this.painter.draw(this.play);
  }

  private flush(): void {
    for (const event of this.play.drainEvents()) this.onEvent(event);
    this.painter.observe(this.play.drainCues());
  }
}
