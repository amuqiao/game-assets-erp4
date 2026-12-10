// 阶段 B：在基础关上按规格摆机制（B2-0007 §3 M1–M4，P2-11、P2-12、P2-15）。只改 `Arrangement.mech`，不改各列与 S：
//   个数    密度规格：名额区间 [round(lo·C), round(hi·C)]（C = 车队总车数）取 n，再逐个名额按权重分给各机制（一个名额
//           一个机制，双车一对算一个，与 `mech_total` 同口径）；教学规格恰 1 个。某种摆不足直接少放，不改投、不换起点。
//   顺序    双车 → 隧道 → 冰冻 → 神秘。对象在候选里按「发出时刻离 S 中点近」取前 3，由子流 `start:<j>:mech` 挑一个。
//   全部    开局位置 ≥ 2；第一次进入位置 0、1 之前已发出 ≥ 2 辆非双车的车；遮挡区间内的车不带机制。
//   双车    S 中相邻的 X、Y（列号小的在前），相邻列、开局位置不同、发 X 前等待车 ≤ 车位 − 2、加上后依赖图无环。
//           这时合组发车的锁定序列与逐个发完全相同（A3 每锁一颗从最先发出的车重找），见证照样赢。
//   隧道    先抽 T（规格 `tunnelLength`），取 T ≤ n_col − p、区间内无机制、最后一个被遮时刻至少两种颜色未锁完的载车；
//           找不到 T 依次减到下限。一列至多一个。
//   冰冻    它后面还有车、到达队首到发出之间至少隔一步；w 在 [1, min(3, 间隔)] 内抽取。教学用途只选颜色唯一的车。
//   神秘    无额外条件；教学用途只选到队首时玩家没见过的车全是它的颜色的车。
// 分到名额（Σn_k ≥ 1）却一个都没摆上返回 `short`（起点结局 `MECHANISM_SHORT`，不跑对局）。
import { DOCKS } from "../core/limits.ts";
import type { SplitMix64 } from "../core/random.ts";
import { Board, type Geometry } from "../core/rules/board.ts";
import { MECHANISM_KINDS, type MechanismKind, pairCycle } from "../core/rules/mechanisms.ts";
import { coreFor } from "../solver/solve.ts";
import type { Interval, ResolvedSpec } from "../spec/types.ts";
import type { Arrangement, Intent } from "./arrangement.ts";

/** 机制在 S 上的最少热身车数（与 `judgeMechanisms` 同口径）。 */
const WARMUP = 2;
/** 冰冻封锁窗口上限。 */
const FREEZE_MAX = 3;
/** 隧道数字区间的骨架默认（规格 `tunnel_length` 为 null 时，B2-0002 §3）。 */
export const TUNNEL_LENGTH_DEFAULT: Interval = [3, 5];
/** 每个对象从启发式前几名里挑。 */
const POOL = 3;

export type MechanismCounts = { readonly [K in MechanismKind]: number };

/** 机制个数的换算：名额区间 [a, b] = [round(lo·C), round(hi·C)]，C 为车队总车数；一个名额一个机制（双车一对算一个）。 */
export function slotRange(density: Interval, cars: number): Interval {
  return [Math.round(density[0] * cars), Math.round(density[1] * cars)];
}

/**
 * 密度规格的各机制个数（B2-0007 §3，R51），按子流顺序消耗：① 名额 n = a + below(b − a + 1)；② 逐个名额在权重 > 0 的
 * 种类里按 below(Σw) 沿 `MECHANISM_KINDS` 固定顺序累积选取。双车的个数按对计，一对占一个名额。
 */
export function drawCounts(
  density: Interval,
  weights: { readonly [K in MechanismKind]: number },
  cars: number,
  rng: SplitMix64,
): MechanismCounts {
  const [a, b] = slotRange(density, cars);
  const slots = a + rng.below(b - a + 1);
  const n: Record<MechanismKind, number> = { freeze: 0, pair: 0, mystery: 0, tunnel: 0 };
  const open = MECHANISM_KINDS.filter((k) => weights[k] > 0);
  const total = open.reduce((sum, k) => sum + weights[k], 0);
  for (let i = 0; i < slots; i++) {
    let r = rng.below(total);
    const kind = open.find((k) => {
      r -= weights[k];
      return r < 0;
    }) as MechanismKind;
    n[kind]++;
  }
  return n;
}

