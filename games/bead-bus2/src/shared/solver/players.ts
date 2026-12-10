// 模拟玩家 L1 / L2（B2-0008 §1.1、B2-0009 §3.1，R38）：同一个玩家模型，只差前瞻深度 k。
//
//   局面价值  V(s) = 已锁定珠子数 ÷ 平均座位 + λ · 空车位数（单位「车当量」）；胜局 +100，死局（没有合法发车且未胜）−100
//   动作价值  k = 1：Q(a) = V(s·a)；k = 2：Q(a) = max_b V(s·a·b)（s·a 胜取 +100、无合法发车取 −100）
//   选择      π(a | s) = exp((Q(a) − max Q) / τ) ÷ Σ
//   抽样      第 g 局第 t 个决策取该局子流的第 t 个均匀数 u，按列号升序做逆 CDF；只有一个合法发车的「强制步」也消耗 u
//   结算      按真实车队推进（结算核心）；走到胜局记 1、死局记 0
//
// 策略缓存按可见键（`RuleCore.visibleKey`）：π 只取决于可见集，所以缓存跨评估、跨起点、跨确定化世界无条件有效；只存 π，
// 不存后继（列指针随关而变）。超过上限整表清空（按条目数判，确定）。缓存只省时间，不改结果：开 / 关缓存逐局相同。
// 提前判负（`dead`）只读已证完的 D = 5 胜负表（只省步数，结果不变）。
//
// 前瞻只用根局面的可见信息（`VisibleLookahead`，P2-6）：π 只取决于可见键，缓存因此跨关、跨确定化世界有效。
import { Mulberry32 } from "../core/random.ts";
import { RuleCore } from "../core/rules/core.ts";
import { Arena } from "./arena.ts";
import { detExp } from "./detmath.ts";
import { StateTable } from "./table.ts";

/** 玩家模型参数（模型超参数，待校准，B2-0008 §6）。 */
export interface PlayerModel {
  /** 前瞻深度 k。 */
  readonly depth: 1 | 2;
  /** softmax 温度 τ（车当量）。 */
  readonly tau: number;
  /** 空车位的权重 λ（车当量）。 */
  readonly lambda: number;
}

/** 默认参数（暂定，Q8-9：k = 2、τ = 0.5、λ = 1）。 */
export const PLAYER_TAU = 0.5;
export const PLAYER_LAMBDA = 1;
export const L1_MODEL: PlayerModel = { depth: 1, tau: PLAYER_TAU, lambda: PLAYER_LAMBDA };
export const L2_MODEL: PlayerModel = { depth: 2, tau: PLAYER_TAU, lambda: PLAYER_LAMBDA };

/** 胜局与死局的价值。 */
export const WIN_VALUE = 100;

/** 策略缓存的条目上限（B2-0009 §6）：超过整表清空。 */
export const POLICY_CACHE_LIMIT = 2_000_000;

const TWO_POW_32 = 4294967296;

/**
 * 前瞻用的局面推进（B2-0008 §1.1）。P1 就是真实结算核心；P2 的信念局面实现同一接口：只读可见信息，不调真实车队。
 * 后继写进第 `level` 层（0 = s 的后继，1 = 后继的后继），按列号升序。
 */
export interface Lookahead {
  readonly columns: number;
  /** 车位数（前瞻里的空车位 = docks − 等待车数）。 */
  readonly docks: number;
  /** 把 (src, so) 的合法后继写进第 `level` 层，返回个数。 */
  expand(src: Uint8Array, so: number, level: number): number;
  /** 第 `level` 层第 i 个合法后继的列号（i < expand 的返回值）。 */
  column(level: number, i: number): number;
  readonly buf: Uint8Array;
  /** 第 `level` 层列 `col` 的后继在 `buf` 里的偏移。 */
  offset(level: number, col: number): number;
  isWin(buf: Uint8Array, off: number): boolean;
  /** 有没有合法发车（没有且未胜即死局）。 */
  hasLegal(buf: Uint8Array, off: number): boolean;
  /** 已锁定的珠子数。 */
  locked(buf: Uint8Array, off: number): number;
  waiting(buf: Uint8Array, off: number): number;
}

/** 对局执行器使用的选车策略。每步接收同一个均匀随机数，缓存由策略实例独立持有。 */
export interface PlayerPolicy {
  readonly visits: number;
  readonly misses: number;
  select(core: RuleCore, look: Lookahead, s: Uint8Array, so: number, u: number): number;
}

