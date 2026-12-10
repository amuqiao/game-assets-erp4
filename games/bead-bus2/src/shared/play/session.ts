// 一次尝试的会话层（B2-0002 §3、§5）：在结算核心外面加阶段、车位占用与「归还画面播到才生效」，不参与锁定。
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
// 结算核心的状态只认「各列已发几辆」，任选与重排改变了队列，所以会话按「已发的车 + 当前队列」重建核心的车队
// （状态字节不变）；开第六车位时以新的车位数重建核心。会话的核心固定 6 个等待车槽位，重建前后状态布局相同。
import { DOCKS } from "../core/limits.ts";
import { chooseDock, DOCK_SLOTS, fisherYates, shuffleSeed } from "../core/rules/algorithms.ts";
import { Board, type CarSpec, carId, Geometry } from "../core/rules/board.ts";
import { type Route, RuleCore } from "../core/rules/core.ts";
import { mechanismOf, tunnelCovers, tunnelNumber } from "../core/rules/mechanisms.ts";
import type { CueSink, RejectReason } from "./cues.ts";

export type Phase = "column" | "moving" | "driving" | "docked" | "departed";

export interface CarState {
  readonly id: string;
  /** 开局的车规格（含机制字段）：重建核心的车队时随车走；机制车不换位，普通车没有机制字段。 */
  readonly spec: CarSpec;
  readonly color: string;
  readonly seats: number;
  col: number;
  phase: Phase;
  dock: number | null;
  orderNo: number | null;
  /** 锁定给这辆车的豆子数（含已上车的）。 */
  locked: number;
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

/** 双车的链接：同伴在左 / 右列；同伴也在玩家看得见的位置时给出它的 id（画链子用），否则为 null（不泄露它的位置）。 */
export interface PairLink {
  readonly side: "left" | "right";
  readonly partner: string | null;
}

/** 列中一辆车此刻呈现给玩家的样子：隐藏信息（神秘车、被遮的位置 1、剪影）不带颜色与座位。 */
export type CarView =
  | { readonly kind: "silhouette" }
  | { readonly kind: "mystery" }
  | { readonly kind: "tunnel"; readonly number: number }
  | {
      readonly kind: "car";
      readonly color: string;
      readonly seats: number;
      /** 冰冻剩余数，0 为没有冰冻（或已解冻）。 */
      readonly freeze: number;
      readonly pair: PairLink | null;
    };

const SILHOUETTE: CarView = { kind: "silhouette" };
const MYSTERY: CarView = { kind: "mystery" };

export type Tool = "pick" | "shuffle" | "sixth";

export interface Inventory {
  readonly pick: number;
  readonly shuffle: number;
  /** 还没解锁的道具：不算出路，点了只给锁定反馈。 */
  readonly locked?: readonly Tool[];
}

export interface SessionConfig {
  /** 任选模式露出位置 0..K−1。 */
  readonly revealK: number;
  /** 每次尝试的复活次数。 */
  readonly reviveLimit: number;
  /** 一次复活锁满的车数。 */
  readonly reviveCars: number;
}

/** D2 的默认值（D2-11、D2-12）。 */
export const SESSION_DEFAULTS: SessionConfig = { revealK: 4, reviveLimit: 2, reviveCars: 3 };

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
  readonly levelSeed: string;
  readonly n: number;
  private geometry: Geometry;
  private cars = new Map<string, CarState>();
  /** 每列当前队列（从队首往后，车 id）。 */
  columns: string[][];
  /** 每列已发出的车（按发出先后）：重建核心车队时放在队列前面。 */
  private sent: string[][];
  docks: (string | null)[] = Array<string | null>(DOCK_SLOTS).fill(null);
  open: boolean[];
  sixthOpened = false;
  private sixthApplied = false;
  locks: LockRecord[] = [];
  /** 已发出的车数（双车计 2）。 */
  dispatched = 0;
  /** 被接受的发车动作数（双车一组算 1）：见证按它逐步对照。 */
  dispatchSteps = 0;
  /** 最近一次被接受的发车动作发出的车（双车按列号升序）。 */
  lastDispatched: readonly string[] = [];
  order = 0;
  revivesUsed = 0;
  shufflesDone = 0;
  pickMode = false;
  /** 最近一次被接受的发车动作是点队首（`column`）还是任选选中后排车（`pick`）。 */
  lastVia: "column" | "pick" = "column";
  /**
   * 呈现事件的出口（B2-0018 §1 约定 2）：在状态变更处同步产生。只有 `Game` 的会话接上；克隆（试算）不接，所以试算不产生事件。
   */
  cueSink: CueSink | null = null;
  inventory: { pick: number; shuffle: number; locked: readonly Tool[] };
  private core: RuleCore;
  private state: Uint8Array;
  /** 结算核心的等待车序列对应的车 id（按发车先后）。 */
  private waiting: string[] = [];