/** 摆放计划：名额区间、抽到的名额、各机制分到与摆上的个数，摆不上的写原因（中文短句，按机制）。 */
export interface MechanismPlan {
  /** 名额区间 [a, b]；教学规格恰 1 个，写 [1, 1]。 */
  readonly slots: Interval;
  /** 抽到的名额数（Σ 各机制分到）。 */
  readonly drawn: number;
  readonly kinds: readonly {
    readonly kind: MechanismKind;
    readonly wanted: number;
    readonly placed: number;
    /** 摆上的比分到的少时的原因，否则 null。 */
    readonly reason: string | null;
  }[];
}

/** 一个摆上的机制（终态关卡里；双车一对一条，载车是列号小的那辆）。 */
export interface MechanismItem {
  readonly kind: MechanismKind;
  /** 载车编号（`Arrangement` 的车编号，列优先）。 */
  readonly car: number;
  readonly col: number;
  /** 开局位置（0 = 队首）。 */
  readonly pos: number;
  /** 冰冻封锁窗口 w。 */
  readonly window: number | null;
  /** 隧道长度 T。 */
  readonly length: number | null;
  /** 双车同伴。 */
  readonly mate: { readonly car: number; readonly col: number; readonly pos: number } | null;
}

export type Placement =
  | { readonly ok: true; readonly arr: Arrangement; readonly counts: MechanismCounts; readonly plan: MechanismPlan }
  | { readonly ok: false; readonly detail: string };

/** 某种机制摆不上时的原因（对应各自的摆放条件，见文件头）。 */
const SHORT_REASON = (kind: MechanismKind, teach: boolean): string => {
  switch (kind) {
    case "pair":
      return "没有满足条件的相邻发车对（相邻列、开局位置不同、热身车够、等待车不超限且不成依赖环）";
    case "tunnel":
      return "没有满足条件的载车（长度内无其他机制、热身车够、被遮末刻至少两种颜色未锁完）";
    case "freeze":
      return teach
        ? "没有满足条件的车（颜色唯一、后面还有车、到队首后至少隔一步才发出）"
        : "没有满足条件的车（后面还有车、到队首后至少隔一步才发出、热身车够）";
    case "mystery":
      return teach ? "没有玩家到队首时看不到别色的车" : "没有满足热身条件的车";
  }
};

/** 终态排布里摆上的机制明细（按载车编号升序；双车一对一条）。 */
export function mechanismItems(arr: Arrangement): MechanismItem[] {
  const out: MechanismItem[] = [];
  const at = (car: number) => ({ car, col: arr.columnOf(car), pos: arr.positionOf(car) });
  for (const [car, intent] of [...arr.mech].sort((a, b) => a[0] - b[0])) {
    if (intent.kind === "pair" && intent.mate < car) continue;
    out.push({
      kind: intent.kind,
      ...at(car),
      window: intent.kind === "freeze" ? intent.w : null,
      length: intent.kind === "tunnel" ? intent.t : null,
      mate: intent.kind === "pair" ? at(intent.mate) : null,
    });
  }
  return out;
}

/** 在基础关（无机制）上摆机制；规格的机制要求须非 null。 */
export function placeMechanisms(arr: Arrangement, geometry: Geometry, spec: ResolvedSpec, rng: SplitMix64): Placement {
  const request = spec.mechanisms;
  if (request === null) throw new Error("placeMechanisms: the spec asks for no mechanisms");
  const teach = "teach" in request;
  const slots = teach ? ([1, 1] as const) : slotRange(request.density, arr.cars.length);
  const want: MechanismCounts = teach
    ? { freeze: 0, pair: 0, mystery: 0, tunnel: 0, [request.teach]: 1 }
    : drawCounts(request.density, request.weights, arr.cars.length, rng);
  const ctx = new PlaceContext(arr, geometry);
  const placed: Record<MechanismKind, number> = { freeze: 0, pair: 0, mystery: 0, tunnel: 0 };
  for (let i = 0; i < want.pair; i++) if (ctx.placePair(rng)) placed.pair++;
  for (let i = 0; i < want.tunnel; i++)
    if (ctx.placeTunnel(spec.tunnelLength ?? TUNNEL_LENGTH_DEFAULT, rng)) placed.tunnel++;
  for (let i = 0; i < want.freeze; i++) if (ctx.placeFreeze(teach, rng)) placed.freeze++;
  for (let i = 0; i < want.mystery; i++) if (ctx.placeMystery(teach, rng)) placed.mystery++;
  const wanted = MECHANISM_KINDS.reduce((s, k) => s + want[k], 0);
  const got = MECHANISM_KINDS.reduce((s, k) => s + placed[k], 0);
  if (wanted > 0 && got === 0)
    return {
      ok: false,
      detail: `分到 ${MECHANISM_KINDS.filter((k) => want[k] > 0)
        .map((k) => `${NAMES[k]} ${want[k]} 个`)
        .join("、")}，一个都没摆上`,
    };
  const plan: MechanismPlan = {
    slots: [slots[0], slots[1]],
    drawn: wanted,
    kinds: MECHANISM_KINDS.map((kind) => ({
      kind,
      wanted: want[kind],
      placed: placed[kind],
      reason: placed[kind] < want[kind] ? SHORT_REASON(kind, teach) : null,
    })),
  };
  return { ok: true, arr: arr.withMech(ctx.mech), counts: placed, plan };
}

