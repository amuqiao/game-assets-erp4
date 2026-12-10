// 一次尝试的会话层（B2-0002 §3、§5、§6）：在规则 `Attempt`（core）外面加阶段、车位号与「归还画面播到才生效」，
// 不参与锁定。规则上的判定与动作一律委托 `Attempt`；会话只按阶段与物理车位更严地拒绝，并产生呈现事件。
//
// - 车的阶段：column（停稳）→ moving（前移中）→ column；column →（发车）driving →（到达）docked →（满载、门合上）
//   departed。到达、离开、前移停稳、第六车位开放都是显式的归还调用；`settleAll()` 让全部归还立即生效（归还即时）。
// - 车位（B2-0002 §1，v2 无等待上限、不锁车位）：0–4 号开局开放；A2 在开放的空车位里选。可发 = 队首、停稳、
//   有开放的空车位。
// - 第六车位（道具，不计难度）：本次尝试开放 5 号车位。
// - 任选、重排（A4）、复活按 D2；复活只锁定、不发车。任选进入时只检查次数、不扣，选中后排车发出时才扣一次（B2-0002）；
//   取消或没有可选的车就退出，不扣。道具只动普通车（H4，R50）：任选只选普通车，且不选隧道遮挡区间内的车；
//   重排只在可动的普通车之间交换，车位不动——机制车与遮罩原位不动。
// - 机制（P2-1 至 P2-5）：结算核心认冰冻门槛与双车成组，会话只做阶段与车位占用、给出原因码（判定顺序：不在队首 →
//   未停稳 → 冰冻 → 双车 → 车位），并在「呈现」里把隐藏信息挡掉（`display`）：神秘车与被隧道遮住的位置 1 不给颜色与座位。
// - 卡住：画面静止、没有任何列可发且未胜。出路：任选有用、重排有用（D2 判定）、第六车位有用（多开一个车位后能动）；
//   复活按 D2。反应时间（180 tick）与呈现时间线在试玩器块。
//
// 画面静止时（没有车在动、没有待生效的归还）物理车位与规则车位一致，会话的判定与 `Attempt` 的相同。
import { ATTEMPT_DEFAULTS, Attempt, type AttemptConfig, type AttemptObserver, type CarView } from "../core/attempt.ts";
import { DOCKS } from "../core/limits.ts";
import { chooseDock, DOCK_SLOTS } from "../core/rules/algorithms.ts";
import type { CarSpec } from "../core/rules/board.ts";
import type { Route } from "../core/rules/core.ts";
import { tunnelCovers, tunnelNumber } from "../core/rules/mechanisms.ts";
import type { CueSink, RejectReason } from "./cues.ts";

export type Phase = "column" | "moving" | "driving" | "docked" | "departed";

export interface CarState {
  readonly id: string;
  /** 开局的车规格（含机制字段）：重建核心的车队时随车走；机制车不换位，普通车没有机制字段。 */
  readonly spec: CarSpec;
  readonly color: string;
  readonly seats: number;
  /** 所在列（规则状态，读自 `Attempt`）。 */
  readonly col: number;
  phase: Phase;
  dock: number | null;
  orderNo: number | null;
  /** 锁定给这辆车的豆子数（含已上车的；规则状态，读自 `Attempt`）。 */
  readonly locked: number;
}

export interface LockRecord {
  /** 本次尝试里的锁定序号（0 起）。 */
  readonly seq: number;
  readonly carId: string;
  readonly r: number;
  readonly c: number;
  /** 锁定当刻的 A1 路线（呈现用）。 */
  readonly route: Route;
  readonly unblocked: boolean;
}

export type Tool = "pick" | "shuffle" | "sixth";

export interface Inventory {
  readonly pick: number;
  readonly shuffle: number;
  /** 还没解锁的道具：不算出路，点了只给锁定反馈。 */
  readonly locked?: readonly Tool[];
}

/**
 * 会话可调的规则参数（`AttemptConfig` 的一部分）。车位数不在其中：试玩器的物理车位固定 `DOCK_SLOTS` 个（A2 的车位
 * 坐标按它算），开局开放 `DOCKS` 个。
 */
