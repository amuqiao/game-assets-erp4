// 一次尝试的规则（B2-0002 §6）：玩家的全部动作（点车、任选、重排、开第六车位、复活）与全部判定（拒绝原因、卡住、道具
// 有没有用、能不能复活、胜负），不含时间与画面。等价于「每次动作后归还全部即时生效」的会话：车坐满立即离开、
// 车位立即释放（结算核心 `free = 车位数 − 等待车数`），没有车的阶段与车位号。
//
// 时间线（ERP4 试玩器的 `Session`、珠车 2 游戏）在它外面加阶段、车位号与「归还画面播到才生效」，并按物理车位更严地
// 拒绝；规则上的结论（锁定、结局、道具效果）一律以这里为准，不各写一份。道具的库存与解锁属于游戏的经济层，不在这里。
//
// 结算核心的状态只认「各列已发几辆」，任选与重排改变了队列，所以按「已发的车 + 当前队列」重建核心的车队（状态字节
// 不变）；开第六车位时以新的车位数重建核心。核心固定 `docks + extraDocks` 个等待车槽位，重建前后状态布局相同。
import { DOCKS } from "./limits.ts";
import { DOCK_SLOTS, fisherYates, shuffleSeed } from "./rules/algorithms.ts";
import { Board, type CarSpec, carId, Geometry } from "./rules/board.ts";
import { type Route, RuleCore } from "./rules/core.ts";
import { mechanismOf, tunnelCovers, tunnelNumber } from "./rules/mechanisms.ts";

/** 规则上的拒绝原因，判定顺序按 P2-5：不在队首 → 冰冻 → 双车 → 车位。时间线另有「未停稳」。 */
export type RuleRefusal = "notFront" | "frozen" | "partnerNotFront" | "noDock";

export interface AttemptConfig {
  /** 开局开放的车位数。 */
  readonly docks: number;
  /** 第六车位道具多开的车位数。 */
  readonly extraDocks: number;
  /** 任选模式露出位置 0..K−1。 */
  readonly revealK: number;
  /** 每次尝试的复活次数。 */
  readonly reviveLimit: number;
  /** 一次复活默认锁满的车数（按发车先后取前几辆）。 */
  readonly reviveCars: number;
}

/** D2 的默认值（D2-11、D2-12、D2-14）。 */
export const ATTEMPT_DEFAULTS: AttemptConfig = {
  docks: DOCKS,
  extraDocks: DOCK_SLOTS - DOCKS,
  revealK: 4,
  reviveLimit: 2,
  reviveCars: 3,
};

/** 遮罩（隧道）：载车起第 `p` 辆起遮 `t` 辆。 */
export interface Tunnel {
  readonly p: number;
  readonly t: number;
}

/** 一次尝试需要的关卡部分。 */
export interface AttemptLevel {
  readonly artwork: { readonly width: number; readonly height: number; readonly rows: readonly string[] };
  readonly columns: readonly (readonly CarSpec[])[];
  readonly levelSeed: string;
}

export interface AttemptCar {
  readonly id: string;
  /** 开局的车规格（含机制字段）：重建核心的车队时随车走；机制车不换位，普通车没有机制字段。 */
  readonly spec: CarSpec;
  readonly color: string;
  readonly seats: number;
  /** 所在列（重排会换列）。 */
  readonly col: number;
  /** 锁定给这辆车的豆子数（含已上车的）。 */
  readonly locked: number;
}

