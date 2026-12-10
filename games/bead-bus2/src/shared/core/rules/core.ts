// 结算核心（B2-0002 §2–§3、B2-0007 §1、§6）：规则只有这一份，会话、求解器、读取器的见证重放都调它。
//
// 状态是一段定长字节：[各列已发车数 ptr] [等待车数] [(颜色, 空座) × slots，按发车先后] [未锁定豆子位集]。
// 车位编号、车 id、已离场的车、动画阶段都不进状态（D2-47）：结算只取决于被接受的发车顺序。
//
// dispatch(col)：列 col 的发车组追加到等待车末尾 → A3 循环（每锁一颗都从最先发出的车重找）→ 坐满的车离开。
// 合法 = 列非空、机制门槛满足、空车位数 ≥ 发车组大小（B2-0002 §2 的 canDispatch 的结算部分）。v2 没有等待上限
// （B2-0002 结论）：车位压力是指标，求解器改车位数 D 度量（B2-0009 §1）。
// 机制门槛（B2-0002 §3，P2-1）：冰冻要求 `freeze ≤ dispatched`（= Σ ptr，双车计 2）；双车要求同伴在其列队首、空车位
// ≥ 2，两辆按列号升序追加、两列指针各 + 1，从两列任一列发结果相同；枚举动作只认组首列（`isGroupLead`）。神秘只影响
// 显示、隧道只遮位置 1，都不进结算。机制不加状态：门槛全部由各列指针推出。
// A1 的步数用增量距离场：空格到出口的 BFS 距离，锁定让格子变空时只减不增，局部松弛（B2-0007 §1）。
//
// A3 增量锁定（P1.5）：每色一个最小堆，放「走得出去的未锁定珠子」，键 = (步数, −行, 列) 编成一个整数（步数在高位，
// (−行, 列) 的序号在低 `rankBits` 位，移位解码），与逐色全扫的取法逐值相同。一次结算内距离只减不增，珠子步数也只减
// 不增：格子变空或距离下降时只更新它四邻的珠子并压入新键，旧键留在堆里，取堆顶时按「已锁定或步数已变」丢弃（惰性
// 删除）。结算开头的「占用 → 距离场 → 各色堆」只取决于占用位集，按占用位集缓存一份：求解器展开同一局面的各列、会话
// 先判可发再发车时，都直接从缓存恢复，不重算全图 BFS。
// 各色堆按需建（M8，B2-0014 §4）：全图 BFS 只算距离场，某色的堆在结算第一次找这个颜色时才按当前距离场建，建好的同时写回
// 缓存（结算的第一次锁定之前工作区与缓存相同），之后命中或推进缓存都带着它；缓存推进与结算只维护已建的颜色，结算
// 期间只维护等待车里还有空座的颜色（工作区结算完即被缓存覆盖）。未建的颜色的步数与堆内容无意义、不被读。
// 参照实现（每锁一颗全色扫描）留在测试目录，对拍测试要求逐步一致。
//
// 热路径零分配：调用方给出源与目标缓冲区及偏移（求解器用按深度划分的大缓冲区）。

import { exitDock } from "./algorithms.ts";
import type { Board } from "./board.ts";
import { tunnelCovers } from "./mechanisms.ts";

/** 字节的置位数。 */
const POPCOUNT = Uint8Array.from({ length: 256 }, (_, x) => {
  let n = 0;
  for (let v = x; v !== 0; v &= v - 1) n++;
  return n;
});

