// 结算核心（B2-0002 §2–§3、B2-0007 §1、§6）：规则只有这一份，会话、求解器、读取器的见证重放都调它。
//
// 状态是一段定长字节：[各列已发车数 ptr] [等待车数] [(颜色, 空座) × slots，按发车先后] [未锁定豆子位集]。
// 车位编号、车 id、已离场的车、动画阶段都不进状态（D2-47）：结算只取决于被接受的发车顺序。
//
// dispatch(col)：列 col 的队首车追加到等待车末尾 → A3 循环（每锁一颗都从最先发出的车重找）→ 坐满的车离开。
// 合法 = 列非空、发车前等待车 < docks（空车位数 ≥ 发车组大小，B2-0002 §2 的 canDispatch 的结算部分）。v2 没有等待
// 上限（B2-0002 结论）：车位压力是指标，求解器改车位数 D 度量（B2-0009 §1）。
// 机制门槛（冰冻、双车发车组、隧道）属 P2：带机制字段的车队在构造核心时即抛错，不静默当普通车结算。
// A1 的步数用增量距离场：空格到出口的 BFS 距离，锁定让格子变空时只减不增，局部松弛（B2-0007 §1）。
//
// 热路径零分配：调用方给出源与目标缓冲区及偏移（求解器用按深度划分的大缓冲区）。

import { exitDock } from "./algorithms.ts";
import type { Board } from "./board.ts";

export interface CoreOptions {
  /** 车位数 D：发车前要求等待车 < D（见证与难度口径用 5；车位压力逐个 D 求解；会话用本次尝试开放的车位数）。 */
  readonly docks: number;
  /**
   * 等待车槽位数，默认 docks（合法动作之后等待车不会更多，状态最短）。会话固定给 6，开第六车位换核心时状态布局不变。
   */
  readonly slots?: number;
}

/**
 * 锁定事件的收集器（B2-0002 §8）：求解器不传。`slot` 是所乘车在这次结算的等待车序列（按发车先后，含刚发出的车）
 * 里的序号；回调期间 `core.isOpen(cell)` 反映此刻的规则占用（含刚锁定的这颗），可用来算呈现路线。
 */
export interface LockSink {
  lock(slot: number, cell: number, unblocked: boolean): void;
}

/** A1 路线：步数、出口列与逐格路径（含起点与出口）。 */
export interface Route {
  readonly steps: number;
  readonly exitCol: number;
  readonly path: readonly (readonly [number, number])[];
}

export class RuleCore {
  readonly board: Board;
  readonly docks: number;
  /** 等待车槽位数（默认 = docks）：合法动作之后等待车不会更多。 */
  readonly slots: number;
  /** 状态字节数。 */
  readonly width: number;
  readonly columns: number;
  private readonly ptrBytes: number;
  private readonly offCount: number;
  private readonly offWait: number;
  private readonly offOcc: number;
  private readonly occBytes: number;
  private readonly lengths: Int32Array;
  // 结算用的临时区（一个核心同一时刻只做一次结算）
  private readonly occ: Uint8Array;
  private readonly dist: Int32Array;
  private readonly queue: Int32Array;
  private readonly wc: Uint8Array;
  private readonly wf: Uint8Array;
  private readonly probe: Uint8Array;

  constructor(board: Board, options: CoreOptions) {
    const { docks } = options;
    if (!Number.isSafeInteger(docks) || docks < 1 || docks > 255)
      throw new RangeError(`docks must be 1–255, got ${docks}`);
    if (board.mechanisms) throw new Error("mechanisms are not implemented yet (P2): the core settles plain cars only");
    this.board = board;
    this.docks = docks;
    this.slots = options.slots ?? docks;
    if (!Number.isSafeInteger(this.slots) || this.slots < docks || this.slots > 255)
      throw new RangeError(`slots ${this.slots} must be docks–255`);
    this.columns = board.columns.length;
    this.lengths = Int32Array.from(board.columns, (column) => column.length);
    const longest = Math.max(...this.lengths);
    if (longest > 0xffff) throw new RangeError("a column longer than 65535 cars");
    this.ptrBytes = longest > 0xff ? 2 : 1;
    this.offCount = this.columns * this.ptrBytes;
    this.offWait = this.offCount + 1;
    this.offOcc = this.offWait + 2 * this.slots;
    this.occBytes = Math.ceil(board.geometry.beads / 8);
    this.width = this.offOcc + this.occBytes;
    const cells = board.geometry.cells;
    this.occ = new Uint8Array(cells);
    this.dist = new Int32Array(cells);
    this.queue = new Int32Array(cells);
    this.wc = new Uint8Array(Math.max(docks, this.slots) + 1);
    this.wf = new Uint8Array(Math.max(docks, this.slots) + 1);
    this.probe = new Uint8Array(this.width);
  }