const NAMES: { readonly [K in MechanismKind]: string } = {
  freeze: "冰冻",
  pair: "双车",
  mystery: "神秘",
  tunnel: "隧道",
};

class PlaceContext {
  readonly mech = new Map<number, Intent>();
  private readonly arr: Arrangement;
  private readonly index = new Map<number, number>();
  private readonly colOf = new Map<number, number>();
  /** S 第 i 辆发出前的等待车数。 */
  private readonly waiting: number[];
  /** 发出 i 辆之后未锁完的颜色数（i = 0..n）。 */
  private readonly colorsLeft: number[];
  private readonly middle: number;
  private readonly covered = new Set<number>();

  constructor(arr: Arrangement, geometry: Geometry) {
    this.arr = arr;
    arr.order.forEach((car, i) => {
      this.index.set(car, i);
    });
    arr.cols.forEach((c, k) => {
      for (const car of c) this.colOf.set(car, k);
    });
    this.middle = (arr.order.length - 1) / 2;
    // 基础关逐辆重放 S：合组双车不改锁定序列，所以这份时间线在摆上双车后照样成立。
    const board = new Board(
      geometry,
      arr.cols.map((c) => c.map((car) => arr.cars[car] as (typeof arr.cars)[number])),
    );
    const core = coreFor(board);
    let s = core.initial();
    this.waiting = [];
    this.colorsLeft = [colorsOf(core, s, geometry)];
    for (const car of arr.order) {
      this.waiting.push(core.waitingCount(s, 0));
      const next = core.dispatch(s, this.colOf.get(car) as number);
      if (next === null) throw new Error("placeMechanisms: the base witness is refused");
      s = next;
      this.colorsLeft.push(colorsOf(core, s, geometry));
    }
  }

  private pos(car: number): number {
    return (this.arr.cols[this.colOf.get(car) as number] as number[]).indexOf(car);
  }

  private column(car: number): number[] {
    return this.arr.cols[this.colOf.get(car) as number] as number[];
  }

  /** 车所在发车组发完后的已发车数。 */
  private after(car: number): number {
    const intent = this.mech.get(car);
    const own = this.index.get(car) as number;
    return (intent?.kind === "pair" ? Math.max(own, this.index.get(intent.mate) as number) : own) + 1;
  }

  /** 到达队首时的已发车数。 */
  private arrival(car: number): number {
    const column = this.column(car);
    const p = column.indexOf(car);
    return p === 0 ? 0 : this.after(column[p - 1] as number);
  }

  /** 开局位置 ≥ 2、没有机制、不在遮挡区间、露出前已发 ≥ 2 辆非双车的车。 */
  private eligible(car: number): boolean {
    const p = this.pos(car);
    if (p < 2 || this.mech.has(car) || this.covered.has(car)) return false;
    const enter = this.after(this.column(car)[p - 2] as number);
    let plain = 0;
    for (let i = 0; i < enter; i++) if (this.mech.get(this.arr.order[i] as number)?.kind !== "pair") plain++;
    return plain >= WARMUP;
  }

  /** 按离 S 中点的远近排序，取前 POOL 个由种子挑。 */
  private pick<T>(items: readonly T[], at: (x: T) => number, rng: SplitMix64): T | null {
    if (items.length === 0) return null;
    const sorted = [...items].sort(
      (a, b) => Math.abs(at(a) - this.middle) - Math.abs(at(b) - this.middle) || at(a) - at(b),
    );
    const pool = sorted.slice(0, POOL);
    return pool[rng.below(pool.length)] as T;
  }

