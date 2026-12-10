// 一次尝试的 tick 循环（B2-0009 §2、§3，D2「结算与呈现」onTick 与状态图「一次尝试」）：会话 + 呈现时间线 + 状态机。
// 不碰 DOM、不读时钟：试玩器把真实时间换成整数 tick 后逐个调用 `step()`，输入用 `send()` 排队、在下一 tick 生效。
//
// onTick 的顺序（D2）：1 推进呈现、到期的归还生效 → 2 按到达先后处理输入（每个输入看到前一个处理后的局面）→
// 3 判定（胜；卡住即失败；再接谓词边沿）。
//
// 每一步的呈现事件（cue，B2-0018）由会话、呈现时间线与本状态机在状态变更处同步产生，`drainCues()` 取走；宿主事件
// `GameEvent` 是 cue 的投影，同一步发出。时长与版面由注入的 `TimingPlan` 与 `StageLayout` 决定，默认取 B2-0009 的现值。
//
// 试玩器只为调关验关，不做道具、复活、反应时间、广告、暂停浮窗、速度升级与 ×2（B2-0009 §3、B2-0012）：道具与复活的
// 规则在游戏侧，ERP4 出关不用它们。切后台由试玩器停掉时钟（不推进 tick）。结局只由被接受的发车顺序决定（D2-47），与帧率和方案无关。
import { mechanismOf } from "../core/rules/mechanisms.ts";
import { CueEdges } from "./cue-edges.ts";
import { type Cue, CueLog, type CueSink, type RejectReason } from "./cues.ts";
import { Presenter } from "./presenter.ts";
import { Session, type SessionLevel } from "./session.ts";
import { DEFAULT_LAYOUT, type StageLayout } from "./stage.ts";
import { DEFAULT_PLAN, type TimingPlan } from "./timing.ts";

export type GameState = "playing" | "won" | "failed";

export type GameInput = { readonly k: "tapCar"; readonly id: string } | { readonly k: "restart" };

/** 点车被拒的原因：会话的拒绝原因，加上「看不见」（位置 ≥ 2 的剪影车）。 */
export type TapRefusal = RejectReason | "hidden";

/** 报给宿主的事件（沿用 ERP3 的事件名与字段，B2-0009 §4）；是 cue 的投影（B2-0018 §1 约定 9）。 */
export type GameEvent =
  | {
      readonly name: "level_started";
      readonly data: { cars: number; columns: number; width: number; height: number; mechanisms: number };
    }
  /** 一次发车：双车一次发两辆，`car_ids` 按列号升序。 */
  | { readonly name: "car_dispatched"; readonly data: { car_ids: readonly string[]; dispatched: number; cars: number } }
  | {
      readonly name: "level_won" | "level_failed";
      readonly data: { dispatched: number; ticks: number };
    }
  | { readonly name: "level_restarted"; readonly data?: undefined };

/** 构造选项：时长方案与舞台版面，缺省取默认。 */
export interface GameOptions {
  readonly plan?: TimingPlan;
  readonly layout?: StageLayout;
}

export class Game {
  readonly level: SessionLevel;
  readonly plan: TimingPlan;
  readonly layout: StageLayout;
  session!: Session;
  presenter!: Presenter;
  state: GameState = "playing";
  readonly cars: number;
  /** 带机制的车数（一辆车至多一个机制）。 */
  readonly mechanisms: number;
  private queue: GameInput[] = [];
  private events: GameEvent[] = [];
  private carOrder = new Map<string, number>();
  private readonly log: CueLog;
  private readonly edges = new CueEdges();
  private steps = 0;

  constructor(level: SessionLevel, options: GameOptions = {}) {
    this.level = level;
    this.plan = options.plan ?? DEFAULT_PLAN;
    this.layout = options.layout ?? DEFAULT_LAYOUT;
    this.cars = level.columns.reduce((sum, column) => sum + column.length, 0);
    this.mechanisms = level.columns.reduce(
      (sum, column) => sum + column.filter((c) => mechanismOf(c) !== null).length,
      0,
    );
    this.log = new CueLog(
      () => this.presenter.tick,
      (cue) => this.project(cue),
    );
    this.begin();
  }

  /** 已推进的 tick 数（本次尝试）。 */
  get tick(): number {
    return this.presenter.tick;
  }