/** 玩家看得见的排数（B2-0002 §2：每列位置 0、1）。 */
export const VISIBLE_ROWS = 2;
/** 可见键里各列剩余车数截到几（两步前瞻只需知道 0、1、2、≥ 3，B2-0009 §3.1）。 */
export const VISIBLE_REMAINING = 3;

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
  // 结算读的车队数组（默认就是 board 的；L3 确定化与信念局面用 `useFleet` 换成同列长的另一份，B2-0009 §3.2）
  private carColor: readonly Uint8Array[];
  private carSeats: readonly Uint8Array[];
  // 机制门槛（留在车位上，不随 `useFleet` 换，P2-10）
  private readonly carFreeze: readonly Uint16Array[];
  private readonly pairCol: readonly Int8Array[];
  private readonly pairIndex: readonly Int32Array[];
  /** 画里的颜色数：编号 ≥ 它的是信念局面的幻影色（没有珠子，锁定恒为 0，P2-6）。 */
  readonly colorCount: number;
  // 结算用的临时区（一个核心同一时刻只做一次结算）
  private occ: Uint8Array;
  private dist: Int32Array;
  private readonly queue: Int32Array;
  private readonly wc: Uint8Array;
  private readonly wf: Uint8Array;
  // A3 增量锁定：珠子格的当前步数（未锁定且走得出去时有效，否则 -1）、各色堆（一个池里按色分段）、本次结算锁定的格
  private readonly cellBead: Int32Array;
  private readonly rankOf: Int32Array;
  private readonly cellOfRank: Int32Array;
  private steps: Int32Array;
  private heap: Int32Array;
  private readonly heapBase: Int32Array;
  private readonly heapCap: Int32Array;
  private heapSize: Int32Array;
  private readonly locked: Int32Array;
  private lockedCount = 0;
  // 热路径直接读的几何（省掉 board.geometry 的属性链）与堆键的编码：键 = 步数 << rankBits | 序号
  private readonly cells: number;
  /** 底行第一格的编号（格号 ≥ 它即底行）。 */
  private readonly bottom: number;
  private readonly cellColor: Int8Array;
  private readonly neighbors: Int32Array;
  private readonly rankBits: number;
  private readonly rankMask: number;
  /** 松弛时要维护步数与堆的颜色：结算期间是已建且等待车里还有空座的颜色，推进缓存时是缓存里已建的颜色。 */
  private mask: Uint8Array;
  /** 结算期间要维护的颜色（见 `mask`）。 */
  private readonly want = new Uint8Array(256);
  /** 工作区 / 缓存里各色的堆与步数是否已建。 */
  private built: Uint8Array;
  private cacheBuilt: Uint8Array;
  /** 本次结算的工作区起点就是缓存（`dispatchInto`；复活不是）：建堆时一并写回缓存。 */
  private syncCache = false;
  // 按占用位集缓存的结算起点（占用、距离场、步数、各色堆）
  private readonly cacheKey: Uint8Array;
  private cacheValid = false;
  private cacheOcc: Uint8Array;
  private cacheDist: Int32Array;
  private cacheSteps: Int32Array;
  private cacheHeap: Int32Array;
  private cacheHeapSize: Int32Array;

  constructor(board: Board, options: CoreOptions) {
    const { docks } = options;
    if (!Number.isSafeInteger(docks) || docks < 1 || docks > 255)
      throw new RangeError(`docks must be 1–255, got ${docks}`);
    this.board = board;
    this.docks = docks;
    this.slots = options.slots ?? docks;
    if (!Number.isSafeInteger(this.slots) || this.slots < docks || this.slots > 255)
      throw new RangeError(`slots ${this.slots} must be docks–255`);
    this.columns = board.columns.length;
    this.lengths = Int32Array.from(board.columns, (column) => column.length);
    this.carColor = board.carColor;
    this.carSeats = board.carSeats;
    this.carFreeze = board.carFreeze;
    this.pairCol = board.pairCol;
    this.pairIndex = board.pairIndex;
    this.colorCount = board.geometry.colorKeys.length;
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
    this.wc = new Uint8Array(Math.max(docks, this.slots) + 2);
    this.wf = new Uint8Array(Math.max(docks, this.slots) + 2);
    const g = board.geometry;
    this.cellBead = new Int32Array(cells).fill(-1);
    for (let j = 0; j < g.beads; j++) this.cellBead[g.beadCell[j] as number] = j;
    // 键的后半段：(−行, 列) 的序号，(H−1−r)·W + c，越小越优先。
    this.rankOf = new Int32Array(cells);
    this.cellOfRank = new Int32Array(cells);
    for (let cell = 0; cell < cells; cell++) {
      const rank = (g.height - 1 - (g.cellRow[cell] as number)) * g.width + (g.cellCol[cell] as number);
      this.rankOf[cell] = rank;
      this.cellOfRank[rank] = cell;
    }
    this.steps = new Int32Array(cells).fill(-1);
    this.cells = cells;
    this.bottom = cells - g.width;
    this.cellColor = g.cellColor;
    this.neighbors = g.neighbors;
    let bits = 0;
    while (1 << bits < cells) bits++;
    // 步数 < 格数，键 < 2^(2·bits)，要放进 31 位的正整数。
    if (2 * bits > 30) throw new RangeError(`a board of ${cells} cells is too large for the heap keys`);
    this.rankBits = bits;
    this.rankMask = (1 << bits) - 1;
    const colors = g.colorKeys.length;
    this.built = new Uint8Array(colors);
    this.cacheBuilt = new Uint8Array(colors);
    this.mask = this.want;
    this.heapBase = new Int32Array(colors);
    this.heapCap = new Int32Array(colors);
    this.heapSize = new Int32Array(colors);
    let total = 0;
    for (let c = 0; c < colors; c++) {
      this.heapBase[c] = total;
      // 初始至多该色珠子数个键；同一结算内的降步再压入，满了就按当前步数重建（重建后 ≤ 珠子数）。
      const cap = 2 * (g.beadsByColor[c] as Int32Array).length + 4;
      this.heapCap[c] = cap;
      total += cap;
    }
    this.heap = new Int32Array(total);
    this.locked = new Int32Array(Math.max(1, g.beads));
    this.cacheKey = new Uint8Array(this.occBytes);
    this.cacheOcc = new Uint8Array(cells);
    this.cacheDist = new Int32Array(cells);
    this.cacheSteps = new Int32Array(cells);
    this.cacheHeap = new Int32Array(total);
    this.cacheHeapSize = new Int32Array(colors);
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

  /**
   * 与车队长度无关的键（跨评估复用胜负表用）：状态原样复制到 `dst`，只把各列指针换成剩余车数（字节宽度不变）。两关
   * 各列「剩余的那段车」相同时，同一个键表示同一个局面、胜负相同（结算只取决于占用、等待车与各列剩余的车）。
   */
  suffixKey(s: Uint8Array, so: number, dst: Uint8Array): void {
    for (let i = 0; i < this.width; i++) dst[i] = s[so + i] as number;
    for (let k = 0; k < this.columns; k++) this.bumpPointer(dst, 0, k, this.remaining(s, so, k));
  }

  /** 键 `key`（`suffixKey` 写出的）里列 k 剩余的车数。 */
  keyRemaining(key: Uint8Array, k: number): number {
    return this.pointer(key, 0, k);
  }

  /**
   * 换结算读的车队数组（L3 确定化，B2-0009 §3.2）：各列车数必须不变，状态编码因此不变；只改「列 k 第 i 辆是什么颜色、
   * 几个座位」。调用方拥有这两份数组，之后改它们的内容即改结算（不复制）。
   */
  useFleet(colors: readonly Uint8Array[], seats: readonly Uint8Array[]): void {
    if (colors.length !== this.columns || seats.length !== this.columns)
      throw new RangeError("useFleet: the column count changed");
    for (let k = 0; k < this.columns; k++)
      if ((colors[k] as Uint8Array).length !== this.lengths[k] || (seats[k] as Uint8Array).length !== this.lengths[k])
        throw new RangeError(`useFleet: column ${k} changed its length`);
    this.carColor = colors;
    this.carSeats = seats;
  }

  /** 结算读的车队里列 k 第 `index` 辆车（开局序号）的颜色编号（`useFleet` 换过即为换后的）。 */
  fleetColor(k: number, index: number): number {
    return (this.carColor[k] as Uint8Array)[index] as number;
  }

  /** 结算读的车队里列 k 第 `index` 辆车的座位。 */
  fleetSeats(k: number, index: number): number {
    return (this.carSeats[k] as Uint8Array)[index] as number;
  }

  /** 列 k 第 `index` 辆车（开局序号）的颜色编号与座位。 */
  carAt(k: number, index: number): { readonly color: number; readonly seats: number } {
    return {
      color: (this.carColor[k] as Uint8Array)[index] as number,
      seats: (this.carSeats[k] as Uint8Array)[index] as number,
    };
  }

  /** 可见键的字节数（`visibleKey`）。 */
  get visibleWidth(): number {
    return this.occBytes + 1 + 2 * this.slots + this.columns * (1 + 4 * VISIBLE_ROWS);
  }

  /**
   * 玩家可见集 V(s) 的键（B2-0008 §1、B2-0009 §3.1、P2-7）：占用位集、等待车（颜色、空座）、各列 min(剩余车数, 3)、
   * 各列位置 0、1 的车各 4 字节——颜色、座位、冰冻剩余数（截到 254）、双车码（0 不是双车；否则 1 + 同伴在右 × 3 +
   * min(同伴离其队首的位置, 2)）；隐藏的车（神秘、被遮）写 (0xfe, 0, 0, 0)，没有车写 (0xff, 0xff, 0, 0)。位置 ≥ 2 的车
   * 不进键。布局与有无机制无关（同一候选加难途中机制数会变）。
   */
  visibleKey(s: Uint8Array, so: number, dst: Uint8Array, d0: number): void {
    let at = d0;
    for (let b = 0; b < this.occBytes; b++) dst[at++] = s[so + this.offOcc + b] as number;
    const waiting = s[so + this.offCount] as number;
    dst[at++] = waiting;
    for (let i = 0; i < 2 * this.slots; i++) dst[at++] = i < 2 * waiting ? (s[so + this.offWait + i] as number) : 0;
    const dispatched = this.dispatched(s, so);
    for (let k = 0; k < this.columns; k++) {
      const ptr = this.pointer(s, so, k);
      const left = (this.lengths[k] as number) - ptr;
      dst[at++] = Math.min(left, VISIBLE_REMAINING);
      for (let p = 0; p < VISIBLE_ROWS; p++) {
        if (p >= left) {
          dst[at++] = 0xff;
          dst[at++] = 0xff;
          dst[at++] = 0;
          dst[at++] = 0;
          continue;
        }
        if (this.isHidden(s, so, k, p)) {
          dst[at++] = 0xfe;
          dst[at++] = 0;
          dst[at++] = 0;
          dst[at++] = 0;
          continue;
        }
        const index = ptr + p;
        dst[at++] = (this.carColor[k] as Uint8Array)[index] as number;
        dst[at++] = (this.carSeats[k] as Uint8Array)[index] as number;
        const freeze = (this.carFreeze[k] as Uint16Array)[index] as number;
        dst[at++] = Math.min(Math.max(freeze - dispatched, 0), 254);
        const partner = (this.pairCol[k] as Int8Array)[index] as number;
        dst[at++] =
          partner < 0
            ? 0
            : 1 +
              (partner > k ? 3 : 0) +
              Math.min(((this.pairIndex[k] as Int32Array)[index] as number) - this.pointer(s, so, partner), 2);
      }
    }
  }

  /** 全场已发车数（双车计 2）：冰冻读它。 */
  dispatched(s: Uint8Array, so: number): number {
    let n = 0;
    for (let k = 0; k < this.columns; k++) n += this.pointer(s, so, k);
    return n;
  }

  /** 列 k 第 `index` 辆车（开局序号）的冰冻数字初值，0 为不冰冻。 */
  freezeAt(k: number, index: number): number {
    return (this.carFreeze[k] as Uint16Array)[index] as number;
  }

  /** 列 k 第 `index` 辆车的双车同伴列号，-1 为不是双车。 */
  pairColAt(k: number, index: number): number {
    return (this.pairCol[k] as Int8Array)[index] as number;
  }

  /** 列 k 第 `index` 辆车的双车同伴开局序号，-1 为不是双车。 */
  pairIndexAt(k: number, index: number): number {
    return (this.pairIndex[k] as Int32Array)[index] as number;
  }

  /**
   * 列 col 是不是它的发车组的组首列（P2-1）：队首是双车且同伴列号更小时为否（同一组由同伴那列代表）。枚举动作（求解器
   * 展开、模拟玩家、随机胜率、首选获胜线）只认组首列；列已发完时为真（由 `dispatchInto` 判不合法）。
   */
  isGroupLead(s: Uint8Array, so: number, col: number): boolean {
    const ptr = this.pointer(s, so, col);
    if (ptr >= (this.lengths[col] as number)) return true;
    const partner = (this.pairCol[col] as Int8Array)[ptr] as number;
    return partner < 0 || partner > col;
  }

  /**
   * 列 k 第 `offset` 辆还在列里的车（0 = 队首）此刻对玩家是否隐藏颜色与座位（B2-0002 §3、P2-3）：神秘车在列中都隐藏；
   * 隧道遮罩只盖位置 1。没有这辆车为假。
   */
  isHidden(s: Uint8Array, so: number, k: number, offset: number): boolean {
    const ptr = this.pointer(s, so, k);
    const index = ptr + offset;
    if (index >= (this.lengths[k] as number)) return false;
    if (((this.board.carMystery[k] as Uint8Array)[index] as number) === 1) return true;
    const tunnel = this.board.tunnels[k];
    return offset === 1 && tunnel !== null && tunnel !== undefined && tunnelCovers(tunnel.p, tunnel.t, ptr);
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
    const base = so + this.offOcc;
    for (let b = 0; b < this.occBytes; b++) n += POPCOUNT[s[base + b] as number] as number;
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
    if (!this.canDispatch(src, so, col)) return -1;
    const ptr = this.pointer(src, so, col);
    const waiting = src[so + this.offCount] as number;
    const partner = (this.pairCol[col] as Int8Array)[ptr] as number;
    const first = partner < 0 ? col : Math.min(col, partner);
    const second = partner < 0 ? -1 : Math.max(col, partner);
    const { wc, wf } = this;
    for (let i = 0; i < waiting; i++) {
      wc[i] = src[so + this.offWait + 2 * i] as number;
      wf[i] = src[so + this.offWait + 2 * i + 1] as number;
    }
    const firstAt = this.pointer(src, so, first);
    wc[waiting] = (this.carColor[first] as Uint8Array)[firstAt] as number;
    wf[waiting] = (this.carSeats[first] as Uint8Array)[firstAt] as number;
    let n = waiting + 1;
    if (second >= 0) {
      const secondAt = this.pointer(src, so, second);
      wc[n] = (this.carColor[second] as Uint8Array)[secondAt] as number;
      wf[n] = (this.carSeats[second] as Uint8Array)[secondAt] as number;
      n++;
    }
    this.prepare(src, so);
    this.lockedCount = 0;
    this.syncCache = true;
    const locks = this.lockNormal(n, sink);
    const left = this.compact(n);
    this.write(src, so, dst, d0, left);
    this.bumpPointer(dst, d0, first, firstAt + 1);
    if (second >= 0) this.bumpPointer(dst, d0, second, this.pointer(src, so, second) + 1);
    return locks;
  }

  /**
   * 列 col 此刻能否发车（结算部分，B2-0002 §2）：非空；冰冻 `freeze ≤ dispatched`；双车的同伴在其列队首；空车位数
   * ≥ 发车组大小。只读指针与等待车数，不结算。
   */
  canDispatch(s: Uint8Array, so: number, col: number): boolean {
    const ptr = this.pointer(s, so, col);
    if (ptr >= (this.lengths[col] as number)) return false;
    const free = this.docks - (s[so + this.offCount] as number);
    const freeze = (this.carFreeze[col] as Uint16Array)[ptr] as number;
    if (freeze > 0 && freeze > this.dispatched(s, so)) return false;
    const partner = (this.pairCol[col] as Int8Array)[ptr] as number;
    if (partner < 0) return free >= 1;
    return free >= 2 && this.pointer(s, so, partner) === ((this.pairIndex[col] as Int32Array)[ptr] as number);
  }

  /** 新分配一段状态并发车；不合法返回 null。 */
  dispatch(s: Uint8Array, col: number, sink?: LockSink): Uint8Array | null {
    const t = new Uint8Array(this.width);
    return this.dispatchInto(s, 0, col, t, 0, sink) >= 0 ? t : null;
  }

  /**
   * 复活（D2-11、D2:206-210）：`order` 指定的等待车（等待车序号，严格升序即按发车先后）不受阻挡锁满（同色未锁定
   * 豆子按 (H−1−r, −r, c) 取最小，即最靠下、再靠左）；再对全部等待车正常锁一遍；坐满的离开。取哪几辆由调用方定
   * （ERP4 试玩器取前 `reviveCars` 辆）。
   */
  revive(s: Uint8Array, order: readonly number[], sink?: LockSink): { state: Uint8Array; locks: number } {
    const waiting = s[this.offCount] as number;
    for (let k = 0; k < order.length; k++) {
      const i = order[k] as number;
      if (!Number.isInteger(i) || i < 0 || i >= waiting || (k > 0 && i <= (order[k - 1] as number)))
        throw new Error(
          `revive: order ${JSON.stringify(order)} is not strictly increasing within ${waiting} waiting cars`,
        );
    }
    const { wc, wf } = this;
    for (let i = 0; i < waiting; i++) {
      wc[i] = s[this.offWait + 2 * i] as number;
      wf[i] = s[this.offWait + 2 * i + 1] as number;
    }
    this.unpack(s, 0);
    this.lockedCount = 0;
    let locks = this.lockUnblocked(order, sink);
    this.spreadFrontier();
    this.syncCache = false;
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
    return ptr < (this.lengths[k] as number) ? ((this.carColor[k] as Uint8Array)[ptr] as number) : -1;
  }

  /** 列 k 第 `offset` 辆还在列里的车（0 = 队首）的颜色编号；没有为 -1。 */
  queuedColor(s: Uint8Array, so: number, k: number, offset: number): number {
    const at = this.pointer(s, so, k) + offset;
    return at < (this.lengths[k] as number) ? ((this.carColor[k] as Uint8Array)[at] as number) : -1;
  }

  /** 格子此刻在规则上是否为空（空格或已锁定）。 */
  isOpen(cell: number): boolean {
    return this.occ[cell] === 0;
  }

  /** 已载入局面里豆子格 `cell` 的 A1 步数，走不出去为 -1。 */
  beadSteps(cell: number): number {
    if (cell >= this.bottom) return 0;
    const { neighbors, occ, dist } = this;
    let best = -1;
    for (let k = cell * 4, end = k + 4; k < end; k++) {
      const n = neighbors[k] as number;
      if (n < 0 || occ[n] !== 0) continue;
      const d = dist[n] as number;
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

  /** 结算起点：占用 → 距离场 → 各色堆；占用位集与缓存相同则直接恢复。 */
  private prepare(s: Uint8Array, so: number): void {
    const base = so + this.offOcc;
    const key = this.cacheKey;
    if (this.cacheValid) {
      // 与缓存相同 → 直接恢复；是缓存的子集（只多锁了几颗珠子，深度优先往下走时的常态）→ 在缓存上逐颗打开这些
      // 珠子推进缓存（距离只减不增，逐颗松弛与重做 BFS 结果相同），再恢复；否则重算。
      let subset = true;
      let removed = 0;
      for (let b = 0; b < this.occBytes; b++) {
        const c = key[b] as number;
        const n = s[base + b] as number;
        if ((n & ~c) !== 0) {
          subset = false;
          break;
        }
        removed += POPCOUNT[c & ~n] as number;
      }
      if (subset && removed <= RuleCore.ADVANCE_LIMIT) {
        if (removed > 0) this.advanceCache(s, base);
        this.restore();
        return;
      }
    }
    this.unpack(s, so);
    this.spreadFrontier();
    for (let b = 0; b < this.occBytes; b++) key[b] = s[base + b] as number;
    this.cacheOcc.set(this.occ);
    this.cacheDist.set(this.dist);
    // 刚算完全图：还没有建好的颜色，堆与步数不必复制。
    this.cacheBuilt.fill(0);
    this.cacheValid = true;
  }

  /** 缓存推进时最多逐颗打开的珠子数；更多就重算全图 BFS。 */
  private static readonly ADVANCE_LIMIT = 256;

  /** 工作区 ← 缓存（结算起点）。 */
  private restore(): void {
    this.occ.set(this.cacheOcc);
    this.dist.set(this.cacheDist);
    this.steps.set(this.cacheSteps);
    this.built.set(this.cacheBuilt);
    const colors = this.built.length;
    for (let c = 0; c < colors; c++) {
      if (this.cacheBuilt[c] === 0) continue;
      const start = this.heapBase[c] as number;
      const end = start + (this.cacheHeapSize[c] as number);
      for (let i = start; i < end; i++) this.heap[i] = this.cacheHeap[i] as number;
      this.heapSize[c] = this.cacheHeapSize[c] as number;
    }
  }

  /** 工作区与缓存互换（缓存推进时让松弛直接作用在缓存上，省一次复制）。 */
  private swapCache(): void {
    [this.occ, this.cacheOcc] = [this.cacheOcc, this.occ];
    [this.dist, this.cacheDist] = [this.cacheDist, this.dist];
    [this.steps, this.cacheSteps] = [this.cacheSteps, this.steps];
    [this.heap, this.cacheHeap] = [this.cacheHeap, this.heap];
    [this.heapSize, this.cacheHeapSize] = [this.cacheHeapSize, this.heapSize];
    [this.built, this.cacheBuilt] = [this.cacheBuilt, this.built];
  }

  /** 缓存的占用去掉 `s` 里已锁定的珠子：逐颗打开并松弛，缓存键换成 `s` 的占用位集。 */
  private advanceCache(s: Uint8Array, base: number): void {
    const key = this.cacheKey;
    const { beadCell } = this.board.geometry;
    this.swapCache();
    this.mask = this.built;
    for (let b = 0; b < this.occBytes; b++) {
      const n = s[base + b] as number;
      let d = (key[b] as number) & ~n;
      while (d !== 0) {
        const bit = 31 - Math.clz32(d & -d);
        d &= d - 1;
        const cell = beadCell[b * 8 + bit] as number;
        this.occ[cell] = 0;
        this.opened(cell);
      }
      key[b] = n;
    }
    this.mask = this.want;
    this.swapCache();
  }

  /** 结算起点：全图 BFS 算距离场，各色堆都作废（按需再建，`build`）。 */
  private spreadFrontier(): void {
    this.spread();
    this.built.fill(0);
  }

  /**
   * 按当前距离场建颜色 `color` 的堆：每颗未锁定、走得出去的珠子定步数并压一次。结算第一次锁定之前（工作区就是缓存）
   * 一并写回缓存。
   */
  private build(color: number): void {
    const list = this.board.geometry.beadsByColor[color] as Int32Array;
    const { occ, steps, rankOf, rankBits } = this;
    this.heapSize[color] = 0;
    for (let j = 0; j < list.length; j++) {
      const cell = list[j] as number;
      if (occ[cell] === 0) continue;
      const st = this.beadSteps(cell);
      steps[cell] = st;
      if (st >= 0) this.push(color, (st << rankBits) | (rankOf[cell] as number));
    }
    this.built[color] = 1;
    if (!this.syncCache || this.lockedCount !== 0) return;
    for (let j = 0; j < list.length; j++) {
      const cell = list[j] as number;
      this.cacheSteps[cell] = steps[cell] as number;
    }
    const start = this.heapBase[color] as number;
    const end = start + (this.heapSize[color] as number);
    for (let i = start; i < end; i++) this.cacheHeap[i] = this.heap[i] as number;
    this.cacheHeapSize[color] = this.heapSize[color] as number;
    this.cacheBuilt[color] = 1;
  }

  private push(color: number, key: number): void {
    const base = this.heapBase[color] as number;
    let i = this.heapSize[color] as number;
    if (i === (this.heapCap[color] as number)) {
      this.rebuild(color);
      i = this.heapSize[color] as number;
    }
    const h = this.heap;
    this.heapSize[color] = i + 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      const pk = h[base + parent] as number;
      if (pk <= key) break;
      h[base + i] = pk;
      i = parent;
    }
    h[base + i] = key;
  }

  private pop(color: number): void {
    const base = this.heapBase[color] as number;
    const n = (this.heapSize[color] as number) - 1;
    this.heapSize[color] = n;
    if (n === 0) return;
    const h = this.heap;
    const key = h[base + n] as number;
    let i = 0;
    for (;;) {
      let child = 2 * i + 1;
      if (child >= n) break;
      if (child + 1 < n && (h[base + child + 1] as number) < (h[base + child] as number)) child++;
      const ck = h[base + child] as number;
      if (ck >= key) break;
      h[base + i] = ck;
      i = child;
    }
    h[base + i] = key;
  }

  /** 堆满：只按当前步数重建（丢掉全部过期键）。 */
  private rebuild(color: number): void {
    const g = this.board.geometry;
    const list = g.beadsByColor[color] as Int32Array;
    this.heapSize[color] = 0;
    for (let j = 0; j < list.length; j++) {
      const cell = list[j] as number;
      if (this.occ[cell] === 0) continue;
      const st = this.steps[cell] as number;
      if (st >= 0) this.push(color, (st << this.rankBits) | (this.rankOf[cell] as number));
    }
  }

  private unpack(s: Uint8Array, so: number): void {
    const { beadCell } = this.board.geometry;
    const occ = this.occ;
    const base = so + this.offOcc;
    for (let j = 0; j < beadCell.length; j++)
      occ[beadCell[j] as number] = ((s[base + (j >> 3)] as number) >> (j & 7)) & 1;
  }

  /** 全图 BFS：空格到出口（底行空格为 0）的距离，-1 为不可达。 */
  private spread(): void {
    const { occ, dist, queue, neighbors: nb, bottom, cells } = this;
    dist.fill(-1);
    let tail = 0;
    for (let cell = bottom; cell < cells; cell++)
      if (occ[cell] === 0) {
        dist[cell] = 0;
        queue[tail++] = cell;
      }
    for (let head = 0; head < tail; head++) {
      const at = queue[head] as number;
      const d = (dist[at] as number) + 1;
      for (let k = at * 4, end = k + 4; k < end; k++) {
        const n = nb[k] as number;
        if (n < 0 || occ[n] !== 0 || dist[n] !== -1) continue;
        dist[n] = d;
        queue[tail++] = n;
      }
    }
  }

  /** 豆子格 `at` 刚变空：给它定距离并向外松弛（距离只减不增）；距离定下或下降的格子出队时更新四邻珠子的步数。 */
  private opened(at: number): void {
    const { occ, dist, queue, neighbors: nb, steps, mask, cellColor, rankOf, rankBits } = this;
    const best = this.beadSteps(at);
    if (best < 0) return;
    const was = dist[at] as number;
    if (was >= 0 && was <= best) return;
    dist[at] = best;
    queue[0] = at;
    let tail = 1;
    for (let head = 0; head < tail; head++) {
      const x = queue[head] as number;
      const d = (dist[x] as number) + 1;
      for (let k = x * 4, end = k + 4; k < end; k++) {
        const n = nb[k] as number;
        if (n < 0) continue;
        if (occ[n] !== 0) {
          // 同 `reach`（内联）：只维护 `mask` 里的颜色。
          const color = cellColor[n] as number;
          if (mask[color] === 0) continue;
          const st = steps[n] as number;
          if (st >= 0 && st <= d) continue;
          steps[n] = d;
          this.push(color, (d << rankBits) | (rankOf[n] as number));
          continue;
        }
        const dn = dist[n] as number;
        if (dn >= 0 && dn <= d) continue;
        dist[n] = d;
        queue[tail++] = n;
      }
    }
  }

  /**
   * A3 候选：颜色 `color` 的未锁定、走得出去的豆子中 (步数, −行, 列) 最小者，没有为 -1。取本色堆顶，已锁定或步数
   * 已变（过期）的键弹掉。
   */
  private best(color: number): number {
    if (color >= this.colorCount) return -1;
    if (this.built[color] === 0) this.build(color);
    this.want[color] = 1;
    const { rankBits, rankMask } = this;
    const base = this.heapBase[color] as number;
    while ((this.heapSize[color] as number) > 0) {
      const key = this.heap[base] as number;
      const st = key >> rankBits;
      const cell = this.cellOfRank[key & rankMask] as number;
      if (this.occ[cell] !== 0 && this.steps[cell] === st) return cell;
      this.pop(color);
    }
    return -1;
  }

  /** A3 锁定循环：每锁一颗都从最先发出的车重找；返回锁定数。 */
  private lockNormal(n: number, sink: LockSink | undefined): number {
    const { wc, wf, occ, want } = this;
    // 已建的颜色在等待车有空座时维护；未建的在第一次找它时建好再维护（`best`）。
    for (let i = 0; i < n; i++) {
      const color = wc[i] as number;
      if (wf[i] !== 0 && color < this.colorCount && this.built[color] === 1) want[color] = 1;
    }
    let locks = 0;
    try {
      for (;;) {
        let locked = false;
        for (let i = 0; i < n; i++) {
          if (wf[i] === 0) continue;
          const color = wc[i] as number;
          const cell = this.best(color);
          if (cell < 0) continue;
          occ[cell] = 0;
          this.locked[this.lockedCount++] = cell;
          const free = (wf[i] as number) - 1;
          wf[i] = free;
          // 坐满了：同色没有别的车还有空座，这个颜色本次结算不再找。
          if (free === 0) {
            let still = 0;
            for (let j = 0; j < n; j++) if (wf[j] !== 0 && wc[j] === color) still = 1;
            want[color] = still;
          }
          locks++;
          sink?.lock(i, cell, false);
          this.opened(cell);
          locked = true;
          break;
        }
        if (!locked) return locks;
      }
    } finally {
      want.fill(0);
    }
  }

  /** 复活的不受阻挡锁定：`order` 指定的等待车各自锁满，每锁一颗从最先发出的车重找。 */
  private lockUnblocked(order: readonly number[], sink: LockSink | undefined): number {
    const g = this.board.geometry;
    const { wc, wf, occ } = this;
    let locks = 0;
    for (;;) {
      let locked = false;
      for (let k = 0; k < order.length; k++) {
        const i = order[k] as number;
        if (wf[i] === 0) continue;
        const list = g.beadsByColor[wc[i] as number];
        if (list === undefined) continue;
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
        this.locked[this.lockedCount++] = bi;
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

  /** 写出新状态：指针照抄、等待车来自临时区，占用 = 源占用去掉本次锁定的珠子。 */
  private write(src: Uint8Array, so: number, dst: Uint8Array, d0: number, waiting: number): void {
    for (let i = 0; i < this.offCount; i++) dst[d0 + i] = src[so + i] as number;
    dst[d0 + this.offCount] = waiting;
    for (let i = 0; i < this.slots; i++) {
      dst[d0 + this.offWait + 2 * i] = i < waiting ? (this.wc[i] as number) : 0;
      dst[d0 + this.offWait + 2 * i + 1] = i < waiting ? (this.wf[i] as number) : 0;
    }
    const base = d0 + this.offOcc;
    const from = so + this.offOcc;
    for (let b = 0; b < this.occBytes; b++) dst[base + b] = src[from + b] as number;
    for (let i = 0; i < this.lockedCount; i++) {
      const j = this.cellBead[this.locked[i] as number] as number;
      dst[base + (j >> 3)] = (dst[base + (j >> 3)] as number) & ~(1 << (j & 7));
    }
  }

  private bumpPointer(dst: Uint8Array, d0: number, col: number, value: number): void {
    if (this.ptrBytes === 1) dst[d0 + col] = value;
    else {
      dst[d0 + 2 * col] = value & 0xff;
      dst[d0 + 2 * col + 1] = value >> 8;
    }
  }
}
