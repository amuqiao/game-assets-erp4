// 一次尝试的规则（B2-0002 §6）：基础玩法的动作（点车）与判定（拒绝原因、可见性、卡住、胜负），不含时间与画面，也不含
// 道具。等价于「每次动作后归还全部即时生效」的会话：车坐满立即离开、车位立即释放（结算核心 `free = 车位数 − 等待车数`），
// 没有车的阶段与车位号。
//
// 道具（任选、重排、第六车位、复活）的规则在游戏侧（ERP4 出关不用道具）；这里只给它们要用的三个底层操作：`reorder`
// （按新顺序排列队列）、`setDocks`（改车位数）、`revive`（按指定的车锁满）。时间线（ERP4 试玩器的 `Session`、Pixel Bus
// 游戏）在外面加阶段、车位号与「归还画面播到才生效」，并按物理车位更严地拒绝；规则上的结论一律以这里为准。
//
// 结算核心的状态只认「各列已发几辆」，重排队列改变了车队，所以按「已发的车 + 当前队列」重建核心的车队（状态字节
// 不变）；改车位数时以新的车位数重建核心。核心固定 `slots` 个等待车槽位，重建前后状态布局相同。
import { DOCKS } from "./limits.ts";
import { DOCK_SLOTS } from "./rules/algorithms.ts";
import { Board, type CarSpec, carId, Geometry } from "./rules/board.ts";
import { type Route, RuleCore, VISIBLE_ROWS } from "./rules/core.ts";
import { tunnelCovers, tunnelNumber } from "./rules/mechanisms.ts";

/** 规则上的拒绝原因，判定顺序按 P2-5：不在队首 → 冰冻 → 双车 → 车位。时间线另有「未停稳」。 */
export type RuleRefusal = "notFront" | "frozen" | "partnerNotFront" | "noDock";

export interface AttemptConfig {
  /** 开局开放的车位数。 */
  readonly docks: number;
  /** 车位数的上限（等待车槽位数）：`setDocks` 不能超过它。 */
  readonly slots: number;
}

/** 默认：开局 5 个车位，最多 6 个（D2-14）。 */
export const ATTEMPT_DEFAULTS: AttemptConfig = { docks: DOCKS, slots: DOCK_SLOTS };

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
  /** 开局的车规格（含机制字段）：重新排列后重建核心的车队时随车走。 */
  readonly spec: CarSpec;
  readonly color: string;
  readonly seats: number;
  /** 所在列（`reorder` 会换列）。 */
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
 * 发车结算完时调用。
 */
export interface AttemptObserver {
  group?(ids: readonly string[]): void;
  lock?(event: LockEvent, routeTo: (dock: number) => Route | null): void;
  dispatched?(group: readonly string[]): void;
}