export type SessionConfig = Pick<AttemptConfig, "revealK" | "reviveLimit" | "reviveCars">;

/** D2 的默认值，取自 `ATTEMPT_DEFAULTS`（D2-11、D2-12）。 */
export const SESSION_DEFAULTS: SessionConfig = {
  revealK: ATTEMPT_DEFAULTS.revealK,
  reviveLimit: ATTEMPT_DEFAULTS.reviveLimit,
  reviveCars: ATTEMPT_DEFAULTS.reviveCars,
};

export type TapResult = "dispatched" | RejectReason;
export type { RejectReason };

/** 遮罩此刻的数字（盖住位置 1 的车时）；没有盖住为 null。 */
type TunnelMask = number | null;

export type ItemResult = "done" | "noTarget" | "needRefill" | "locked";

/** 会话需要的关卡部分。 */
export interface SessionLevel {
  readonly artwork: { readonly width: number; readonly height: number; readonly rows: readonly string[] };
  readonly columns: readonly (readonly CarSpec[])[];
  readonly levelSeed: string;
}

export class Session {
  readonly config: SessionConfig;
  /** 规则（core）：会话的规则状态全在这里。 */
  private attempt: Attempt;
  private cars = new Map<string, CarState>();
  docks: (string | null)[] = Array<string | null>(DOCK_SLOTS).fill(null);
  open: boolean[];
  sixthOpened = false;
  private sixthApplied = false;
  locks: LockRecord[] = [];
  order = 0;
  /**
   * 呈现事件的出口（B2-0018 §1 约定 2）：在状态变更处同步产生。只有 `Game` 的会话接上；克隆（试算）不接，所以试算不产生事件。
   */
  cueSink: CueSink | null = null;
  inventory: { pick: number; shuffle: number; locked: readonly Tool[] };

  constructor(level: SessionLevel, inventory: Inventory = { pick: 0, shuffle: 0 }, config = SESSION_DEFAULTS) {
    this.config = config;
    this.attempt = new Attempt(level, {
      docks: DOCKS,
      extraDocks: DOCK_SLOTS - DOCKS,
      revealK: config.revealK,
      reviveLimit: config.reviveLimit,
      reviveCars: config.reviveCars,
    });
    this.inventory = { pick: inventory.pick, shuffle: inventory.shuffle, locked: inventory.locked ?? [] };
    for (const id of this.attempt.carIds()) this.cars.set(id, this.carState(id, "column", null, null));
    this.open = Array.from({ length: DOCK_SLOTS }, (_, d) => d < DOCKS);
  }

  clone(): Session {
    const copy = Object.create(Session.prototype) as Session;
    Object.assign(copy, this);
    copy.attempt = this.attempt.clone();
    copy.cars = new Map([...this.cars].map(([id, c]) => [id, copy.carState(id, c.phase, c.dock, c.orderNo)]));
    copy.docks = [...this.docks];
    copy.open = [...this.open];
    copy.locks = [...this.locks];
    copy.inventory = { ...this.inventory };
    copy.cueSink = null;
    return copy;
  }

  // ---- 读 ------------------------------------------------------------------------------------------------------

  get levelSeed(): string {
    return this.attempt.levelSeed;
  }

  get n(): number {
    return this.attempt.n;
  }

  /** 每列当前队列（从队首往后，车 id）。只读。 */
  get columns(): readonly (readonly string[])[] {
    return this.attempt.columns;
  }

  /** 已发出的车数（双车计 2）。 */
  get dispatched(): number {
    return this.attempt.dispatched;
  }

  /** 被接受的发车动作数（双车一组算 1）：见证按它逐步对照。 */
  get dispatchSteps(): number {
    return this.attempt.dispatchSteps;
  }

  /** 最近一次被接受的发车动作发出的车（双车按列号升序）。 */
  get lastDispatched(): readonly string[] {
    return this.attempt.lastDispatched;
  }