  /** 开局状态：全部豆子未锁定，没有车发出。 */
  initial(): Uint8Array {
    const s = new Uint8Array(this.width);
    const beads = this.board.geometry.beads;
    for (let j = 0; j < beads; j++) s[this.offOcc + (j >> 3)] = (s[this.offOcc + (j >> 3)] as number) | (1 << (j & 7));
    return s;
  }

  // ---- 读状态 --------------------------------------------------------------------------------------------------

  /** 列 k 已发出的车数（也是队首车的序号）。 */
  pointer(s: Uint8Array, so: number, k: number): number {
    if (this.ptrBytes === 1) return s[so + k] as number;
    return (s[so + 2 * k] as number) | ((s[so + 2 * k + 1] as number) << 8);
  }

  /** 列 k 剩余的车数。 */
  remaining(s: Uint8Array, so: number, k: number): number {
    return (this.lengths[k] as number) - this.pointer(s, so, k);
  }

  waitingCount(s: Uint8Array, so: number): number {
    return s[so + this.offCount] as number;
  }

  /** 第 i 辆等待车（按发车先后）的颜色编号。 */
  waitingColor(s: Uint8Array, so: number, i: number): number {
    return s[so + this.offWait + 2 * i] as number;
  }

  /** 第 i 辆等待车的空座数。 */
  waitingFree(s: Uint8Array, so: number, i: number): number {
    return s[so + this.offWait + 2 * i + 1] as number;
  }

  /** 豆子 j 是否还未锁定。 */
  beadUnlocked(s: Uint8Array, so: number, j: number): boolean {
    return (((s[so + this.offOcc + (j >> 3)] as number) >> (j & 7)) & 1) === 1;
  }

  unlockedBeads(s: Uint8Array, so: number): number {
    let n = 0;
    for (let b = 0; b < this.occBytes; b++) {
      let x = s[so + this.offOcc + b] as number;
      while (x !== 0) {
        x &= x - 1;
        n++;
      }
    }
    return n;
  }

  /** 胜：所有列发完且没有等待车（守恒保证此时豆子全部锁定）。 */
  isWin(s: Uint8Array, so: number): boolean {
    if ((s[so + this.offCount] as number) !== 0) return false;
    for (let k = 0; k < this.columns; k++) if (this.pointer(s, so, k) < (this.lengths[k] as number)) return false;
    return true;
  }

  // ---- 推进 ----------------------------------------------------------------------------------------------------

  /**
   * 发出列 col 的队首车：结果写进 `dst[d0..d0+width)`，返回这一步锁定的豆子数；不合法返回 -1（`dst` 内容无意义）。
   * 带 `sink` 时，不合法的结算也可能已经发出过事件：会话先用 `canDispatch` 判定再带 `sink` 推进。
   */
  dispatchInto(src: Uint8Array, so: number, col: number, dst: Uint8Array, d0: number, sink?: LockSink): number {
    const ptr = this.pointer(src, so, col);
    if (ptr >= (this.lengths[col] as number)) return -1;
    const waiting = src[so + this.offCount] as number;
    if (waiting >= this.docks) return -1;
    const { wc, wf } = this;
    for (let i = 0; i < waiting; i++) {
      wc[i] = src[so + this.offWait + 2 * i] as number;
      wf[i] = src[so + this.offWait + 2 * i + 1] as number;
    }
    wc[waiting] = (this.board.carColor[col] as Uint8Array)[ptr] as number;
    wf[waiting] = (this.board.carSeats[col] as Uint8Array)[ptr] as number;
    this.unpack(src, so);
    this.spread();
    const locks = this.lockNormal(waiting + 1, sink);
    const left = this.compact(waiting + 1);
    this.write(src, so, dst, d0, left);
    this.bumpPointer(dst, d0, col, ptr + 1);
    return locks;
  }

  /** 列 col 此刻能否发车（结算部分：非空、等待车 < docks）。 */
  canDispatch(s: Uint8Array, so: number, col: number): boolean {
    return this.dispatchInto(s, so, col, this.probe, 0) >= 0;
  }

