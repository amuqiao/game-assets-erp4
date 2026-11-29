// 一次尝试的会话层（B2-0002 §3、§5）：在结算核心外面加阶段、车位占用与「归还画面播到才生效」，不参与锁定。
//
// - 车的阶段：column（停稳）→ moving（前移中）→ column；column →（发车）driving →（到达）docked →（满载、门合上）
//   departed。到达、离开、前移停稳、第六车位开放都是显式的归还调用；`settleAll()` 让全部归还立即生效（归还即时）。
// - 等待上限（B2-0002 §5）：本关可用车位 N = 上限 + 1，在 0–4 号里保留离中心最近的 N 个（|2d − 4| 升序、同距取号小），
//   其余画成锁定；A2 只在可用车位里选。可发 = 队首、停稳、有可用的空车位，且结算核心立即结算后等待车 ≤ 上限
//   （会超上限的拒绝原因 `waitCap`）。
// - 第六车位（道具，不计难度）：本次尝试 N 与上限各 +1；开的是被锁定的车位里离中心最近的一个，没有时开 5 号。
// - 任选、重排（A4）、复活按 D2；任选与重排后的可发同样含上限；复活只锁定、不发车，不受上限影响。
// - 卡住：画面静止、没有任何列可发（会超上限的也算不可发）且未胜。出路：任选有用、重排有用（D2 判定）、第六车位有用
//   （以上限 + 1、N + 1 重算后能动）；复活按 D2。反应时间（180 tick）与呈现时间线在试玩器块。
//
// 结算核心的状态只认「各列已发几辆」，任选与重排改变了队列，所以会话按「已发的车 + 当前队列」重建核心的车队
// （状态字节不变）；开第六车位时以新上限重建核心。会话的核心固定 6 个等待车槽位，重建前后状态布局相同。
import { DOCKS } from "../limits.ts";
import { chooseDock, DOCK_SLOTS, fisherYates, shuffleSeed } from "../rules/algorithms.ts";
import { Board, type CarSpec, carId, Geometry } from "../rules/board.ts";
import { type Route, RuleCore } from "../rules/core.ts";

export type Phase = "column" | "moving" | "driving" | "docked" | "departed";

export interface CarState {
  readonly id: string;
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
/** 拒绝原因：不是队首（或不可选的后排车）、还没停稳、没有可用的空车位、发车后会超过等待上限。 */
export type RejectReason = "notFront" | "notSettled" | "noDock" | "waitCap";

export type ItemResult = "done" | "noTarget" | "needRefill" | "locked";

/** 会话需要的关卡部分。 */
export interface SessionLevel {
  readonly artwork: { readonly width: number; readonly height: number; readonly rows: readonly string[] };
  readonly columns: readonly (readonly CarSpec[])[];
  readonly levelSeed: string;
  readonly waitCapacity: number;
}

/** 本关可用车位：0–4 号里离中心最近的 `count` 个（|2d − 4| 升序、同距取号小），按号排序。 */
export function usableDocks(count: number): number[] {
  if (!Number.isSafeInteger(count) || count < 1 || count > DOCKS)
    throw new RangeError(`usable docks must be 1–${DOCKS}, got ${count}`);
  return byCentre([0, 1, 2, 3, 4])
    .slice(0, count)
    .sort((a, b) => a - b);
}

/** 第六车位道具开哪个车位：被锁定的 0–4 号里离中心最近的，没有时开 5 号。 */
export function sixthDock(open: readonly boolean[]): number {
  const locked = [0, 1, 2, 3, 4].filter((d) => !open[d]);
  return locked.length === 0 ? DOCK_SLOTS - 1 : (byCentre(locked)[0] as number);
}

const byCentre = (docks: readonly number[]): number[] =>
  [...docks].sort((a, b) => Math.abs(2 * a - 4) - Math.abs(2 * b - 4) || a - b);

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
  /** 本次尝试当前的等待上限（开第六车位后 +1）。 */
  waitCapacity: number;
  sixthOpened = false;
  private sixthApplied = false;
  locks: LockRecord[] = [];
  dispatched = 0;
  order = 0;
  revivesUsed = 0;
  shufflesDone = 0;
  pickMode = false;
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
    this.waitCapacity = level.waitCapacity;
    const usable = usableDocks(level.waitCapacity + 1);
    this.open = Array.from({ length: DOCK_SLOTS }, (_, d) => usable.includes(d));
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

