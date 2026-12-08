// 画布关卡页的场景底座（B2-0018 §8）：学习版与二创共用。规则在会话里，tick 循环在 `Game` 里；场景把真实帧长交给时钟、
// 跑出整数个 tick（×2 时每个 tick 跑两步），把事件转给宿主、cue 转给动画槽与音效，再画此刻的画面。形象（主题、方案、
// 版面、弹窗几何、画家）由各试玩器的 `SceneKit` 给，场景本身不认识任何形象。
import Phaser from "phaser";
import {
  type Cue,
  Game,
  type GameEvent,
  type Level,
  type StageLayout,
  type Theme,
  type TimingPlan,
} from "../../../src/shared/index.ts";
import { advance, type Clock, newClock } from "../clock.ts";
import { LOGICAL_SIZE } from "../layout.ts";
import type { CueTable } from "../learn/cue-table.ts";
import { Fx, type SlotCall, type SlotCtx } from "../learn/fx.ts";
import type { PopupRects } from "../learn/geometry.ts";
import { learnInputAt } from "../learn/hit.ts";
import { ViewInfo } from "../learn/view-info.ts";

export interface CueSceneData {
  readonly level: Level;
  readonly onEvent: (event: GameEvent) => void;
  /** 每步产生的 cue（音效）。 */
  readonly onCues: (cues: readonly Cue[]) => void;
}

/** 画面状态：×2 是否开着。 */
export interface PaintState {
  readonly fast: boolean;
}

export interface ScenePainter {
  draw(game: Game, view: ViewInfo, state: PaintState): void;
}

/** 一个试玩器的形象与参数。 */
export interface SceneKit {
  readonly key: string;
  readonly theme: Theme;
  readonly plan: TimingPlan;
  readonly layout: StageLayout;
  readonly slots: CueTable<SlotCall, SlotCtx>;
  readonly popups: PopupRects;
  makePainter(scene: Phaser.Scene, level: Level, k: number, fx: Fx): ScenePainter;
}

/** 这一帧要跑几步：×2 是每个 tick 多调用一次 `game.step()`（B2-0018 §1 约定 8），cue 的 tick 不变。 */
export const stepsPerFrame = (ticks: number, fast: boolean): number => (fast ? ticks * 2 : ticks);

export class CueScene extends Phaser.Scene {
  /** 这一局（测试读它）。 */
  play!: Game;
  fx!: Fx;
  readonly view = new ViewInfo();
  fast = false;
  private data0!: CueSceneData;
  private painter!: ScenePainter;
  private clock: Clock = newClock();
  private lastTime: number | null = null;
  private readonly kit: SceneKit;

  constructor(kit: SceneKit) {
    super(kit.key);
    this.kit = kit;
  }

  init(data: CueSceneData): void {
    this.data0 = data;
    const { theme, plan, layout, slots } = this.kit;
    this.play = new Game(data.level, { plan, layout });
    this.fx = new Fx(theme, slots, { theme, plan });
  }

  create(): void {
    this.cameras.main.setBackgroundColor(this.kit.theme.colors.background);
    this.painter = this.kit.makePainter(this, this.data0.level, this.scale.width / LOGICAL_SIZE.width, this.fx);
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
    const action = learnInputAt(this.play, { shiftY, winReady: this.winReady }, x / k, y / k, this.kit.popups);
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