  /** 最近一次被接受的发车动作是点队首（`column`）还是任选选中后排车（`pick`）。 */
  get lastVia(): "column" | "pick" {
    return this.attempt.lastVia;
  }

  get revivesUsed(): number {
    return this.attempt.revivesUsed;
  }

  get shufflesDone(): number {
    return this.attempt.shufflesDone;
  }

  get pickMode(): boolean {
    return this.attempt.pickMode;
  }

  car(id: string): CarState {
    const c = this.cars.get(id);
    if (c === undefined) throw new Error(`unknown car ${id}`);
    return c;
  }

  carIds(): string[] {
    return this.attempt.carIds();
  }

  freeSeats(id: string): number {
    return this.attempt.freeSeats(id);
  }

  /** 可用且空着的车位。 */
  freeDocks(): number[] {
    return this.docks.flatMap((car, d) => (this.open[d] === true && car === null ? [d] : []));
  }

  position(id: string): number | null {
    return this.attempt.position(id);
  }

  frontCar(col: number): string | null {
    return this.attempt.frontCar(col);
  }

  /** 等待车（停靠或驶入中、未坐满），按发车先后。 */
  waitingCars(): readonly string[] {
    return this.attempt.waitingCars();
  }

  /** 一辆车此刻呈现给玩家的样子（`Attempt.view`）。 */
  display(id: string): CarView {
    return this.attempt.view(id);
  }

  /** 玩家此刻看得见颜色与座位的车（隐藏、剪影与看不见的位置为 null）。 */
  view(id: string): { readonly color: string; readonly seats: number } | null {
    const v = this.display(id);
    return v.kind === "car" ? { color: v.color, seats: v.seats } : null;
  }

  /**
   * 列 col 的队首车能否此刻发出；能发返回 null，否则返回拒绝原因，顺序按 P2-5：不在队首 → 未停稳 → 冰冻 → 双车 → 车位。
   * 规则部分来自 `Attempt.refusal`；会话另加「未停稳」、同伴未停稳与物理车位。物理车位不比规则车位多，规则拒绝而物理
   * 不拒绝直接报错。
   */
  refusal(col: number): RejectReason | null {
    const id = this.frontCar(col);
    if (id === null) return "notFront";
    if (this.car(id).phase !== "column") return "notSettled";
    const rule = this.attempt.refusal(col);
    if (rule === "frozen" || rule === "partnerNotFront") return rule;
    const partnerCol = this.attempt.partnerColumn(col);
    if (partnerCol >= 0 && this.car(this.frontCar(partnerCol) as string).phase !== "column") return "partnerNotFront";
    if (this.freeDocks().length < (partnerCol >= 0 ? 2 : 1)) return "noDock";
    if (rule !== null) throw new Error(`column ${col}: the session and the attempt disagree (${rule})`);
    return null;
  }

  canDispatch(col: number): boolean {
    return this.refusal(col) === null;
  }

  /** 此刻可发的列（列号升序）。 */
  dispatchableColumns(): number[] {
    return Array.from({ length: this.n }, (_, col) => col).filter((col) => this.canDispatch(col));
  }

  anyDispatchable(): boolean {
    return this.dispatchableColumns().length > 0;
  }

  /** 任选模式里可选的后排车：规则上可选（`Attempt.pickable`）且停稳。 */
  isSelectableBack(id: string): boolean {
    return this.attempt.pickable(id) && this.car(id).phase === "column";
  }

  /** 后排车 `id` 被任选发出时的拒绝原因，能发为 null。 */
  pickRefusal(id: string): RejectReason | null {
    if (!this.isSelectableBack(id)) return "notFront";
    if (this.freeDocks().length === 0) return "noDock";
    return this.attempt.pickRefusal(id);
  }

  /** 任选有用：存在可选的后排车此刻可发（B2-0002 §2）。 */
  pickUseful(): boolean {
    return this.columns.some((column) => column.some((id) => this.pickRefusal(id) === null));
  }

  canAct(): boolean {
    return this.anyDispatchable() || this.pickUseful();
  }