  /** 新分配一段状态并发车；不合法返回 null。 */
  dispatch(s: Uint8Array, col: number, sink?: LockSink): Uint8Array | null {
    const t = new Uint8Array(this.width);
    return this.dispatchInto(s, 0, col, t, 0, sink) >= 0 ? t : null;
  }

  /**
   * 复活（D2-11、D2:206-210）：等待车中按发车先后取前 `cars` 辆，不受阻挡锁满（同色未锁定豆子按 (H−1−r, −r, c)
   * 取最小，即最靠下、再靠左）；再对全部等待车正常锁一遍；坐满的离开。
   */
  revive(s: Uint8Array, cars: number, sink?: LockSink): { state: Uint8Array; locks: number } {
    const waiting = s[this.offCount] as number;
    const { wc, wf } = this;
    for (let i = 0; i < waiting; i++) {
      wc[i] = s[this.offWait + 2 * i] as number;
      wf[i] = s[this.offWait + 2 * i + 1] as number;
    }
    this.unpack(s, 0);
    let locks = this.lockUnblocked(Math.min(cars, waiting), sink);
    this.spread();
    locks += this.lockNormal(waiting, sink);
    const left = this.compact(waiting);
    const t = new Uint8Array(this.width);
    this.write(s, 0, t, 0, left);
    return { state: t, locks };
  }

  // ---- 几何查询（会话与读取器用） ------------------------------------------------------------------------------

  /** 把状态的占用载入临时区，之后可调 `isOpen`、`beadSteps`、`route`。 */
  load(s: Uint8Array, so: number): void {
    this.unpack(s, so);
    this.spread();
  }

  /**
   * 状态 s 里每色此刻走得出去（A1 可达）的未锁定珠子数（按颜色编号）。盲发、可见贪心与剥层特征用它判「有客可接」。
   */
  reachableByColor(s: Uint8Array, so: number): Int32Array {
    this.unpack(s, so);
    this.spread();
    const g = this.board.geometry;
    const out = new Int32Array(g.colorKeys.length);
    for (let color = 0; color < out.length; color++) {
      const list = g.beadsByColor[color] as Int32Array;
      let n = 0;
      for (let j = 0; j < list.length; j++) {
        const cell = list[j] as number;
        if (this.occ[cell] !== 0 && this.beadSteps(cell) >= 0) n++;
      }
      out[color] = n;
    }
    return out;
  }

  /** 状态 s 里此刻走得出去的未锁定珠子格：`out[cell] = 1`，其余 0（`out` 长度 = 格数）。 */
  reachableCells(s: Uint8Array, so: number, out: Uint8Array): void {
    this.unpack(s, so);
    this.spread();
    out.fill(0);
    const { beadCell } = this.board.geometry;
    for (let j = 0; j < beadCell.length; j++) {
      const cell = beadCell[j] as number;
      if (this.occ[cell] !== 0 && this.beadSteps(cell) >= 0) out[cell] = 1;
    }
  }

  /** 列 k 队首车的颜色编号；列已发完为 -1。 */
  frontColor(s: Uint8Array, so: number, k: number): number {
    const ptr = this.pointer(s, so, k);
    return ptr < (this.lengths[k] as number) ? ((this.board.carColor[k] as Uint8Array)[ptr] as number) : -1;
  }

  /** 列 k 第 `offset` 辆还在列里的车（0 = 队首）的颜色编号；没有为 -1。 */
  queuedColor(s: Uint8Array, so: number, k: number, offset: number): number {
    const at = this.pointer(s, so, k) + offset;
    return at < (this.lengths[k] as number) ? ((this.board.carColor[k] as Uint8Array)[at] as number) : -1;
  }

  /** 格子此刻在规则上是否为空（空格或已锁定）。 */
  isOpen(cell: number): boolean {
    return this.occ[cell] === 0;
  }

  /** 已载入局面里豆子格 `cell` 的 A1 步数，走不出去为 -1。 */
  beadSteps(cell: number): number {
    const g = this.board.geometry;
    if ((g.cellRow[cell] as number) === g.height - 1) return 0;
    let best = -1;
    for (let k = 0; k < 4; k++) {
      const n = g.neighbors[cell * 4 + k] as number;
      if (n < 0 || this.occ[n] !== 0) continue;
      const d = this.dist[n] as number;
      if (d >= 0 && (best < 0 || d + 1 < best)) best = d + 1;
    }
    return best;
  }

