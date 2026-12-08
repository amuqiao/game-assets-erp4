// 学习版场景（`level_learn`，B2-0018 §8）：灰盒画面 + 学习版方案与版面。规则在会话里，tick 循环在 `Game` 里；场景
// 把真实帧长交给时钟、跑出整数个 tick（×2 时每个 tick 跑两步），把事件转给宿主、cue 转给动画槽与音效，再画此刻的画面。
import Phaser from "phaser";
import {
  type Cue,
  Game,
  type GameEvent,
  LEARN_LAYOUT,
  LEARN_PLAN,
  LEARN_THEME,
  type Level,
} from "../../../src/shared/index.ts";
import { advance, type Clock, newClock } from "../clock.ts";
import { LOGICAL_SIZE } from "../layout.ts";
import { Fx } from "./fx.ts";
import { learnInputAt } from "./hit.ts";
import { LearnPainter } from "./painter.ts";
import { CUE_SLOTS } from "./slots.ts";
import { ViewInfo } from "./view-info.ts";

export interface LearnSceneData {
  readonly level: Level;
  readonly onEvent: (event: GameEvent) => void;
  /** 每步产生的 cue（音效）。 */
  readonly onCues: (cues: readonly Cue[]) => void;
}

/** 这一帧要跑几步：×2 是每个 tick 多调用一次 `game.step()`（B2-0018 §1 约定 8），cue 的 tick 不变。 */
export const stepsPerFrame = (ticks: number, fast: boolean): number => (fast ? ticks * 2 : ticks);

export class LearnScene extends Phaser.Scene {
  /** 这一局（测试读它）。 */
  play!: Game;
  fx!: Fx;
  readonly view = new ViewInfo();
  fast = false;
  private data0!: LearnSceneData;
  private painter!: LearnPainter;
  private clock: Clock = newClock();
  private lastTime: number | null = null;

  constructor() {
    super("level-learn");
  }

  init(data: LearnSceneData): void {
    this.data0 = data;
    this.play = new Game(data.level, { plan: LEARN_PLAN, layout: LEARN_LAYOUT });
    this.fx = new Fx(LEARN_THEME, CUE_SLOTS, { theme: LEARN_THEME, plan: LEARN_PLAN });
  }

  create(): void {
    this.cameras.main.setBackgroundColor(LEARN_THEME.colors.background);
    this.painter = new LearnPainter(
      this,
      this.data0.level,
      this.scale.width / LOGICAL_SIZE.width,
      LEARN_THEME,
      this.fx,
    );
    this.input.on("pointerdown", (pointer: Phaser.Input.Pointer) => this.tapAt(pointer.x, pointer.y));
    this.flush();
    this.paint();
  }

  /** 通关演出里「重新开始」是否已经出现。 */
  get winReady(): boolean {
    return this.fx.t("level.win", "title") === 1;
  }

  /** 画布像素里的一次点按 → 一个输入（下一 tick 生效）或「×2」开关。 */
  tapAt(x: number, y: number): void {
    const k = this.scale.width / LOGICAL_SIZE.width;
    const shiftY = this.play.layout.pickShift * this.fx.pickProgress();
    const action = learnInputAt(this.play, { shiftY, winReady: this.winReady }, x / k, y / k);
    if (action === null) return;
    if (action.k === "toggleFast") this.fast = !this.fast;
    else this.play.send(action);
  }

  override update(time: number): void {
    const frameMs = this.lastTime === null ? 0 : time - this.lastTime;
    this.lastTime = time;
    for (let n = stepsPerFrame(advance(this.clock, frameMs), this.fast); n > 0; n--) {
      this.play.step();
      this.fx.now += 1;
      this.flush();
    }
    this.paint();
  }

  private flush(): void {
    for (const event of this.play.drainEvents()) this.data0.onEvent(event);
    const cues = this.play.drainCues();
    for (const cue of cues) {
      this.fx.observe(cue);
      this.view.observe(cue, this.fx.now);
    }
    this.data0.onCues(cues);
  }

  private paint(): void {
    this.painter.draw(this.play, this.view, { fast: this.fast });
  }
}