  canShuffle(): boolean {
    for (const c of this.cars.values()) if (c.phase === "moving" || c.phase === "driving") return false;
    return this.attempt.shuffleUseful();
  }

  /** 画面静止（结算部分）：没有车在动、没有待生效的归还。豆子奔跑由呈现层另加。 */
  playbackStopped(): boolean {
    if (this.sixthOpened && !this.sixthApplied) return false;
    for (const c of this.cars.values()) {
      if (c.phase === "moving" || c.phase === "driving") return false;
      if (c.phase === "docked" && c.locked === c.seats) return false;
    }
    return true;
  }

  allBeadsLocked(): boolean {
    return this.attempt.allBeadsLocked();
  }

  isWin(): boolean {
    return this.allBeadsLocked() && [...this.cars.values()].every((c) => c.phase === "departed");
  }

  isStuck(): boolean {
    return this.playbackStopped() && !this.anyDispatchable() && !this.isWin();
  }

  isLocked(tool: Tool): boolean {
    return this.inventory.locked.includes(tool);
  }

  /** 第六车位有用：没开过，且多开一个车位后能动。 */
  sixthHelps(): boolean {
    if (this.sixthOpened) return false;
    const sim = this.clone();
    sim.sixthOpened = true;
    sim.completeSixth();
    return sim.canAct();
  }

  hasWayOut(): boolean {
    return (
      (!this.isLocked("pick") && this.pickUseful()) ||
      (!this.isLocked("shuffle") && this.canShuffle()) ||
      (!this.isLocked("sixth") && this.sixthHelps())
    );
  }

  /** 复活有用（D2）：还有次数、画面静止，且规则上复活有用（`Attempt.reviveUseful`）。 */
  canRevive(): boolean {
    if (this.attempt.revivesUsed >= this.config.reviveLimit || !this.playbackStopped()) return false;
    for (const id of this.waitingCars())
      if (this.car(id).phase !== "docked") throw new Error(`revive: car ${id} is not docked`);
    return this.attempt.reviveUseful();
  }

  // ---- 输入 ----------------------------------------------------------------------------------------------------

  /** 点车：任选模式里点可选后排车即任选发出；否则必须是队首且可发。被拒时局面与计数不变。 */
  tapCar(id: string): TapResult {
    const c = this.car(id);
    if (this.pickMode && this.isSelectableBack(id)) {
      const refusal = this.pickRefusal(id);
      if (refusal !== null) return refusal;
      // 任选在发出时扣一次；进入、取消与没有可选的车都不扣。
      this.inventory = { ...this.inventory, pick: this.inventory.pick - 1 };
      this.dispatch(id, [...(this.columns[c.col] as readonly string[])]);
      return "dispatched";
    }
    if (this.frontCar(c.col) !== id) return "notFront";
    const refusal = this.refusal(c.col);
    if (refusal !== null) return refusal;
    this.dispatch(id, [...(this.columns[c.col] as readonly string[])]);
    return "dispatched";
  }

  /** 进入任选：只检查有用与次数 > 0，不扣；选中后排车发出时才扣一次（B2-0002）。 */
  enterPickAny(): ItemResult {
    if (this.isLocked("pick")) return "locked";
    if (!this.pickUseful()) return "noTarget";
    if (this.inventory.pick === 0) return "needRefill";
    if (this.attempt.enterPick() !== "done") throw new Error("enterPickAny: the session and the attempt disagree");
    return "done";
  }

  /** 取消任选：回到进入前的局面，不扣。 */
  cancelPick(): void {
    this.attempt.cancelPick();
  }

  /** 任选模式里没有可选（且停稳）的车时退出。 */
  leavePickIfEmpty(): void {
    if (this.pickMode && !this.columns.some((column) => column.some((id) => this.isSelectableBack(id))))
      this.attempt.cancelPick();
  }