  constructor(level: SessionLevel, inventory: Inventory = { pick: 0, shuffle: 0 }, config = SESSION_DEFAULTS) {
    this.config = config;
    this.levelSeed = level.levelSeed;
    this.n = level.columns.length;
    this.geometry = new Geometry(level.artwork.width, level.artwork.height, level.artwork.rows);
    this.inventory = { pick: inventory.pick, shuffle: inventory.shuffle, locked: inventory.locked ?? [] };
    level.columns.forEach((column, col) => {
      column.forEach((spec, index) => {
        const id = carId(col, index);
        this.cars.set(id, {
          id,
          spec,
          color: spec.color,
          seats: spec.seats,
          col,
          phase: "column",
          dock: null,
          orderNo: null,
          locked: 0,
        });
      });
    });
    this.columns = level.columns.map((column, col) => column.map((_, index) => carId(col, index)));
    this.sent = level.columns.map(() => []);
    this.open = Array.from({ length: DOCK_SLOTS }, (_, d) => d < DOCKS);
    this.core = this.buildCore();
    this.state = this.core.initial();
  }

  clone(): Session {
    const copy = Object.create(Session.prototype) as Session;
    Object.assign(copy, this);
    copy.cars = new Map([...this.cars].map(([id, c]) => [id, { ...c }]));
    copy.columns = this.columns.map((column) => [...column]);
    copy.sent = this.sent.map((column) => [...column]);
    copy.docks = [...this.docks];
    copy.open = [...this.open];
    copy.locks = [...this.locks];
    copy.inventory = { ...this.inventory };
    copy.waiting = [...this.waiting];
    copy.state = this.state.slice();
    copy.cueSink = null;
    // 核心带临时区，不能两个会话共用。
    copy.core = copy.buildCore();
    return copy;
  }

  // ---- 读 ------------------------------------------------------------------------------------------------------

  car(id: string): CarState {
    const c = this.cars.get(id);
    if (c === undefined) throw new Error(`unknown car ${id}`);
    return c;
  }

  carIds(): string[] {
    return [...this.cars.keys()];
  }

  freeSeats(id: string): number {
    const c = this.car(id);
    return c.seats - c.locked;
  }

  /** 可用且空着的车位。 */
  freeDocks(): number[] {
    return this.docks.flatMap((car, d) => (this.open[d] === true && car === null ? [d] : []));
  }

  position(id: string): number | null {
    const index = (this.columns[this.car(id).col] as string[]).indexOf(id);
    return index < 0 ? null : index;
  }

  frontCar(col: number): string | null {
    return (this.columns[col] as string[])[0] ?? null;
  }

  /** 等待车（停靠或驶入中、未坐满），按发车先后。 */
  waitingCars(): readonly string[] {
    return this.waiting;
  }

  /** 队列位置 p 此刻露出给玩家（位置 0、1；任选模式下 0..K−1）。 */
  private shown(p: number): boolean {
    return p <= 1 || (this.pickMode && p < this.config.revealK);
  }