interface MutableCar {
  readonly id: string;
  readonly spec: CarSpec;
  readonly color: string;
  readonly seats: number;
  col: number;
  locked: number;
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

/** 一次锁定：豆子 (r, c) 锁给 `carId`。 */
export interface LockEvent {
  /** 本次尝试里的锁定序号（0 起）。 */
  readonly seq: number;
  readonly carId: string;
  readonly r: number;
  readonly c: number;
  readonly unblocked: boolean;
}

/**
 * 动作的观察者（时间线用）：`group` 在发车组确定之后、锁定之前调用（时间线在这里给车分车位）；`lock` 在每次锁定时
 * 调用，`routeTo(dock)` 给出锁定当刻到该车位的 A1 路线，只在回调内有效（核心的临时区随后就变）；`dispatched` 在
 * 发车结算完、退出任选模式之前调用（此刻的可见性仍按发车当刻）。
 */
export interface AttemptObserver {
  group?(ids: readonly string[]): void;
  lock?(event: LockEvent, routeTo: (dock: number) => Route | null): void;
  dispatched?(group: readonly string[]): void;
}

export type TapOutcome = { readonly group: readonly string[]; readonly via: "column" | "pick" } | RuleRefusal;

export class Attempt {
  readonly config: AttemptConfig;
  readonly levelSeed: string;
  /** 列数。 */
  readonly n: number;
  private geometry: Geometry;
  private cars = new Map<string, MutableCar>();
  /** 每列当前队列（从队首往后，车 id）。只读。 */
  columns: string[][];
  /** 每列已发出的车（按发出先后）：重建核心车队时放在队列前面。 */
  private sent: string[][];
  /** 已发出的车数（双车计 2）。 */
  dispatched = 0;
  /** 被接受的发车动作数（双车一组算 1）：见证按它逐步对照。 */
  dispatchSteps = 0;
  /** 最近一次被接受的发车动作发出的车（双车按列号升序）。 */
  lastDispatched: readonly string[] = [];
  /** 最近一次被接受的发车动作是点队首（`column`）还是任选选中后排车（`pick`）。 */
  lastVia: "column" | "pick" = "column";
  revivesUsed = 0;
  shufflesDone = 0;
  pickMode = false;
  /** 第六车位已开放（规则上立即生效）。 */
  extraOpen = false;
  private lockCount = 0;
  private core: RuleCore;
  private state: Uint8Array;
  /** 结算核心的等待车序列对应的车 id（按发车先后）。 */
  private waiting: string[] = [];

  constructor(level: AttemptLevel, config: AttemptConfig = ATTEMPT_DEFAULTS) {
    this.config = config;
    this.levelSeed = level.levelSeed;
    this.n = level.columns.length;
    this.geometry = new Geometry(level.artwork.width, level.artwork.height, level.artwork.rows);
    level.columns.forEach((column, col) => {
      column.forEach((spec, index) => {
        const id = carId(col, index);
        this.cars.set(id, { id, spec, color: spec.color, seats: spec.seats, col, locked: 0 });
      });
    });
    this.columns = level.columns.map((column, col) => column.map((_, index) => carId(col, index)));
    this.sent = level.columns.map(() => []);
    this.core = this.buildCore();
    this.state = this.core.initial();
  }

  clone(): Attempt {
    const copy = Object.create(Attempt.prototype) as Attempt;
    Object.assign(copy, this);
    copy.cars = new Map([...this.cars].map(([id, c]) => [id, { ...c }]));
    copy.columns = this.columns.map((column) => [...column]);
    copy.sent = this.sent.map((column) => [...column]);
    copy.waiting = [...this.waiting];
    copy.state = this.state.slice();
    // 核心带临时区，不能两次尝试共用。
    copy.core = copy.buildCore();
    return copy;
  }

  // ---- 读 ------------------------------------------------------------------------------------------------------

  car(id: string): AttemptCar {
    return this.mutable(id);
  }

  carIds(): string[] {
    return [...this.cars.keys()];
  }

  freeSeats(id: string): number {
    const c = this.mutable(id);
    return c.seats - c.locked;
  }

  position(id: string): number | null {
    const index = (this.columns[this.mutable(id).col] as string[]).indexOf(id);
    return index < 0 ? null : index;
  }

  frontCar(col: number): string | null {
    return (this.columns[col] as string[])[0] ?? null;
  }

  /** 等待车（已发出、未坐满），按发车先后。 */
  waitingCars(): readonly string[] {
    return this.waiting;
  }

  /** 列 col 已发出的车数。 */
  sentCount(col: number): number {
    return (this.sent[col] as string[]).length;
  }

  /** 列 col 的遮罩（隧道），没有为 null。 */
  tunnel(col: number): Tunnel | null {
    return this.core.board.tunnels[col] ?? null;
  }

  /** 列 col 队首车的双车同伴所在列，不是双车为 −1。 */
  partnerColumn(col: number): number {
    return this.core.pairColAt(col, this.sentCount(col));
  }

  /** 规则上空着的车位数：开放的车位数 − 等待车数。 */
  freeDocks(): number {
    return this.core.docks - this.core.waitingCount(this.state, 0);
  }

  /** 结算核心的状态字节（规则向量与对拍用）。 */
  stateBytes(): Uint8Array {
    return this.state.slice();
  }