  /** A4 重排（D2-13，`Attempt.shuffle`）：换了位置的车前移到新位置。 */
  shuffle(): ItemResult {
    if (this.isLocked("shuffle")) return "locked";
    if (!this.canShuffle()) return "noTarget";
    if (this.inventory.shuffle === 0) return "needRefill";
    const result = this.attempt.shuffle();
    if (result === "noTarget") throw new Error("shuffle: the session and the attempt disagree");
    for (const id of result.moved) this.car(id).phase = "moving";
    this.inventory = { ...this.inventory, shuffle: this.inventory.shuffle - 1 };
    this.cueSink?.("shuffle.done", { moved: result.moved.length });
    return "done";
  }

  /** 认领第六车位；画面播完 `completeSixth()` 才开放。 */
  claimSixth(): ItemResult {
    if (this.isLocked("sixth")) return "locked";
    if (this.sixthOpened) return "noTarget";
    this.sixthOpened = true;
    this.cueSink?.("sixth.claimed", {});
    return "done";
  }

  revive(): boolean {
    if (!this.canRevive()) return false;
    const result = this.attempt.revive(undefined, { lock: (event, routeTo) => this.recordLock(event, routeTo) });
    if (result === null) throw new Error("revive: the session and the attempt disagree");
    this.cueSink?.("revive.applied", { carIds: [...result.revived] });
    return true;
  }

  // ---- 归还 ----------------------------------------------------------------------------------------------------

  settleColumn(col: number): void {
    let settled = false;
    for (const id of this.columns[col] as string[])
      if (this.car(id).phase === "moving") {
        this.car(id).phase = "column";
        settled = true;
      }
    if (settled) this.cueSink?.("column.settled", { col });
  }

  arrive(id: string): void {
    const c = this.car(id);
    if (c.phase !== "driving") throw new Error(`car ${id} is not driving`);
    c.phase = "docked";
    this.cueSink?.("car.arrived", { carId: id, dock: c.dock as number });
  }

  /** 门合上：满载的停靠车释放车位离开。 */
  depart(id: string): void {
    const c = this.car(id);
    if (c.phase !== "docked" || c.locked !== c.seats || c.dock === null) throw new Error(`car ${id} cannot depart`);
    this.docks[c.dock] = null;
    c.phase = "departed";
    this.cueSink?.("dock.released", { dock: c.dock, carId: id });
  }

  /** 第六车位的开放演出播完：5 号车位开放（规则上的车位数此刻才加）。 */
  completeSixth(): void {
    if (!this.sixthOpened || this.sixthApplied) return;
    this.open[DOCK_SLOTS - 1] = true;
    this.sixthApplied = true;
    if (this.attempt.openExtraDock() !== "done") throw new Error("completeSixth: the extra dock is already open");
    this.cueSink?.("sixth.opened", {});
  }

  /** 归还即时：全部待生效的归还现在生效。 */
  settleAll(): void {
    for (let col = 0; col < this.n; col++) this.settleColumn(col);
    for (const c of this.cars.values()) if (c.phase === "driving") this.arrive(c.id);
    for (const c of this.cars.values()) if (c.phase === "docked" && c.locked === c.seats) this.depart(c.id);
    this.completeSixth();
  }

  // ---- 内部 ----------------------------------------------------------------------------------------------------

  /** 车的样子：阶段、车位号与到站序号归会话，所在列与锁定数读规则。 */
  private carState(id: string, phase: Phase, dock: number | null, orderNo: number | null): CarState {
    const attempt = this.attempt;
    const rule = attempt.car(id);
    return {
      id,
      spec: rule.spec,
      color: rule.color,
      seats: rule.seats,
      get col() {
        return attempt.car(id).col;
      },
      get locked() {
        return attempt.car(id).locked;
      },
      phase,
      dock,
      orderNo,
    };
  }

  private recordLock(
    event: Parameters<NonNullable<AttemptObserver["lock"]>>[0],
    routeTo: (dock: number) => Route | null,
  ) {
    const route = routeTo(this.car(event.carId).dock as number);
    if (route === null) throw new Error(`locked bead at ${event.r},${event.c} has no route`);
    this.locks.push({ seq: event.seq, carId: event.carId, r: event.r, c: event.c, route, unblocked: event.unblocked });
  }