  /**
   * 一辆车此刻呈现给玩家的样子（P2-3）：位置露出范围外是剪影；神秘车在列中凡可见处都是问号；被隧道遮住的位置 1 只给
   * 本列的隧道数字；其余给颜色与座位，冰冻另给剩余数、双车另给链接。已发出的车（不在列中）一律揭晓。
   */
  display(id: string): CarView {
    const c = this.car(id);
    const p = this.position(id);
    if (p === null) return { kind: "car", color: c.color, seats: c.seats, freeze: 0, pair: null };
    if (!this.shown(p)) return SILHOUETTE;
    const ptr = (this.sent[c.col] as string[]).length;
    const tunnel = this.core.board.tunnels[c.col];
    // 遮罩盖住位置 1 的一切（数字是本列的），其余位置上的神秘车才显示问号。
    if (p === 1 && tunnel !== null && tunnel !== undefined && tunnelCovers(tunnel.p, tunnel.t, ptr))
      return { kind: "tunnel", number: tunnelNumber(tunnel.p, tunnel.t, ptr) };
    if (c.spec.mystery === true) return MYSTERY;
    const freeze = Math.max((c.spec.freeze ?? 0) - this.core.dispatched(this.state, 0), 0);
    return { kind: "car", color: c.color, seats: c.seats, freeze, pair: this.pairLink(c, ptr + p) };
  }

  private pairLink(c: CarState, index: number): PairLink | null {
    const partnerCol = this.core.pairColAt(c.col, index);
    if (partnerCol < 0) return null;
    const at = this.core.pairIndexAt(c.col, index) - (this.sent[partnerCol] as string[]).length;
    const partner = (this.columns[partnerCol] as string[])[at];
    if (partner === undefined) throw new Error(`pair partner of ${c.id} is not in column ${partnerCol}`);
    return { side: partnerCol < c.col ? "left" : "right", partner: this.shown(at) ? partner : null };
  }

  /** 玩家此刻看得见颜色与座位的车（隐藏、剪影与看不见的位置为 null）。 */
  view(id: string): { readonly color: string; readonly seats: number } | null {
    const v = this.display(id);
    return v.kind === "car" ? { color: v.color, seats: v.seats } : null;
  }