  /** `Game` 生命周期内已推进的步数（只增不减；重新开始不归零）。输入记录 `{ step, input }` 里的 step 就是它加 1。 */
  get stepCount(): number {
    return this.steps;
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

  /** 取走自上次以来的 cue（B2-0018 §3）。 */
  drainCues(): Cue[] {
    return this.log.drain();
  }

  /** 推进一个 tick。 */
  step(): void {
    this.steps += 1;
    this.log.step = this.steps;
    // 1. 呈现与归还（时钟判定表：这些状态下画面在播）
    this.log.beginPresentation();
    if (this.state === "playing" || this.state === "won") this.presenter.step();
    this.log.endPresentation((carId) => this.carOrder.get(carId) as number);
    // 2. 输入，按到达先后
    const inputs = this.queue;
    this.queue = [];
    for (const input of inputs) this.handle(input);
    // 3. 判定
    const s = this.session;
    if (this.state === "playing") {
      if (s.isWin()) this.end("won");
      else if (this.presenter.playbackStopped() && s.isStuck()) this.end("failed");
    }
    this.edges.detect(s, this.log.sink);
  }

  /** 点车此刻会不会被拒（命中区与置灰用；与 `tapCar` 同一判定）。 */
  tapRefusal(id: string): TapRefusal | null {
    const s = this.session;
    if (s.display(id).kind === "silhouette") return "hidden";
    const col = s.car(id).col;
    if (s.frontCar(col) !== id) return "notFront";
    return s.refusal(col);
  }

  private emit: CueSink = (kind, fields) => this.log.sink(kind, fields);

  /** 宿主事件是 cue 的投影：同一步、产生 cue 的同时发出。 */
  private project(cue: Cue): void {
    switch (cue.kind) {
      case "level.started": {
        const { width, height } = this.level.artwork;
        this.events.push({
          name: "level_started",
          data: { cars: cue.cars, columns: cue.columns, width, height, mechanisms: this.mechanisms },
        });
        return;
      }
      case "tap.accepted":
        this.events.push({
          name: "car_dispatched",
          data: { car_ids: cue.carIds, dispatched: cue.dispatched, cars: this.cars },
        });
        return;
      case "level.won":
      case "level.failed":
        this.events.push({
          name: cue.kind === "level.won" ? "level_won" : "level_failed",
          data: { dispatched: cue.dispatched, ticks: cue.ticks },
        });
        return;
      case "level.restarted":
        this.events.push({ name: "level_restarted" });
        return;
      default:
        return;
    }
  }

  private begin(): void {
    this.session = new Session(this.level);
    this.session.cueSink = this.log.sink;
    this.presenter = new Presenter(this.session, this.level.artwork, this.plan, this.layout, this.log.sink);
    this.carOrder = new Map(this.session.carIds().map((id, index) => [id, index]));
    this.state = "playing";
    this.queue = [];
    this.edges.reset(this.session);
    this.emit("level.started", { cars: this.cars, columns: this.level.columns.length });
  }

  /** 已发辆数占总辆数的百分比（向下取整）。 */
  private progress(): number {
    return Math.floor((100 * this.session.dispatched) / this.cars);
  }

  private end(state: "won" | "failed"): void {
    this.state = state;
    const s = this.session;
    const summary = { dispatched: s.dispatched, ticks: this.presenter.tick };
    if (state === "won") this.emit("level.won", summary);
    else this.emit("level.failed", { ...summary, progress: this.progress() });
  }

  private handle(input: GameInput): void {
    if (input.k === "restart") {
      this.emit("level.restarted", {});
      this.log.attempt += 1;
      this.begin();
      return;
    }
    if (this.state === "playing") this.tapCar(input.id);
  }

  private tapCar(id: string): void {
    const s = this.session;
    const refusal = this.tapRefusal(id);
    if (refusal !== null) {
      // 剪影车与被遮的车玩家看不见：照样给拒绝反馈，但不带车 id（B2-0018 §1 约定 5）。
      const view = s.display(id);
      if (refusal === "hidden" || view.kind === "tunnel") {
        this.emit("tap.rejected", { reason: refusal });
        return;
      }
      const fields: { carId?: string; reason: RejectReason | "hidden"; left?: number; partnerId?: string } = {
        carId: id,
        reason: refusal,
      };
      if (view.kind === "car") {
        if (refusal === "frozen") fields.left = view.freeze;
        const partner = view.pair?.partner;
        if ((refusal === "partnerNotFront" || refusal === "noDock") && partner !== null && partner !== undefined)
          fields.partnerId = partner;
      }
      this.emit("tap.rejected", fields);
      return;
    }
    const result = s.tapCar(id);
    if (result !== "dispatched") throw new Error(`game: car ${id} refused (${result}) after passing the same check`);
    this.presenter.sync();
  }
}