  /**
   * 发出 `id`（队首，或任选模式里的后排车）：规则上的发车由 `Attempt.tap` 做；会话在发车组确定后按 A2 选车位、计数，
   * 结算完让位置变小的车前移并产生 cue。`previous` 是发车前（任选挪动前）`id` 所在列的队列，用来判断谁的位置变小了。
   */
  private dispatch(id: string, previous: readonly string[]): void {
    const col = this.car(id).col;
    const before = this.columns.map((queue, k) => (k === col ? previous : [...queue]));
    const dispatchedBefore = this.dispatched;
    const ptrBefore = Array.from({ length: this.n }, (_, k) => this.attempt.sentCount(k));
    const masks = this.maskStates();
    const observer: AttemptObserver = {
      group: (group) => {
        for (const member of group) {
          const m = this.car(member);
          m.dock = chooseDock(m.col, this.n, this.freeDocks());
          this.docks[m.dock] = member;
          m.orderNo = ++this.order;
          m.phase = "driving";
        }
      },
      lock: (event, routeTo) => this.recordLock(event, routeTo),
      dispatched: (group) => {
        for (const member of group) {
          const was = before[this.car(member).col] as readonly string[];
          (this.columns[this.car(member).col] as readonly string[]).forEach((other, index) => {
            if (index < was.indexOf(other)) this.car(other).phase = "moving";
          });
        }
        if (this.cueSink !== null) this.dispatchCues(group, this.lastVia, dispatchedBefore, ptrBefore, masks);
      },
    };
    const outcome = this.attempt.tap(id, observer);
    if (typeof outcome === "string")
      throw new Error(`dispatch of ${id}: the session and the attempt disagree (${outcome})`);
  }

  /** 遮罩此刻的状态：盖住位置 1 的车时它的数字；没有遮罩或没盖住为 null。 */
  private maskStates(): TunnelMask[] {
    return this.columns.map((column, col) => {
      const tunnel = this.attempt.tunnel(col);
      const ptr = this.attempt.sentCount(col);
      if (tunnel === null || column.length < 2 || !tunnelCovers(tunnel.p, tunnel.t, ptr)) return null;
      return tunnelNumber(tunnel.p, tunnel.t, ptr);
    });
  }

  /**
   * 一次发车的 cue（B2-0018 §3，②段，按表序）：`tap.accepted`、`mystery.revealed`、`freeze.ticked`、`freeze.thawed`、
   * `tunnel.ticked`、`tunnel.opened`。只带玩家此刻看得见的信息：冰冻只对可见的车发。
   */
  private dispatchCues(
    group: readonly string[],
    via: "column" | "pick",
    dispatchedBefore: number,
    ptrBefore: readonly number[],
    masks: readonly TunnelMask[],
  ): void {
    const sink = this.cueSink as CueSink;
    sink("tap.accepted", {
      carIds: [...group],
      docks: group.map((member) => this.car(member).dock as number),
      via,
      dispatched: this.dispatched,
    });
    for (const member of group) {
      const c = this.car(member);
      if (c.spec.mystery === true) sink("mystery.revealed", { carId: member, color: c.color, seats: c.seats });
    }
    const by = this.dispatched - dispatchedBefore;
    const thawed: string[] = [];
    for (const [carId, c] of this.cars) {
      const frozen = c.spec.freeze ?? 0;
      const position = this.position(carId);
      if (frozen - dispatchedBefore <= 0 || position === null || this.display(carId).kind !== "car") continue;
      const left = Math.max(frozen - this.dispatched, 0);
      if (left > 0) sink("freeze.ticked", { carId, left, by });
      else thawed.push(carId);
    }
    for (const carId of thawed) sink("freeze.thawed", { carId, atFront: this.position(carId) === 0 });
    const after = this.maskStates();
    for (const member of group) {
      const col = this.car(member).col;
      if (masks[col] === null || masks[col] === undefined || this.attempt.sentCount(col) === ptrBefore[col]) continue;
      const left = after[col];
      if (left === null || left === undefined) sink("tunnel.opened", { col });
      else sink("tunnel.ticked", { col, left });
    }
  }
}
