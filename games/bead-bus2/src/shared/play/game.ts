// 一次尝试的 tick 循环（B2-0009 §2、§3，D2「结算与呈现」onTick 与状态图「一次尝试」）：会话 + 呈现时间线 + 状态机。
// 不碰 DOM、不读时钟：试玩器把真实时间换成整数 tick 后逐个调用 `step()`，输入用 `send()` 排队、在下一 tick 生效。
//
// onTick 的顺序（D2）：1 推进呈现、到期的归还生效 → 2 按到达先后处理输入（每个输入看到前一个处理后的局面）→
// 3 判定（任选无可选自动退出；胜；卡住 → 有出路或能复活进入反应时间，否则直接失败；反应时间里又能发车回到进行中）→
// 4 时钟（反应时间在道具演出期间停走；用完 → 能复活弹复活浮窗，否则失败）。
//
// 首版不做库存、广告、暂停浮窗、速度升级与 ×2（B2-0009 §3）：每次尝试固定给任选 2、重排 2、第六车位 1、复活 2；
// 切后台由试玩器停掉时钟（不推进 tick）。结局只由被接受的发车顺序决定（D2-47），与帧率无关。
import { mechanismOf } from "../rules/mechanisms.ts";
import { Presenter } from "./presenter.ts";
import { type RejectReason, Session, type SessionLevel } from "./session.ts";

/** 卡住后不提示的反应时间（D2-10，60 tps 下 3 秒）。 */
export const REACTION_TICKS = 180;

/** 每次尝试固定给的道具次数（B2-0009 §3）；复活次数是会话默认值（D2-11）。 */
export const PLAY_INVENTORY = { pick: 2, shuffle: 2 } as const;

export type GameState = "playing" | "pick" | "reaction" | "revive" | "won" | "failed";

export type GameTool = "pick" | "shuffle" | "sixth";

export type GameInput =
  | { readonly k: "tapCar"; readonly id: string }
  | { readonly k: "tool"; readonly tool: GameTool }
  | { readonly k: "revive" }
  | { readonly k: "giveUp" }
  | { readonly k: "restart" };

/** 点车被拒的原因：会话的拒绝原因，加上「看不见」（位置 ≥ 2 的剪影车）。 */
export type TapRefusal = RejectReason | "hidden";

/** 给玩家的「不行」反馈（文字由试玩器按原因写）。 */
export type Feedback =
  | { readonly kind: "rejected"; readonly reason: TapRefusal; readonly carId: string; readonly tick: number }
  | { readonly kind: "noTarget" | "used"; readonly tool: GameTool; readonly tick: number };

/** 报给宿主的事件（沿用 ERP3 的事件名与字段，B2-0009 §4）。 */
export type GameEvent =
  | {
      readonly name: "level_started";
      readonly data: { cars: number; columns: number; width: number; height: number; mechanisms: number };
    }
  /** 一次发车：双车一次发两辆，`car_ids` 按列号升序。 */
  | { readonly name: "car_dispatched"; readonly data: { car_ids: readonly string[]; dispatched: number; cars: number } }
  | {
      readonly name: "level_won" | "level_failed";
      readonly data: { dispatched: number; ticks: number; revives: number };
    }
  | { readonly name: "level_restarted"; readonly data?: undefined };

export class Game {
  readonly level: SessionLevel;
  session!: Session;
  presenter!: Presenter;
  state: GameState = "playing";
  reactionLeft = 0;
  feedback: Feedback | null = null;
  readonly cars: number;
  /** 带机制的车数（一辆车至多一个机制）。 */
  readonly mechanisms: number;
  private queue: GameInput[] = [];
  private events: GameEvent[] = [];

  constructor(level: SessionLevel) {
    this.level = level;
    this.cars = level.columns.reduce((sum, column) => sum + column.length, 0);
    this.mechanisms = level.columns.reduce(
      (sum, column) => sum + column.filter((c) => mechanismOf(c) !== null).length,
      0,
    );
    this.begin();
  }

  /** 已推进的 tick 数（本次尝试）。 */
  get tick(): number {
    return this.presenter.tick;
  }

  /** 排队一个输入，下一 tick 生效。 */
  send(input: GameInput): void {
    this.queue.push(input);
  }

  /** 还没处理的输入数。 */
  get pendingInputs(): number {
    return this.queue.length;
  }

  /** 取走自上次以来的事件。 */
  drainEvents(): GameEvent[] {
    const events = this.events;
    this.events = [];
    return events;
  }