  /** 玩家此刻看得见的车（位置 0、1；任选模式下 0..K−1），看不见为 null。 */
  view(id: string): { readonly color: string; readonly seats: number } | null {
    const c = this.car(id);
    const p = this.position(id);
    if (p !== null && !(p <= 1 || (this.pickMode && p < this.config.revealK))) return null;
    return { color: c.color, seats: c.seats };
  }

  /** 列 col 的队首车能否此刻发出；能发返回 null，否则返回拒绝原因。 */
  refusal(col: number): RejectReason | null {
    const id = this.frontCar(col);
    if (id === null) return "notFront";
    if (this.car(id).phase !== "column") return "notSettled";
    if (this.freeDocks().length === 0) return "noDock";
    return this.core.canDispatch(this.state, 0, col) ? null : "waitCap";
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

  /** 任选模式里可选的后排车：位置 1..K−1、停稳。 */
  isSelectableBack(id: string): boolean {
    const p = this.position(id);
    return p !== null && p >= 1 && p < this.config.revealK && this.car(id).phase === "column";
  }

  /** 后排车 `id` 被任选发出时的拒绝原因（含等待上限），能发为 null。 */
  pickRefusal(id: string): RejectReason | null {
    if (!this.isSelectableBack(id)) return "notFront";
    if (this.freeDocks().length === 0) return "noDock";
    const col = this.car(id).col;
    return this.coreWithFront(col, id).canDispatch(this.state, 0, col) ? null : "waitCap";
  }

  /** 任选有用：存在可选的后排车满足含上限的可发（B2-0002 §5）。 */
  pickUseful(): boolean {
    return this.columns.some((column) => column.some((id) => this.pickRefusal(id) === null));
  }

  canAct(): boolean {
    return this.anyDispatchable() || this.pickUseful();
  }

  canShuffle(): boolean {
    for (const c of this.cars.values()) if (c.phase === "moving" || c.phase === "driving") return false;
    const slots = this.queueSlots();
    return slots.some((x) => x.pos <= 1 && slots.some((y) => this.kind(y.id) !== this.kind(x.id)));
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

  /** 第六车位有用：没开过，且以上限 + 1、可用车位 N + 1 重算后能动。 */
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
      const previous = [...(this.columns[c.col] as string[])];
      this.core = this.coreWithFront(c.col, id);
      this.columns[c.col] = [id, ...previous.filter((x) => x !== id)];
      this.dispatch(id, previous);
      this.pickMode = false;
      return "dispatched";
    }
    if (this.frontCar(c.col) !== id) return "notFront";
    const refusal = this.refusal(c.col);
    if (refusal !== null) return refusal;
    this.dispatch(id, [...(this.columns[c.col] as string[])]);
    this.pickMode = false;
    return "dispatched";
  }

  enterPickAny(): ItemResult {
    if (this.isLocked("pick")) return "locked";
    if (!this.pickUseful()) return "noTarget";
    if (this.inventory.pick === 0) return "needRefill";
    this.inventory = { ...this.inventory, pick: this.inventory.pick - 1 };
    this.pickMode = true;
    return "done";
  }

  /** 任选模式里没有可选的车时退出。 */
  leavePickIfEmpty(): void {
    if (this.pickMode && !this.columns.some((column) => column.some((id) => this.isSelectableBack(id))))
      this.pickMode = false;
  }

  /** A4 重排（D2-13）：可动车按 (列, 位置) 收集，SplitMix64 洗牌；看得见的位置没变时退为交换一对。 */
  shuffle(): ItemResult {
    if (this.isLocked("shuffle")) return "locked";
    if (!this.canShuffle()) return "noTarget";
    if (this.inventory.shuffle === 0) return "needRefill";
    const slots = this.queueSlots();
    const before = slots.map((s) => s.id);
    let after = fisherYates(before, shuffleSeed(BigInt(this.levelSeed), this.shufflesDone));
    if (slots.every((s, i) => s.pos > 1 || this.kind(after[i] as string) === this.kind(before[i] as string))) {
      after = [...before];
      const xi = slots.findIndex((s) => s.pos <= 1);
      const yi = before.findIndex((id) => this.kind(id) !== this.kind(before[xi] as string));
      const t = after[xi] as string;
      after[xi] = after[yi] as string;
      after[yi] = t;
    }
    slots.forEach((slot, i) => {
      const id = after[i] as string;
      (this.columns[slot.col] as string[])[slot.pos] = id;
      const c = this.car(id);
      if (id !== before[i]) c.phase = "moving";
      c.col = slot.col;
    });
    this.inventory = { ...this.inventory, shuffle: this.inventory.shuffle - 1 };
    this.shufflesDone += 1;
    this.core = this.buildCore();
    return "done";
  }