export type TapOutcome = { readonly group: readonly string[] } | RuleRefusal;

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
  private docks: number;
  private lockCount = 0;
  private core: RuleCore;
  private state: Uint8Array;
  /** 结算核心的等待车序列对应的车 id（按发车先后）。 */
  private waiting: string[] = [];

  constructor(level: AttemptLevel, config: AttemptConfig = ATTEMPT_DEFAULTS) {
    if (config.docks < 1 || config.docks > config.slots)
      throw new Error(`attempt: ${config.docks} docks out of 1..${config.slots}`);
    this.config = config;
    this.docks = config.docks;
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
   * 一辆车此刻呈现给玩家的样子（P2-3）：露出的排数 `rows` 之外是剪影；神秘车在列中凡可见处都是问号；被隧道遮住的位置 1 只给
   * 本列的隧道数字；其余给颜色与座位，冰冻另给剩余数、双车另给链接。已发出的车（不在列中）一律揭晓。
   */
  view(id: string, rows = VISIBLE_ROWS): CarView {
    const c = this.mutable(id);
    const p = this.position(id);
    if (p === null) return { kind: "car", color: c.color, seats: c.seats, freeze: 0, pair: null };
    if (p >= rows) return SILHOUETTE;
    const ptr = this.sentCount(c.col);
    const tunnel = this.tunnel(c.col);
    // 遮罩盖住位置 1 的一切（数字是本列的），其余位置上的神秘车才显示问号。
    if (p === 1 && tunnel !== null && tunnelCovers(tunnel.p, tunnel.t, ptr))
      return { kind: "tunnel", number: tunnelNumber(tunnel.p, tunnel.t, ptr) };
    if (c.spec.mystery === true) return MYSTERY;
    const freeze = Math.max((c.spec.freeze ?? 0) - this.core.dispatched(this.state, 0), 0);
    return { kind: "car", color: c.color, seats: c.seats, freeze, pair: this.pairLink(c, ptr + p, rows) };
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

  /** 列 col 第 `pos` 辆（0 = 队首）此刻对玩家隐藏颜色与座位（神秘车、被遮罩盖住的位置 1）。 */
  hidden(col: number, pos: number): boolean {
    return this.core.isHidden(this.state, 0, col, pos);
  }

  /** 车位数（开放的）。 */
  dockCount(): number {
    return this.docks;
  }

  allBeadsLocked(): boolean {
    return this.core.unlockedBeads(this.state, 0) === 0;
  }

  /** 胜：所有列发完且没有等待车。 */
  isWon(): boolean {
    return this.core.isWin(this.state, 0);
  }

  /** 卡住：没有可发的列且未胜（道具与复活能不能救由游戏另判）。 */
  isStuck(): boolean {
    return this.dispatchable().length === 0 && !this.isWon();
  }

  // ---- 动作 ----------------------------------------------------------------------------------------------------

  /** 点车：必须是队首且规则上可发。被拒时局面与计数不变。 */
  tap(id: string, observer?: AttemptObserver): TapOutcome {
    const col = this.mutable(id).col;
    if (this.frontCar(col) !== id) return "notFront";
    const refusal = this.refusal(col);
    if (refusal !== null) return refusal;
    return { group: this.dispatch(id, observer) };
  }

  /**
   * 按新顺序排列还在列里的车（道具用：任选把后排车提到队首、重排打乱）。`columns` 必须是现在各列的车换个位置：每列
   * 车数不变、车的集合不变；车换列时随之换列。结算核心按新车队重建，机制的合法性由它检查，不合法直接报错。
   */
  reorder(columns: readonly (readonly string[])[]): void {
    if (columns.length !== this.n) throw new Error(`reorder: ${columns.length} columns, expected ${this.n}`);
    const before = this.columns.flat().sort();
    const after = columns.flat().sort();
    if (
      columns.some((queue, col) => queue.length !== (this.columns[col] as string[]).length) ||
      before.join() !== after.join()
    )
      throw new Error("reorder: the new columns are not a rearrangement of the cars in the columns");
    this.columns = columns.map((queue) => [...queue]);
    this.columns.forEach((queue, col) => {
      for (const id of queue) this.mutable(id).col = col;
    });
    this.core = this.buildCore();
  }

  /** 改车位数（道具用：第六车位）；不超过 `config.slots`。 */
  setDocks(docks: number): void {
    if (!Number.isInteger(docks) || docks < 1 || docks > this.config.slots)
      throw new Error(`setDocks: ${docks} out of 1..${this.config.slots}`);
    this.docks = docks;
    this.core = this.buildCore();
  }

  /**
   * 复活锁定（D2-11）：`order` 是要复活的等待车序号（严格升序），这几辆不受阻挡锁满，再对全部等待车正常锁一遍；选中的
   * 车之间按发车先后抢珠子。次数、取哪几辆、有没有用由游戏定。返回本次锁到豆子的车。
   */
  revive(order: readonly number[], observer?: AttemptObserver): { readonly revived: readonly string[] } {
    const before = new Map(this.waiting.map((id) => [id, this.mutable(id).locked]));
    this.state = this.core.revive(this.state, order, this.sink(observer)).state;
    this.waiting = this.waiting.filter((x) => this.freeSeats(x) > 0);
    return { revived: [...before].filter(([id, n]) => this.mutable(id).locked > n).map(([id]) => id) };
  }

  // ---- 内部 ----------------------------------------------------------------------------------------------------

  private mutable(id: string): MutableCar {
    const c = this.cars.get(id);
    if (c === undefined) throw new Error(`unknown car ${id}`);
    return c;
  }

  private pairLink(c: MutableCar, index: number, rows: number): PairLink | null {
    const partnerCol = this.core.pairColAt(c.col, index);
    if (partnerCol < 0) return null;
    const at = this.core.pairIndexAt(c.col, index) - this.sentCount(partnerCol);
    const partner = (this.columns[partnerCol] as string[])[at];
    if (partner === undefined) throw new Error(`pair partner of ${c.id} is not in column ${partnerCol}`);
    return { side: partnerCol < c.col ? "left" : "right", partner: at < rows ? partner : null };
  }

  /** 按「已发的车 + 当前队列」建核心：已发数就是核心状态里的指针。 */
  private buildCore(): RuleCore {
    const specs = this.columns.map((queue, col) =>
      [...(this.sent[col] as string[]), ...queue].map((id) => this.mutable(id).spec),
    );
    return new RuleCore(new Board(this.geometry, specs), { docks: this.docks, slots: this.config.slots });
  }

  /**
   * 发出队首车 `id`（核心的列首必须就是它）：双车一次发两辆，按列号升序入等待车（与核心追加等待车的次序一致），两列
   * 各前移；再由结算核心锁定。返回发车组。
   */
  private dispatch(id: string, observer: AttemptObserver | undefined): readonly string[] {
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
    observer?.dispatched?.(group);
    return group;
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