  /**
   * 一辆车此刻呈现给玩家的样子（P2-3）：位置露出范围外是剪影；神秘车在列中凡可见处都是问号；被隧道遮住的位置 1 只给
   * 本列的隧道数字；其余给颜色与座位，冰冻另给剩余数、双车另给链接。已发出的车（不在列中）一律揭晓。
   */
  view(id: string): CarView {
    const c = this.mutable(id);
    const p = this.position(id);
    if (p === null) return { kind: "car", color: c.color, seats: c.seats, freeze: 0, pair: null };
    if (!this.shown(p)) return SILHOUETTE;
    const ptr = this.sentCount(c.col);
    const tunnel = this.tunnel(c.col);
    // 遮罩盖住位置 1 的一切（数字是本列的），其余位置上的神秘车才显示问号。
    if (p === 1 && tunnel !== null && tunnelCovers(tunnel.p, tunnel.t, ptr))
      return { kind: "tunnel", number: tunnelNumber(tunnel.p, tunnel.t, ptr) };
    if (c.spec.mystery === true) return MYSTERY;
    const freeze = Math.max((c.spec.freeze ?? 0) - this.core.dispatched(this.state, 0), 0);
    return { kind: "car", color: c.color, seats: c.seats, freeze, pair: this.pairLink(c, ptr + p) };
  }

  // ---- 判定 ----------------------------------------------------------------------------------------------------

  /**
   * 列 col 的队首车规则上能否发出；能发返回 null，否则返回拒绝原因（P2-5：不在队首 → 冰冻 → 双车 → 车位）。门槛的数值
   * 与结算核心的 `canDispatch` 同源（核心的访问器），两者不一致直接报错。
   */
  refusal(col: number): RuleRefusal | null {
    if (this.frontCar(col) === null) return "notFront";
    const ptr = this.sentCount(col);
    const core = this.core;
    if (core.freezeAt(col, ptr) > core.dispatched(this.state, 0)) return "frozen";
    const partnerCol = core.pairColAt(col, ptr);
    if (
      partnerCol >= 0 &&
      (this.frontCar(partnerCol) === null || core.pointer(this.state, 0, partnerCol) !== core.pairIndexAt(col, ptr))
    )
      return "partnerNotFront";
    if (this.freeDocks() < (partnerCol >= 0 ? 2 : 1)) return "noDock";
    if (!core.canDispatch(this.state, 0, col)) throw new Error(`column ${col}: the attempt and the core disagree`);
    return null;
  }

  /** 规则上此刻可发的列（列号升序）。 */
  dispatchable(): number[] {
    return Array.from({ length: this.n }, (_, col) => col).filter((col) => this.refusal(col) === null);
  }

  /**
   * 任选可选的后排车（H4，R50）：位置 1..K−1、是普通车，且不在隧道的遮挡区间内。区间是载车起 T 辆（核心车队里的序号
   * [p, p + T)）：任选区间内的车会让区间外的车（可能带机制）滑进区间。
   */
  pickable(id: string): boolean {
    const p = this.position(id);
    const c = this.mutable(id);
    if (p === null || p < 1 || p >= this.config.revealK) return false;
    if (mechanismOf(c.spec) !== null) return false;
    const tunnel = this.tunnel(c.col);
    if (tunnel === null) return true;
    const index = this.sentCount(c.col) + p;
    return index < tunnel.p || index >= tunnel.p + tunnel.t;
  }

  /** 后排车 `id` 被任选发出时的拒绝原因，能发为 null。 */
  pickRefusal(id: string): RuleRefusal | null {
    if (!this.pickable(id)) return "notFront";
    const col = this.mutable(id).col;
    return this.coreWithFront(col, id).canDispatch(this.state, 0, col) ? null : "noDock";
  }

  /** 任选有用：存在可选的后排车此刻可发（B2-0002 §2）。 */
  pickUseful(): boolean {
    return this.columns.some((column) => column.some((id) => this.pickRefusal(id) === null));
  }

  /** 能动：有可发的列或任选有用。 */
  canAct(): boolean {
    return this.dispatchable().length > 0 || this.pickUseful();
  }

  /** 重排有用（D2）：有看得见的可动车位，换进别的种类的车能改变它。 */
  shuffleUseful(): boolean {
    const slots = this.movableSlots();
    return slots.some((x) => this.seen(x) && slots.some((y) => this.kind(y.id) !== this.kind(x.id)));
  }

  /** 第六车位有用：没开过，且多开车位后能动。 */
  extraDockUseful(): boolean {
    if (this.extraOpen || this.config.extraDocks === 0) return false;
    const sim = this.clone();
    sim.openExtraDock();
    return sim.canAct();
  }

  /**
   * 复活有用（D2）：还有次数、有等待车，按 `order`（默认前 `reviveCars` 辆）复活后能动或珠子已全部锁定。
   */
  reviveUseful(order: readonly number[] = this.defaultReviveOrder()): boolean {
    if (this.revivesUsed >= this.config.reviveLimit || this.waiting.length === 0) return false;
    const sim = this.clone();
    sim.applyRevive(order, undefined);
    return sim.canAct() || sim.allBeadsLocked();
  }