  /** 推进一个 tick。 */
  step(): void {
    // 1. 呈现与归还（时钟判定表：这些状态下画面在播）
    if (this.state === "playing" || this.state === "pick" || this.state === "reaction" || this.state === "won")
      this.presenter.step();
    // 2. 输入，按到达先后
    const inputs = this.queue;
    this.queue = [];
    for (const input of inputs) this.handle(input);
    // 3. 判定
    const s = this.session;
    s.leavePickIfEmpty();
    if (this.state === "pick" && !s.pickMode) this.state = "playing";
    if (this.state === "playing" || this.state === "reaction") {
      if (s.isWin()) this.end("won");
      else if (this.state === "playing" && this.presenter.playbackStopped() && s.isStuck()) {
        if (s.hasWayOut() || s.canRevive()) {
          this.state = "reaction";
          this.reactionLeft = REACTION_TICKS;
        } else this.end("failed");
      } else if (this.state === "reaction" && s.anyDispatchable()) this.state = "playing";
    }
    // 4. 时钟
    if (this.state === "reaction" && this.presenter.tick >= this.presenter.itemAnimationUntil) {
      this.reactionLeft -= 1;
      if (this.reactionLeft <= 0) {
        if (s.canRevive()) this.state = "revive";
        else this.end("failed");
      }
    }
  }

  /** 点车此刻会不会被拒（命中区与置灰用；与 `tapCar` 同一判定）。 */
  tapRefusal(id: string): TapRefusal | null {
    const s = this.session;
    if (s.display(id).kind === "silhouette") return "hidden";
    if (s.pickMode && s.isSelectableBack(id)) return s.pickRefusal(id);
    const col = s.car(id).col;
    if (s.frontCar(col) !== id) return "notFront";
    return s.refusal(col);
  }

  /** 道具还剩几次（第六车位每次尝试一次）。 */
  toolsLeft(tool: GameTool): number {
    const s = this.session;
    if (tool === "sixth") return s.sixthOpened ? 0 : 1;
    return s.inventory[tool];
  }

  /** 本次尝试此刻的可用车位数（第六车位开放后 +1）。 */
  usableDocks(): number {
    return this.session.open.filter(Boolean).length;
  }

  private begin(): void {
    this.session = new Session(this.level, PLAY_INVENTORY);
    this.presenter = new Presenter(this.session, this.level.artwork);
    this.state = "playing";
    this.reactionLeft = 0;
    this.feedback = null;
    this.queue = [];
    const { width, height } = this.level.artwork;
    this.events.push({
      name: "level_started",
      data: { cars: this.cars, columns: this.level.columns.length, width, height, mechanisms: this.mechanisms },
    });
  }

  private end(state: "won" | "failed"): void {
    this.state = state;
    const s = this.session;
    this.events.push({
      name: state === "won" ? "level_won" : "level_failed",
      data: { dispatched: s.dispatched, ticks: this.presenter.tick, revives: s.revivesUsed },
    });
  }

  private handle(input: GameInput): void {
    if (input.k === "restart") {
      this.events.push({ name: "level_restarted" });
      this.begin();
      return;
    }
    switch (this.state) {
      case "revive":
        if (input.k === "revive" && this.session.revive()) {
          this.presenter.sync();
          this.state = "playing";
        } else if (input.k === "giveUp") this.end("failed");
        return;
      case "pick":
        if (input.k === "tapCar") this.tapCar(input.id);
        return;
      case "playing":
      case "reaction":
        if (input.k === "tapCar") this.tapCar(input.id);
        else if (input.k === "tool") this.useTool(input.tool);
        return;
      case "won":
      case "failed":
        return;
    }
  }

  private tapCar(id: string): void {
    const refusal = this.tapRefusal(id);
    if (refusal !== null) {
      this.feedback = { kind: "rejected", reason: refusal, carId: id, tick: this.presenter.tick };
      return;
    }
    const result = this.session.tapCar(id);
    if (result !== "dispatched") throw new Error(`game: car ${id} refused (${result}) after passing the same check`);
    this.feedback = null;
    this.presenter.sync();
    this.state = "playing";
    this.events.push({
      name: "car_dispatched",
      data: { car_ids: this.session.lastDispatched, dispatched: this.session.dispatched, cars: this.cars },
    });
  }

  private useTool(tool: GameTool): void {
    const s = this.session;
    const tick = this.presenter.tick;
    if (tool === "sixth") {
      if (s.sixthOpened) this.feedback = { kind: "used", tool, tick };
      // 反应时间里第六车位没用就不让领（D2 输入判定表）；进行中按玩家意愿领取。
      else if (this.state === "reaction" && !s.sixthHelps()) this.feedback = { kind: "noTarget", tool, tick };
      else {
        s.claimSixth();
        this.presenter.sync();
        this.feedback = null;
      }
      return;
    }
    const result = tool === "pick" ? s.enterPickAny() : s.shuffle();
    if (result === "noTarget") this.feedback = { kind: "noTarget", tool, tick };
    else if (result === "needRefill") this.feedback = { kind: "used", tool, tick };
    else if (result === "locked") throw new Error(`game: tool ${tool} is locked, but the player unlocks every tool`);
    else {
      this.feedback = null;
      if (tool === "pick") this.state = "pick";
      else {
        this.presenter.sync();
        this.presenter.markItemAnimation();
      }
    }
  }
}