  placePair(rng: SplitMix64): boolean {
    const label = String.fromCharCode(97 + [...this.mech.values()].filter((m) => m.kind === "pair").length / 2);
    const order = this.arr.order;
    const found: number[] = [];
    for (let j = 0; j + 1 < order.length; j++) {
      const x = order[j] as number;
      const y = order[j + 1] as number;
      const cx = this.colOf.get(x) as number;
      const cy = this.colOf.get(y) as number;
      if (cy !== cx + 1 || this.pos(x) === this.pos(y)) continue;
      if (!this.eligible(x) || !this.eligible(y)) continue;
      if ((this.waiting[j] as number) > DOCKS - 2) continue;
      if (this.cycleWith(x, y, label)) continue;
      found.push(j);
    }
    const j = this.pick(found, (i) => i, rng);
    if (j === null) return false;
    const x = order[j] as number;
    const y = order[j + 1] as number;
    this.mech.set(x, { kind: "pair", mate: y, label });
    this.mech.set(y, { kind: "pair", mate: x, label });
    return true;
  }

  private cycleWith(x: number, y: number, label: string): boolean {
    const labelOf = (car: number): string | undefined => {
      if (car === x || car === y) return label;
      const intent = this.mech.get(car);
      return intent?.kind === "pair" ? intent.label : undefined;
    };
    const columns = this.arr.cols.map((c) =>
      c.map((car) => {
        const base = this.arr.cars[car] as { color: string; seats: number };
        const pair = labelOf(car);
        return pair === undefined
          ? { color: base.color, seats: base.seats }
          : { color: base.color, seats: base.seats, pair };
      }),
    );
    return pairCycle(columns).length > 0;
  }

  placeTunnel(length: Interval, rng: SplitMix64): boolean {
    const draw = length[0] + rng.below(length[1] - length[0] + 1);
    const used = new Set<number>();
    for (const [car, intent] of this.mech) if (intent.kind === "tunnel") used.add(this.colOf.get(car) as number);
    for (let t = draw; t >= length[0]; t--) {
      const found: number[] = [];
      this.arr.cols.forEach((column, k) => {
        if (used.has(k)) return;
        for (let p = 2; p + t <= column.length; p++) {
          const carrier = column[p] as number;
          const members = column.slice(p, p + t);
          if (!this.eligible(carrier) || members.some((m) => this.mech.has(m) || this.covered.has(m))) continue;
          // 最后一个被遮时刻：本列已发 p + t − 2 辆，即第 p + t − 2 辆发出之前。
          const last = column[p + t - 2] as number;
          if ((this.colorsLeft[this.index.get(last) as number] as number) < 2) continue;
          found.push(carrier);
        }
      });
      const carrier = this.pick(found, (c) => this.index.get(c) as number, rng);
      if (carrier === null) continue;
      this.mech.set(carrier, { kind: "tunnel", t });
      const column = this.column(carrier);
      const p = column.indexOf(carrier);
      for (const m of column.slice(p + 1, p + t)) this.covered.add(m);
      return true;
    }
    return false;
  }

  placeFreeze(teach: boolean, rng: SplitMix64): boolean {
    const found: number[] = [];
    for (const car of this.arr.order) {
      if (!this.eligible(car)) continue;
      const column = this.column(car);
      if (column.indexOf(car) === column.length - 1) continue;
      if ((this.index.get(car) as number) - this.arrival(car) < 1) continue;
      if (
        teach &&
        this.arr.cars.filter((c) => c.color === (this.arr.cars[car] as { color: string }).color).length !== 1
      )
        continue;
      found.push(car);
    }
    const car = this.pick(found, (c) => this.index.get(c) as number, rng);
    if (car === null) return false;
    const room = Math.min(FREEZE_MAX, (this.index.get(car) as number) - this.arrival(car));
    this.mech.set(car, { kind: "freeze", w: 1 + rng.below(room) });
    return true;
  }

  placeMystery(teach: boolean, rng: SplitMix64): boolean {
    const found = this.arr.order.filter((car) => this.eligible(car) && (!teach || this.deducible(car)));
    const car = this.pick(found, (c) => this.index.get(c) as number, rng);
    if (car === null) return false;
    this.mech.set(car, { kind: "mystery" });
    return true;
  }

  /** 到达队首时，各列位置 ≥ 2 的车（玩家没见过的）是否全是它的颜色。 */
  private deducible(car: number): boolean {
    const at = this.arrival(car);
    const color = (this.arr.cars[car] as { color: string }).color;
    return this.arr.cols.every((column) => {
      const ptr = column.filter((c) => (this.index.get(c) as number) < at).length;
      return column.slice(ptr + 2).every((c) => (this.arr.cars[c] as { color: string }).color === color);
    });
  }
}

function colorsOf(core: ReturnType<typeof coreFor>, s: Uint8Array, geometry: Geometry): number {
  let n = 0;
  for (const beads of geometry.beadsByColor) if (beads.some((j) => core.beadUnlocked(s, 0, j))) n++;
  return n;
}