  /**
   * A1 route（D2:268-280）：从 `cell` 起 BFS（上、下、左、右），只走此刻规则上为空的格，到达底行即出口；
   * 出口按 (步数, exitDock, 列) 取最小，路线是 BFS 父链。用临时区的占用（`load` 之后或锁定回调期间）；
   * `unblocked`（复活）时任何格都可走。
   */
  route(cell: number, dock: number, unblocked = false): Route | null {
    const g = this.board.geometry;
    const { width: W, height: H, cells } = g;
    const parent = new Int32Array(cells).fill(-2);
    const depth = new Int32Array(cells);
    const queue = new Int32Array(cells);
    parent[cell] = -1;
    queue[0] = cell;
    let tail = 1;
    let exitDepth = -1;
    const exits: number[] = [];
    for (let head = 0; head < tail; head++) {
      const at = queue[head] as number;
      const d = depth[at] as number;
      if (exitDepth >= 0 && d > exitDepth) break;
      if ((g.cellRow[at] as number) === H - 1) {
        exitDepth = d;
        exits.push(at);
        continue;
      }
      for (let k = 0; k < 4; k++) {
        const n = g.neighbors[at * 4 + k] as number;
        if (n < 0 || parent[n] !== -2 || (!unblocked && this.occ[n] !== 0)) continue;
        parent[n] = at;
        depth[n] = d + 1;
        queue[tail++] = n;
      }
    }
    if (exits.length === 0) return null;
    let exit = exits[0] as number;
    for (const e of exits) {
      const a = exitDock(e % W, W, dock);
      const b = exitDock(exit % W, W, dock);
      if (a < b || (a === b && e % W < exit % W)) exit = e;
    }
    const path: [number, number][] = [];
    for (let k = exit; k !== -1; k = parent[k] as number) path.push([Math.floor(k / W), k % W]);
    path.reverse();
    return { steps: exitDepth, exitCol: exit % W, path };
  }

  // ---- 内部 ----------------------------------------------------------------------------------------------------

  private unpack(s: Uint8Array, so: number): void {
    const { beadCell } = this.board.geometry;
    const occ = this.occ;
    const base = so + this.offOcc;
    for (let j = 0; j < beadCell.length; j++)
      occ[beadCell[j] as number] = ((s[base + (j >> 3)] as number) >> (j & 7)) & 1;
  }

  /** 全图 BFS：空格到出口（底行空格为 0）的距离，-1 为不可达。 */
  private spread(): void {
    const g = this.board.geometry;
    const { occ, dist, queue } = this;
    dist.fill(-1);
    let tail = 0;
    const base = (g.height - 1) * g.width;
    for (let c = 0; c < g.width; c++)
      if (occ[base + c] === 0) {
        dist[base + c] = 0;
        queue[tail++] = base + c;
      }
    const nb = g.neighbors;
    for (let head = 0; head < tail; head++) {
      const at = queue[head] as number;
      const d = (dist[at] as number) + 1;
      for (let k = 0; k < 4; k++) {
        const n = nb[at * 4 + k] as number;
        if (n < 0 || occ[n] !== 0 || dist[n] !== -1) continue;
        dist[n] = d;
        queue[tail++] = n;
      }
    }
  }

  /** 豆子格 `at` 刚变空：给它定距离并向外松弛（距离只减不增）。 */
  private opened(at: number): void {
    const g = this.board.geometry;
    const { occ, dist, queue } = this;
    const best = this.beadSteps(at);
    if (best < 0) return;
    if (dist[at] !== -1 && (dist[at] as number) <= best) return;
    dist[at] = best;
    queue[0] = at;
    let tail = 1;
    const nb = g.neighbors;
    for (let head = 0; head < tail; head++) {
      const x = queue[head] as number;
      const d = (dist[x] as number) + 1;
      for (let k = 0; k < 4; k++) {
        const n = nb[x * 4 + k] as number;
        if (n < 0 || occ[n] !== 0) continue;
        if (dist[n] !== -1 && (dist[n] as number) <= d) continue;
        dist[n] = d;
        queue[tail++] = n;
      }
    }
  }