/**
 * 前瞻（B2-0008 §1.1、P2-6）：只用玩家在根局面 s 能看到的信息。
 *
 * - 两步前瞻发出的车都在 s 的位置 0、1（每步每列至多前进一辆，双车两列各一辆），所以结算只读这些车；其中对玩家隐藏的
 *   （神秘、被遮）换成幻影色（`colorCount`，不锁任何珠子）、1 座，经私有核心的 `useFleet` 写进副本。
 * - 合法性：展开用结算核心的 `canDispatch`——位置 0、1 的车的冰冻数与双车同伴是否在队首，玩家都能推出（同伴不在可见
 *   范围就一定不在队首）。叶子上新露到队首的车（s 的位置 ≥ 2）门槛未知，按「可发」（空车位 ≥ 1）；可见车的同伴在 s
 *   时不可见、而同伴列已前进 ≥ 2 辆时，同伴可能已到队首，也按「可发」（空车位 ≥ 2）。
 * - 没有隐藏车的关不建副本，直接用传入的核心；没有机制的关上述合法性与结算核心逐字节相同。
 */
export class VisibleLookahead implements Lookahead {
  readonly core: RuleCore;
  readonly columns: number;
  readonly docks: number;
  /** 传入的核心（读它的车队：真实车队或 L3 的确定化车队）。 */
  private readonly source: RuleCore;
  private readonly arena: Arena;
  private readonly total: number;
  private readonly colors: Uint8Array[] | null;
  private readonly seats: Uint8Array[] | null;
  /** 根局面 s 的各列指针（叶子判门槛是否可见）。 */
  private readonly root: Int32Array;

  constructor(source: RuleCore) {
    this.source = source;
    this.columns = source.columns;
    this.docks = source.docks;
    const board = source.board;
    if (board.hidden) {
      this.core = new RuleCore(board, { docks: source.docks, slots: source.slots });
      this.colors = board.carColor.map((a) => new Uint8Array(a.length));
      this.seats = board.carSeats.map((a) => new Uint8Array(a.length));
      this.core.useFleet(this.colors, this.seats);
    } else {
      this.core = source;
      this.colors = null;
      this.seats = null;
    }
    this.arena = new Arena(this.core, 2);
    this.total = board.geometry.beads;
    this.root = new Int32Array(this.columns);
  }

  get buf(): Uint8Array {
    return this.arena.buf;
  }

  expand(src: Uint8Array, so: number, level: number): number {
    if (level === 0) this.observe(src, so);
    return this.arena.expand(src, so, level, false);
  }

  /** 记下根局面：各列指针；有隐藏车时把位置 0、1 的车按玩家所见写进副本。 */
  private observe(src: Uint8Array, so: number): void {
    const { source, colors, seats } = this;
    for (let k = 0; k < this.columns; k++) {
      const ptr = source.pointer(src, so, k);
      this.root[k] = ptr;
      if (colors === null || seats === null) continue;
      const c = colors[k] as Uint8Array;
      const f = seats[k] as Uint8Array;
      for (let p = 0; p < 2 && ptr + p < c.length; p++) {
        const hidden = source.isHidden(src, so, k, p);
        c[ptr + p] = hidden ? source.colorCount : source.fleetColor(k, ptr + p);
        f[ptr + p] = hidden ? 1 : source.fleetSeats(k, ptr + p);
      }
    }
  }

  column(level: number, i: number): number {
    return this.arena.order[level * this.columns + i] as number;
  }

  offset(level: number, col: number): number {
    return this.arena.offset(level, col);
  }

  isWin(buf: Uint8Array, off: number): boolean {
    return this.core.isWin(buf, off);
  }

  hasLegal(buf: Uint8Array, off: number): boolean {
    for (let k = 0; k < this.columns; k++) if (this.mayDispatch(buf, off, k)) return true;
    return false;
  }

  /** 按根局面的可见信息，列 k 在 (buf, off) 能否发车（门槛未知的按「可发」）。 */
  mayDispatch(buf: Uint8Array, off: number, k: number): boolean {
    const core = this.core;
    const free = this.docks - core.waitingCount(buf, off);
    if (free <= 0 || core.remaining(buf, off, k) <= 0) return false;
    const ptr = core.pointer(buf, off, k);
    if (ptr - (this.root[k] as number) >= 2) return true;
    const freeze = core.freezeAt(k, ptr);
    if (freeze > 0 && freeze > core.dispatched(buf, off)) return false;
    const partner = core.pairColAt(k, ptr);
    if (partner < 0) return true;
    if (free < 2) return false;
    const mate = core.pairIndexAt(k, ptr);
    const moved = core.pointer(buf, off, partner) - (this.root[partner] as number);
    // 同伴在 s 时可见：确知它此刻是否在队首；不可见：同伴列已前进 ≥ 2 辆时可能在队首。
    return mate - (this.root[partner] as number) < 2 ? core.pointer(buf, off, partner) === mate : moved >= 2;
  }