  /**
   * 列 col 的队首车能否此刻发出；能发返回 null，否则返回拒绝原因，顺序按 P2-5：不在队首 → 未停稳 → 冰冻 → 双车 → 车位。
   * 门槛的数值与结算核心的 `canDispatch` 同源（核心的访问器），两者不一致直接报错。
   */
  refusal(col: number): RejectReason | null {
    const id = this.frontCar(col);
    if (id === null) return "notFront";
    if (this.car(id).phase !== "column") return "notSettled";
    const ptr = (this.sent[col] as string[]).length;
    const core = this.core;
    if (core.freezeAt(col, ptr) > core.dispatched(this.state, 0)) return "frozen";
    const partnerCol = core.pairColAt(col, ptr);
    if (partnerCol >= 0) {
      const mate = this.frontCar(partnerCol);
      if (
        mate === null ||
        core.pointer(this.state, 0, partnerCol) !== core.pairIndexAt(col, ptr) ||
        this.car(mate).phase !== "column"
      )
        return "partnerNotFront";
    }
    if (this.freeDocks().length < (partnerCol >= 0 ? 2 : 1)) return "noDock";
    if (!core.canDispatch(this.state, 0, col)) throw new Error(`column ${col}: the session and the core disagree`);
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

  /**
   * 任选模式里可选的后排车（H4，R50）：位置 1..K−1、停稳、是普通车，且不在隧道的遮挡区间内。区间是载车起 T 辆
   * （核心车队里的序号 [p, p + T)）：任选区间内的车会让区间外的车（可能带机制）滑进区间。
   */
  isSelectableBack(id: string): boolean {
    const p = this.position(id);
    const c = this.car(id);
    if (p === null || p < 1 || p >= this.config.revealK || c.phase !== "column") return false;
    if (mechanismOf(c.spec) !== null) return false;
    const tunnel = this.core.board.tunnels[c.col];
    if (tunnel === null || tunnel === undefined) return true;
    const index = (this.sent[c.col] as string[]).length + p;
    return index < tunnel.p || index >= tunnel.p + tunnel.t;
  }

  /** 后排车 `id` 被任选发出时的拒绝原因，能发为 null。 */
  pickRefusal(id: string): RejectReason | null {
    if (!this.isSelectableBack(id)) return "notFront";
    if (this.freeDocks().length === 0) return "noDock";
    const col = this.car(id).col;
    return this.coreWithFront(col, id).canDispatch(this.state, 0, col) ? null : "noDock";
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
    const slots = this.movableSlots();
    return slots.some((x) => this.seen(x) && slots.some((y) => this.kind(y.id) !== this.kind(x.id)));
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
    return this.core.unlockedBeads(this.state, 0) === 0;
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

  /** 复活有用（D2）：还有次数、画面静止、有停靠且有空座的车，复活并归还后能动或珠子已全部锁定。 */
  canRevive(): boolean {
    if (this.revivesUsed >= this.config.reviveLimit || !this.playbackStopped()) return false;
    if (this.waiting.length === 0) return false;
    const sim = this.clone();
    sim.applyRevive();
    sim.settleAll();
    return sim.canAct() || sim.allBeadsLocked();
  }

  // ---- 输入 ----------------------------------------------------------------------------------------------------

  /** 点车：任选模式里点可选后排车即任选发出；否则必须是队首且可发。被拒时局面与计数不变。 */
  tapCar(id: string): TapResult {
    const c = this.car(id);
    if (this.pickMode && this.isSelectableBack(id)) {
      const refusal = this.pickRefusal(id);
      if (refusal !== null) return refusal;
      const masks = this.maskStates();
      const previous = [...(this.columns[c.col] as string[])];
      this.core = this.coreWithFront(c.col, id);
      this.columns[c.col] = [id, ...previous.filter((x) => x !== id)];
      // 任选在发出时扣一次；进入、取消与没有可选的车都不扣。
      this.inventory = { ...this.inventory, pick: this.inventory.pick - 1 };
      this.dispatch(id, previous, "pick", masks);
      this.pickMode = false;
      return "dispatched";
    }
    if (this.frontCar(c.col) !== id) return "notFront";
    const refusal = this.refusal(c.col);
    if (refusal !== null) return refusal;
    this.dispatch(id, [...(this.columns[c.col] as string[])], "column", this.maskStates());
    this.pickMode = false;
    return "dispatched";
  }

  /** 进入任选：只检查有用与次数 > 0，不扣；选中后排车发出时才扣一次（B2-0002）。 */
  enterPickAny(): ItemResult {
    if (this.isLocked("pick")) return "locked";
    if (!this.pickUseful()) return "noTarget";
    if (this.inventory.pick === 0) return "needRefill";
    this.pickMode = true;
    return "done";
  }

  /** 取消任选：回到进入前的局面，不扣。 */
  cancelPick(): void {
    if (!this.pickMode) throw new Error("cancelPick outside the pick mode");
    this.pickMode = false;
  }

  /** 任选模式里没有可选的车时退出。 */
  leavePickIfEmpty(): void {
    if (this.pickMode && !this.columns.some((column) => column.some((id) => this.isSelectableBack(id))))
      this.pickMode = false;
  }

  /** A4 重排（D2-13）：可动的普通车按 (列, 位置) 收集，SplitMix64 洗牌；看得见的位置没变时退为交换一对（H4，R50）。 */
  shuffle(): ItemResult {
    if (this.isLocked("shuffle")) return "locked";
    if (!this.canShuffle()) return "noTarget";
    if (this.inventory.shuffle === 0) return "needRefill";
    const slots = this.movableSlots();
    const before = slots.map((s) => s.id);
    let after = fisherYates(before, shuffleSeed(BigInt(this.levelSeed), this.shufflesDone));
    if (slots.every((s, i) => !this.seen(s) || this.kind(after[i] as string) === this.kind(before[i] as string))) {
      after = [...before];
      const xi = slots.findIndex((s) => this.seen(s));
      const yi = before.findIndex((id) => this.kind(id) !== this.kind(before[xi] as string));
      const t = after[xi] as string;
      after[xi] = after[yi] as string;
      after[yi] = t;
    }
    let moved = 0;
    slots.forEach((slot, i) => {
      const id = after[i] as string;
      (this.columns[slot.col] as string[])[slot.pos] = id;
      const c = this.car(id);
      if (id !== before[i]) {
        c.phase = "moving";
        moved += 1;
      }
      c.col = slot.col;
    });
    this.inventory = { ...this.inventory, shuffle: this.inventory.shuffle - 1 };
    this.shufflesDone += 1;
    this.core = this.buildCore();
    this.cueSink?.("shuffle.done", { moved });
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
    const before = new Map(this.waiting.map((id) => [id, this.car(id).locked]));
    this.applyRevive();
    this.cueSink?.("revive.applied", {
      carIds: [...before].filter(([id, n]) => this.car(id).locked > n).map(([id]) => id),
    });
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

  /** 第六车位的开放演出播完：5 号车位开放。 */
  completeSixth(): void {
    if (!this.sixthOpened || this.sixthApplied) return;
    this.open[DOCK_SLOTS - 1] = true;
    this.sixthApplied = true;
    this.core = this.buildCore();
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

  private kind(id: string): string {
    const c = this.car(id);
    return `${c.color}/${c.seats}`;
  }

  /** 重排的车位：列中的普通车，按 (列, 位置)；机制车不进来，所以原位不动，遮罩也不动。 */
  private movableSlots(): { id: string; col: number; pos: number }[] {
    return this.columns.flatMap((column, col) =>
      column.flatMap((id, pos) => (mechanismOf(this.car(id).spec) === null ? [{ id, col, pos }] : [])),
    );
  }

  /** 这个车位上的车玩家此刻看得见（位置 0、1 且没被遮）。 */
  private seen(slot: { col: number; pos: number }): boolean {
    return slot.pos <= 1 && !this.core.isHidden(this.state, 0, slot.col, slot.pos);
  }

  private usableCount(): number {
    return this.open.filter(Boolean).length;
  }

  /** 按「已发的车 + 当前队列」建核心：已发数就是核心状态里的指针。 */
  private buildCore(columns: readonly (readonly string[])[] = this.columns): RuleCore {
    const specs = columns.map((queue, col) =>
      [...(this.sent[col] as string[]), ...queue].map((id) => this.car(id).spec),
    );
    return new RuleCore(new Board(this.geometry, specs), { docks: this.usableCount(), slots: DOCK_SLOTS });
  }

  /** 把后排车 `id` 挪到列首的核心（任选用）。 */
  private coreWithFront(col: number, id: string): RuleCore {
    const columns = this.columns.map((queue, k) => (k === col ? [id, ...queue.filter((x) => x !== id)] : queue));
    return this.buildCore(columns);
  }

  /**
   * 发出队首车 `id`（核心的列首必须就是它）：A2 选车位、计数、位置变小的车前移，再由结算核心锁定。双车一次发两辆：按列号
   * 升序各自选车位、入等待车（与核心追加等待车的次序一致），两列各前移。
   * `previous` 是发车前（任选挪动前）的队列，用来判断谁的位置变小了。
   */
  private dispatch(
    id: string,
    previous: readonly string[],
    via: "column" | "pick",
    masks: readonly TunnelMask[],
  ): void {
    const c = this.car(id);
    const col = c.col;
    if ((this.columns[col] as string[])[0] !== id) throw new Error(`car ${id} is not at the front of column ${col}`);
    const partnerCol = this.core.pairColAt(col, (this.sent[col] as string[]).length);
    const mate = partnerCol < 0 ? null : this.frontCar(partnerCol);
    if (partnerCol >= 0 && mate === null) throw new Error(`pair partner of ${id} is missing from column ${partnerCol}`);
    const group = mate === null ? [id] : partnerCol < col ? [mate, id] : [id, mate];
    const dispatchedBefore = this.dispatched;
    const ptrBefore = this.sent.map((sent) => sent.length);
    const before = new Map(group.map((member) => [member, member === id ? previous : [...this.columnOf(member)]]));
    for (const member of group) {
      const m = this.car(member);
      const queue = this.columns[m.col] as string[];
      m.dock = chooseDock(m.col, this.n, this.freeDocks());
      this.docks[m.dock] = member;
      m.orderNo = ++this.order;
      m.phase = "driving";
      this.dispatched += 1;
      queue.shift();
      (this.sent[m.col] as string[]).push(member);
      const was = before.get(member) as readonly string[];
      queue.forEach((other, index) => {
        if (index < was.indexOf(other)) this.car(other).phase = "moving";
      });
      this.waiting.push(member);
    }
    this.dispatchSteps += 1;
    this.lastDispatched = group;
    const next = new Uint8Array(this.core.width);
    const locks = this.core.dispatchInto(this.state, 0, col, next, 0, this.sink());
    if (locks < 0) throw new Error(`dispatch of ${id} was refused by the settlement core`);
    this.state = next;
    this.waiting = this.waiting.filter((x) => this.freeSeats(x) > 0);
    this.lastVia = via;
    if (this.cueSink !== null) this.dispatchCues(group, via, dispatchedBefore, ptrBefore, masks);
  }

  /** 遮罩此刻的状态：盖住位置 1 的车时它的数字；没有遮罩或没盖住为 null。 */
  private maskStates(): TunnelMask[] {
    return this.columns.map((column, col) => {
      const tunnel = this.core.board.tunnels[col];
      const ptr = (this.sent[col] as string[]).length;
      if (tunnel === null || tunnel === undefined || column.length < 2 || !tunnelCovers(tunnel.p, tunnel.t, ptr))
        return null;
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
      if (masks[col] === null || masks[col] === undefined || (this.sent[col] as string[]).length === ptrBefore[col])
        continue;
      const left = after[col];
      if (left === null || left === undefined) sink("tunnel.opened", { col });
      else sink("tunnel.ticked", { col, left });
    }
  }

  private columnOf(id: string): readonly string[] {
    return this.columns[this.car(id).col] as string[];
  }

  private applyRevive(): void {
    for (const id of this.waiting)
      if (this.car(id).phase !== "docked") throw new Error(`revive: car ${id} is not docked`);
    const order = this.waiting.slice(0, this.config.reviveCars).map((_, i) => i);
    this.state = this.core.revive(this.state, order, this.sink()).state;
    this.waiting = this.waiting.filter((x) => this.freeSeats(x) > 0);
    this.revivesUsed += 1;
  }

  private sink() {
    const core = this.core;
    const W = this.geometry.width;
    return {
      lock: (slot: number, cell: number, unblocked: boolean): void => {
        const id = this.waiting[slot];
        if (id === undefined) throw new Error(`lock for unknown waiting slot ${slot}`);
        const c = this.car(id);
        c.locked += 1;
        const route = core.route(cell, c.dock as number, unblocked);
        if (route === null) throw new Error(`locked bead at cell ${cell} has no route`);
        this.locks.push({ seq: this.locks.length, carId: id, r: Math.floor(cell / W), c: cell % W, route, unblocked });
      },
    };
  }
}