  /** A3 候选：颜色 `color` 的未锁定、走得出去的豆子中 (步数, −行, 列) 最小者，没有为 -1。 */
  private best(color: number): number {
    const g = this.board.geometry;
    const list = g.beadsByColor[color] as Int32Array;
    const occ = this.occ;
    let bi = -1;
    let bs = 0;
    let br = 0;
    let bc = 0;
    for (let j = 0; j < list.length; j++) {
      const cell = list[j] as number;
      if (occ[cell] === 0) continue;
      const st = this.beadSteps(cell);
      if (st < 0) continue;
      const r = g.cellRow[cell] as number;
      const c = g.cellCol[cell] as number;
      if (bi < 0 || st < bs || (st === bs && (r > br || (r === br && c < bc)))) {
        bi = cell;
        bs = st;
        br = r;
        bc = c;
      }
    }
    return bi;
  }

  /** A3 锁定循环：每锁一颗都从最先发出的车重找；返回锁定数。 */
  private lockNormal(n: number, sink: LockSink | undefined): number {
    const { wc, wf, occ } = this;
    let locks = 0;
    for (;;) {
      let locked = false;
      for (let i = 0; i < n; i++) {
        if (wf[i] === 0) continue;
        const cell = this.best(wc[i] as number);
        if (cell < 0) continue;
        occ[cell] = 0;
        wf[i] = (wf[i] as number) - 1;
        locks++;
        sink?.lock(i, cell, false);
        this.opened(cell);
        locked = true;
        break;
      }
      if (!locked) return locks;
    }
  }

  /** 复活的不受阻挡锁定：前 `n` 辆等待车各自锁满，每锁一颗从最先发出的车重找。 */
  private lockUnblocked(n: number, sink: LockSink | undefined): number {
    const g = this.board.geometry;
    const { wc, wf, occ } = this;
    let locks = 0;
    for (;;) {
      let locked = false;
      for (let i = 0; i < n; i++) {
        if (wf[i] === 0) continue;
        const list = g.beadsByColor[wc[i] as number] as Int32Array;
        let bi = -1;
        for (let j = 0; j < list.length; j++) {
          const cell = list[j] as number;
          if (occ[cell] === 0) continue;
          if (
            bi < 0 ||
            (g.cellRow[cell] as number) > (g.cellRow[bi] as number) ||
            ((g.cellRow[cell] as number) === (g.cellRow[bi] as number) &&
              (g.cellCol[cell] as number) < (g.cellCol[bi] as number))
          )
            bi = cell;
        }
        if (bi < 0) continue;
        occ[bi] = 0;
        wf[i] = (wf[i] as number) - 1;
        locks++;
        sink?.lock(i, bi, true);
        locked = true;
        break;
      }
      if (!locked) return locks;
    }
  }

  /** 去掉坐满的车（保持发车先后），返回剩下的等待车数。 */
  private compact(n: number): number {
    const { wc, wf } = this;
    let m = 0;
    for (let i = 0; i < n; i++) {
      if (wf[i] === 0) continue;
      wc[m] = wc[i] as number;
      wf[m] = wf[i] as number;
      m++;
    }
    return m;
  }

  /** 写出新状态：指针照抄、等待车与占用来自临时区。 */
  private write(src: Uint8Array, so: number, dst: Uint8Array, d0: number, waiting: number): void {
    for (let i = 0; i < this.offCount; i++) dst[d0 + i] = src[so + i] as number;
    dst[d0 + this.offCount] = waiting;
    for (let i = 0; i < this.slots; i++) {
      dst[d0 + this.offWait + 2 * i] = i < waiting ? (this.wc[i] as number) : 0;
      dst[d0 + this.offWait + 2 * i + 1] = i < waiting ? (this.wf[i] as number) : 0;
    }
    const base = d0 + this.offOcc;
    for (let b = 0; b < this.occBytes; b++) dst[base + b] = 0;
    const { beadCell } = this.board.geometry;
    const occ = this.occ;
    for (let j = 0; j < beadCell.length; j++)
      if (occ[beadCell[j] as number] !== 0) dst[base + (j >> 3)] = (dst[base + (j >> 3)] as number) | (1 << (j & 7));
  }

  private bumpPointer(dst: Uint8Array, d0: number, col: number, value: number): void {
    if (this.ptrBytes === 1) dst[d0 + col] = value;
    else {
      dst[d0 + 2 * col] = value & 0xff;
      dst[d0 + 2 * col + 1] = value >> 8;
    }
  }
}