  locked(buf: Uint8Array, off: number): number {
    return this.total - this.core.unlockedBeads(buf, off);
  }

  waiting(buf: Uint8Array, off: number): number {
    return this.core.waitingCount(buf, off);
  }
}

/** 有没有合法发车（含机制门槛，`RuleCore.canDispatch`）。 */
export function hasLegal(core: RuleCore, s: Uint8Array, so: number): boolean {
  if (core.waitingCount(s, so) >= core.docks) return false;
  for (let k = 0; k < core.columns; k++) if (core.canDispatch(s, so, k)) return true;
  return false;
}

/**
 * 策略缓存（按可见键，B2-0009 §3.1）。`meanSeats`（珠子数 ÷ 车数）是价值函数的单位，同一候选的各关相同；`visits` 是
 * 查询次数，`misses` 是新算的局面数（基准的「新局面占访问比例」= misses ÷ visits）。
 */
export class PolicyCache implements PlayerPolicy {
  readonly model: PlayerModel;
  readonly meanSeats: number;
  readonly limit: number;
  visits = 0;
  misses = 0;
  private table: StateTable | null = null;
  private probs = new Float64Array(0);
  private key: Uint8Array | null = null;
  private columns = 0;
  private readonly q: Float64Array;

  constructor(model: PlayerModel, meanSeats: number, limit = POLICY_CACHE_LIMIT) {
    if (!(meanSeats > 0)) throw new RangeError(`meanSeats must be > 0, got ${meanSeats}`);
    if (!(model.tau > 0)) throw new RangeError(`tau must be > 0, got ${model.tau}`);
    this.model = model;
    this.meanSeats = meanSeats;
    this.limit = limit;
    this.q = new Float64Array(64);
  }

  /** 缓存里的局面数。 */
  get size(): number {
    return this.table?.size ?? 0;
  }

  /** 第 `at` 条策略选列 `col` 的概率。 */
  prob(at: number, col: number): number {
    return this.probs[at * this.columns + col] as number;
  }

  select(core: RuleCore, look: Lookahead, s: Uint8Array, so: number, u: number): number {
    return this.choose(this.policy(core, look, s, so), u);
  }

  /**
   * π(· | s) 的条目编号（`prob(at, col)` 读概率）。`core` 给可见键，`look` 算策略；调用方保证 s 未胜且有合法发车。
   */
  policy(core: RuleCore, look: Lookahead, s: Uint8Array, so: number): number {
    this.visits++;
    if (this.key === null || this.table === null) {
      this.key = new Uint8Array(core.visibleWidth);
      this.columns = core.columns;
      this.table = new StateTable(core.visibleWidth);
    } else if (this.key.length !== core.visibleWidth || this.columns !== core.columns)
      throw new Error("policy cache: the visible key layout changed");
    core.visibleKey(s, so, this.key, 0);
    const found = this.table.find(this.key, 0);
    if (found >= 0) return found;
    this.misses++;
    if (this.table.size >= this.limit) this.table = new StateTable(this.key.length);
    const id = this.table.insert(this.key, 0);
    const K = this.columns;
    if ((id + 1) * K > this.probs.length) {
      const grown = new Float64Array(Math.max(1024, this.probs.length * 2, (id + 1) * K));
      grown.set(this.probs);
      this.probs = grown;
    }
    this.compute(look, s, so, id * K);
    return id;
  }

  /** 局面价值（未胜、有合法发车的局面）。 */
  private value(look: Lookahead, buf: Uint8Array, off: number): number {
    return look.locked(buf, off) / this.meanSeats + this.model.lambda * (look.docks - look.waiting(buf, off));
  }

  /** V 含胜负：胜 +100、死局 −100。 */
  private leaf(look: Lookahead, buf: Uint8Array, off: number): number {
    if (look.isWin(buf, off)) return WIN_VALUE;
    if (!look.hasLegal(buf, off)) return -WIN_VALUE;
    return this.value(look, buf, off);
  }