  allBeadsLocked(): boolean {
    return this.core.unlockedBeads(this.state, 0) === 0;
  }

  /** 胜：所有列发完且没有等待车。 */
  isWon(): boolean {
    return this.core.isWin(this.state, 0);
  }

  /** 卡住：没有可发的列且未胜（出路与复活另判）。 */
  isStuck(): boolean {
    return this.dispatchable().length === 0 && !this.isWon();
  }

  // ---- 动作 ----------------------------------------------------------------------------------------------------

  /** 点车：任选模式里点可选后排车即任选发出；否则必须是队首且可发。被拒时局面与计数不变。 */
  tap(id: string, observer?: AttemptObserver): TapOutcome {
    const c = this.mutable(id);
    if (this.pickMode && this.pickable(id)) {
      const refusal = this.pickRefusal(id);
      if (refusal !== null) return refusal;
      this.core = this.coreWithFront(c.col, id);
      this.columns[c.col] = [id, ...(this.columns[c.col] as string[]).filter((x) => x !== id)];
      const group = this.dispatch(id, "pick", observer);
      this.pickMode = false;
      return { group, via: "pick" };
    }
    if (this.frontCar(c.col) !== id) return "notFront";
    const refusal = this.refusal(c.col);
    if (refusal !== null) return refusal;
    const group = this.dispatch(id, "column", observer);
    this.pickMode = false;
    return { group, via: "column" };
  }

  /** 进入任选：任选无用时不进。 */
  enterPick(): "done" | "noTarget" {
    if (!this.pickUseful()) return "noTarget";
    this.pickMode = true;
    return "done";
  }

  /** 取消任选：回到进入前的局面。 */
  cancelPick(): void {
    if (!this.pickMode) throw new Error("cancelPick outside the pick mode");
    this.pickMode = false;
  }

  /** 任选模式里没有可选的车时退出；退出返回 true。 */
  leavePickIfEmpty(): boolean {
    if (!this.pickMode || this.columns.some((column) => column.some((id) => this.pickable(id)))) return false;
    this.pickMode = false;
    return true;
  }

  /**
   * A4 重排（D2-13）：可动的普通车按 (列, 位置) 收集，SplitMix64 洗牌（种子 `shuffleSeed(level_seed, 已重排次数)`）；看得见
   * 的位置没变时退为交换一对（H4，R50）。返回换了位置的车。
   */
  shuffle(): { readonly moved: readonly string[] } | "noTarget" {
    if (!this.shuffleUseful()) return "noTarget";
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
    const moved: string[] = [];
    slots.forEach((slot, i) => {
      const id = after[i] as string;
      (this.columns[slot.col] as string[])[slot.pos] = id;
      if (id !== before[i]) moved.push(id);
      this.mutable(id).col = slot.col;
    });
    this.shufflesDone += 1;
    this.core = this.buildCore();
    return { moved };
  }

  /** 开第六车位（规则上立即生效）。 */
  openExtraDock(): "done" | "noTarget" {
    if (this.extraOpen || this.config.extraDocks === 0) return "noTarget";
    this.extraOpen = true;
    this.core = this.buildCore();
    return "done";
  }

  /**
   * 复活（D2-11）：`order` 是要复活的等待车序号（严格升序，默认前 `reviveCars` 辆）；无用时不复活，返回 null，否则返回
   * 本次锁到豆子的车。
   */
  revive(
    order: readonly number[] = this.defaultReviveOrder(),
    observer?: AttemptObserver,
  ): { readonly revived: readonly string[] } | null {
    if (!this.reviveUseful(order)) return null;
    const before = new Map(this.waiting.map((id) => [id, this.mutable(id).locked]));
    this.applyRevive(order, observer);
    return { revived: [...before].filter(([id, n]) => this.mutable(id).locked > n).map(([id]) => id) };
  }

  // ---- 内部 ----------------------------------------------------------------------------------------------------

  private mutable(id: string): MutableCar {
    const c = this.cars.get(id);
    if (c === undefined) throw new Error(`unknown car ${id}`);
    return c;
  }

  /** 队列位置 p 此刻露出给玩家（位置 0、1；任选模式下 0..K−1）。 */
  private shown(p: number): boolean {
    return p <= 1 || (this.pickMode && p < this.config.revealK);
  }