  /** 认领第六车位；画面播完 `completeSixth()` 才开放。 */
  claimSixth(): ItemResult {
    if (this.isLocked("sixth")) return "locked";
    if (this.sixthOpened) return "noTarget";
    this.sixthOpened = true;
    return "done";
  }

  revive(): boolean {
    if (!this.canRevive()) return false;
    this.applyRevive();
    return true;
  }

  // ---- 归还 ----------------------------------------------------------------------------------------------------

  settleColumn(col: number): void {
    for (const id of this.columns[col] as string[]) if (this.car(id).phase === "moving") this.car(id).phase = "column";
  }

  arrive(id: string): void {
    const c = this.car(id);
    if (c.phase !== "driving") throw new Error(`car ${id} is not driving`);
    c.phase = "docked";
  }

  /** 门合上：满载的停靠车释放车位离开。 */
  depart(id: string): void {
    const c = this.car(id);
    if (c.phase !== "docked" || c.locked !== c.seats || c.dock === null) throw new Error(`car ${id} cannot depart`);
    this.docks[c.dock] = null;
    c.phase = "departed";
  }

  /** 第六车位的开放演出播完：可用车位与上限各 +1。 */
  completeSixth(): void {
    if (!this.sixthOpened || this.sixthApplied) return;
    this.open[sixthDock(this.open)] = true;
    this.waitCapacity += 1;
    this.sixthApplied = true;
    this.core = this.buildCore();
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

  private queueSlots(): { id: string; col: number; pos: number }[] {
    return this.columns.flatMap((column, col) => column.map((id, pos) => ({ id, col, pos })));
  }

  private usableCount(): number {
    return this.open.filter(Boolean).length;
  }

  /** 按「已发的车 + 当前队列」建核心：已发数就是核心状态里的指针。 */
  private buildCore(columns: readonly (readonly string[])[] = this.columns): RuleCore {
    const specs = columns.map((queue, col) =>
      [...(this.sent[col] as string[]), ...queue].map((id) => {
        const c = this.car(id);
        return { color: c.color, seats: c.seats };
      }),
    );
    return new RuleCore(new Board(this.geometry, specs), {
      docks: this.usableCount(),
      waitCapacity: this.waitCapacity,
      slots: DOCK_SLOTS,
    });
  }

  /** 把后排车 `id` 挪到列首的核心（任选用）。 */
  private coreWithFront(col: number, id: string): RuleCore {
    const columns = this.columns.map((queue, k) => (k === col ? [id, ...queue.filter((x) => x !== id)] : queue));
    return this.buildCore(columns);
  }

  /**
   * 发出队首车 `id`（核心的列首必须就是它）：A2 选车位、计数、位置变小的车前移，再由结算核心锁定。
   * `previous` 是发车前（任选挪动前）的队列，用来判断谁的位置变小了。
   */
  private dispatch(id: string, previous: readonly string[]): void {
    const c = this.car(id);
    const col = c.col;
    const queue = this.columns[col] as string[];
    if (queue[0] !== id) throw new Error(`car ${id} is not at the front of column ${col}`);
    c.dock = chooseDock(col, this.n, this.freeDocks());
    this.docks[c.dock] = id;
    c.orderNo = ++this.order;
    c.phase = "driving";
    this.dispatched += 1;
    queue.shift();
    (this.sent[col] as string[]).push(id);
    queue.forEach((other, index) => {
      if (index < previous.indexOf(other)) this.car(other).phase = "moving";
    });
    this.waiting.push(id);
    const next = new Uint8Array(this.core.width);
    const locks = this.core.dispatchInto(this.state, 0, col, next, 0, this.sink());
    if (locks < 0) throw new Error(`dispatch of ${id} was refused by the settlement core`);
    this.state = next;
    this.waiting = this.waiting.filter((x) => this.freeSeats(x) > 0);
  }

  private applyRevive(): void {
    for (const id of this.waiting)
      if (this.car(id).phase !== "docked") throw new Error(`revive: car ${id} is not docked`);
    this.state = this.core.revive(this.state, this.config.reviveCars, this.sink()).state;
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