  private compute(look: Lookahead, s: Uint8Array, so: number, at: number): void {
    const K = this.columns;
    this.probs.fill(0, at, at + K);
    const n = look.expand(s, so, 0);
    if (n === 0) throw new Error("policy: the position has no legal dispatch");
    const q = this.q;
    let max = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < n; i++) {
      const col = look.column(0, i);
      const off = look.offset(0, col);
      let v: number;
      if (this.model.depth === 1 || look.isWin(look.buf, off) || !look.hasLegal(look.buf, off))
        v = this.leaf(look, look.buf, off);
      else {
        const m = look.expand(look.buf, off, 1);
        v = Number.NEGATIVE_INFINITY;
        for (let j = 0; j < m; j++) {
          const w = this.leaf(look, look.buf, look.offset(1, look.column(1, j)));
          if (w > v) v = w;
        }
      }
      q[i] = v;
      if (v > max) max = v;
    }
    let z = 0;
    for (let i = 0; i < n; i++) {
      const w = detExp(((q[i] as number) - max) / this.model.tau);
      q[i] = w;
      z += w;
    }
    for (let i = 0; i < n; i++) this.probs[at + look.column(0, i)] = (q[i] as number) / z;
  }

  /** 按列号升序做逆 CDF：u ∈ [0, 1)。浮点累加不到 1 时取最后一个概率为正的列。 */
  choose(at: number, u: number): number {
    const K = this.columns;
    const base = at * K;
    let acc = 0;
    let last = -1;
    for (let col = 0; col < K; col++) {
      const p = this.probs[base + col] as number;
      if (p <= 0) continue;
      last = col;
      acc += p;
      if (u < acc) return col;
    }
    if (last < 0) throw new Error("policy: no column has a positive probability");
    return last;
  }
}

/** 一批对局的结果：逐局胜负（成对比较要用）与胜局数。 */
export interface Games {
  readonly perGame: Uint8Array;
  readonly wins: number;
}

/** 对局的走法：真实推进的核心 + 前瞻 + 策略缓存。 */
export class Player {
  readonly core: RuleCore;
  readonly look: Lookahead;
  readonly cache: PlayerPolicy;
  private a: Uint8Array;
  private b: Uint8Array;

  constructor(core: RuleCore, cache: PlayerPolicy, look: Lookahead = new VisibleLookahead(core)) {
    this.core = core;
    this.look = look;
    this.cache = cache;
    this.a = new Uint8Array(core.width);
    this.b = new Uint8Array(core.width);
  }

  /**
   * 从 `start` 起按策略走到终局：胜 true、负 false。`rng` 每个决策取一个均匀数（强制步也取）；`dead` 判已证的死局
   * （提前判负）；给了 `path` 时把走过的列号依次推进去（测试用）。
   */
  playFrom(start: Uint8Array, rng: Mulberry32, dead?: (s: Uint8Array) => boolean, path?: number[]): boolean {
    const { core, look, cache } = this;
    this.a.set(start);
    for (;;) {
      const s = this.a;
      if (core.isWin(s, 0)) return true;
      if (dead?.(s) === true) return false;
      if (!hasLegal(core, s, 0)) return false;
      const col = cache.select(core, look, s, 0, rng.next() / TWO_POW_32);
      if (core.dispatchInto(s, 0, col, this.b, 0) < 0) throw new Error(`play: the chosen column ${col} is refused`);
      path?.push(col);
      [this.a, this.b] = [this.b, this.a];
    }
  }

  /** 第 from..from+count−1 局（`seeds[g]` 是第 g 局的 32 位种子）。 */
  play(seeds: Uint32Array, from: number, count: number, dead?: (s: Uint8Array) => boolean): Games {
    if (from < 0 || from + count > seeds.length)
      throw new RangeError(`games ${from}..${from + count} exceed the seeds`);
    const perGame = new Uint8Array(count);
    const root = this.core.initial();
    let wins = 0;
    for (let i = 0; i < count; i++) {
      const won = this.playFrom(root, new Mulberry32(seeds[from + i] as number), dead);
      perGame[i] = won ? 1 : 0;
      if (won) wins++;
    }
    return { perGame, wins };
  }
}

/** 关卡的平均座位（价值函数的单位）：珠子数 ÷ 车数。 */
export const meanSeatsOf = (core: RuleCore): number => core.board.geometry.beads / core.board.cars;