  private pairLink(c: MutableCar, index: number): PairLink | null {
    const partnerCol = this.core.pairColAt(c.col, index);
    if (partnerCol < 0) return null;
    const at = this.core.pairIndexAt(c.col, index) - this.sentCount(partnerCol);
    const partner = (this.columns[partnerCol] as string[])[at];
    if (partner === undefined) throw new Error(`pair partner of ${c.id} is not in column ${partnerCol}`);
    return { side: partnerCol < c.col ? "left" : "right", partner: this.shown(at) ? partner : null };
  }

  private kind(id: string): string {
    const c = this.mutable(id);
    return `${c.color}/${c.seats}`;
  }

  /** 重排的车位：列中的普通车，按 (列, 位置)；机制车不进来，所以原位不动，遮罩也不动。 */
  private movableSlots(): { id: string; col: number; pos: number }[] {
    return this.columns.flatMap((column, col) =>
      column.flatMap((id, pos) => (mechanismOf(this.mutable(id).spec) === null ? [{ id, col, pos }] : [])),
    );
  }

  /** 这个车位上的车玩家此刻看得见（位置 0、1 且没被遮）。 */
  private seen(slot: { col: number; pos: number }): boolean {
    return slot.pos <= 1 && !this.core.isHidden(this.state, 0, slot.col, slot.pos);
  }

  private defaultReviveOrder(): number[] {
    return this.waiting.slice(0, this.config.reviveCars).map((_, i) => i);
  }

  /** 按「已发的车 + 当前队列」建核心：已发数就是核心状态里的指针。 */
  private buildCore(columns: readonly (readonly string[])[] = this.columns): RuleCore {
    const specs = columns.map((queue, col) =>
      [...(this.sent[col] as string[]), ...queue].map((id) => this.mutable(id).spec),
    );
    const { docks, extraDocks } = this.config;
    return new RuleCore(new Board(this.geometry, specs), {
      docks: this.extraOpen ? docks + extraDocks : docks,
      slots: docks + extraDocks,
    });
  }

  /** 把后排车 `id` 挪到列首的核心（任选用）。 */
  private coreWithFront(col: number, id: string): RuleCore {
    const columns = this.columns.map((queue, k) => (k === col ? [id, ...queue.filter((x) => x !== id)] : queue));
    return this.buildCore(columns);
  }

  /**
   * 发出队首车 `id`（核心的列首必须就是它）：双车一次发两辆，按列号升序入等待车（与核心追加等待车的次序一致），两列
   * 各前移；再由结算核心锁定。返回发车组。
   */
  private dispatch(id: string, via: "column" | "pick", observer: AttemptObserver | undefined): readonly string[] {
    const col = this.mutable(id).col;
    if (this.frontCar(col) !== id) throw new Error(`car ${id} is not at the front of column ${col}`);
    const partnerCol = this.core.pairColAt(col, this.sentCount(col));
    const mate = partnerCol < 0 ? null : this.frontCar(partnerCol);
    if (partnerCol >= 0 && mate === null) throw new Error(`pair partner of ${id} is missing from column ${partnerCol}`);
    const group = mate === null ? [id] : partnerCol < col ? [mate, id] : [id, mate];
    observer?.group?.(group);
    for (const member of group) {
      const m = this.mutable(member);
      (this.columns[m.col] as string[]).shift();
      (this.sent[m.col] as string[]).push(member);
      this.dispatched += 1;
      this.waiting.push(member);
    }
    this.dispatchSteps += 1;
    this.lastDispatched = group;
    const next = new Uint8Array(this.core.width);
    const locks = this.core.dispatchInto(this.state, 0, col, next, 0, this.sink(observer));
    if (locks < 0) throw new Error(`dispatch of ${id} was refused by the settlement core`);
    this.state = next;
    this.waiting = this.waiting.filter((x) => this.freeSeats(x) > 0);
    this.lastVia = via;
    observer?.dispatched?.(group);
    return group;
  }

  private applyRevive(order: readonly number[], observer: AttemptObserver | undefined): void {
    this.state = this.core.revive(this.state, order, this.sink(observer)).state;
    this.waiting = this.waiting.filter((x) => this.freeSeats(x) > 0);
    this.revivesUsed += 1;
  }

  private sink(observer: AttemptObserver | undefined) {
    const core = this.core;
    const W = this.geometry.width;
    return {
      lock: (slot: number, cell: number, unblocked: boolean): void => {
        const id = this.waiting[slot];
        if (id === undefined) throw new Error(`lock for unknown waiting slot ${slot}`);
        this.mutable(id).locked += 1;
        const event: LockEvent = { seq: this.lockCount++, carId: id, r: Math.floor(cell / W), c: cell % W, unblocked };
        observer?.lock?.(event, (dock) => core.route(cell, dock, unblocked));
      },
    };
  }
}
