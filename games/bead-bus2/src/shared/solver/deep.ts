// 深测：L3 搜索玩家与信息代价（B2-0008 §1.1–§1.2、B2-0009 §3.2）。只在基准与校准时跑，不进生产。
//
//   每个决策点（合法发车 ≥ 2；只有一个时直接走）：对合法发车跑 B 次模拟，按 UCB1（常数 c）分配；每次模拟先确定化——
//   把当前局面位置 ≥ 2 的车（看不见的那部分）随机重排回各列位置 ≥ 2（Fisher–Yates，保持各列车数与车队多重集）——再在这个
//   世界里用 L2 策略从该发车之后走到终局计胜负；选平均胜率最高的发车（同分列号小）。
//   L3ᶠ（`full`）：同一函数、同一子流，跳过重排（直接用真实车队）；信息代价 = L3ᶠ − L3。
//
// 确定化不改状态编码：结算核心发车时才读车队数组，所以拿一份可写的车队副本交给第二个核心（`RuleCore.useFleet`），每次
// 模拟把真实车队拷进去再重排，状态字节照样接着推进。rollout 共用 L2 的策略缓存（可见键在确定化世界里同样有效）。
// 随机数：第 g 局一个 32 位随机器（子流 `deep:<g>`），UCB 的未试动作按列号先试，确定化与 rollout 的抽样依次取它的输出。

import { DOCKS } from "../limits.ts";
import { Mulberry32 } from "../random.ts";
import type { Board } from "../rules/board.ts";
import { RuleCore } from "../rules/core.ts";
import { Arena } from "./arena.ts";
import { detLn } from "./detmath.ts";
import { type Games, hasLegal, Player, type PolicyCache } from "./players.ts";

/** L3 的参数（暂定，B2-0008 §4、B2-0009 §6：每决策 64 次模拟、UCB 常数 1、深测 32 局）。 */
export interface DeepOptions {
  /** 每个决策点的模拟次数 B。 */
  readonly budget: number;
  /** UCB1 常数 c。 */
  readonly ucb: number;
}

export const DEEP_DEFAULTS: DeepOptions & { readonly games: number } = { budget: 64, ucb: 1, games: 32 };

/**
 * L3（`full = false`）或 L3ᶠ（`full = true`）的第 from..from+count−1 局。`cache` 是 L2 模型的策略缓存（与 L3、L3ᶠ 共用）。
 */
export function playDeep(
  board: Board,
  cache: PolicyCache,
  seeds: Uint32Array,
  from: number,
  count: number,
  full: boolean,
  options: DeepOptions = DEEP_DEFAULTS,
): Games {
  if (cache.model.depth !== 2) throw new Error("playDeep: rollouts use the L2 policy");
  const truth = new RuleCore(board, { docks: DOCKS });
  const sim = new RuleCore(board, { docks: DOCKS });
  const colors = board.carColor.map((a) => Uint8Array.from(a));
  const seats = board.carSeats.map((a) => Uint8Array.from(a));
  sim.useFleet(colors, seats);
  const rollout = new Player(sim, cache);
  const arena = new Arena(truth, 1);
  const K = truth.columns;
  const W = truth.width;
  const visits = new Float64Array(K);
  const wins = new Float64Array(K);
  const hidden: number[] = [];
  const perGame = new Uint8Array(count);
  let won = 0;
  for (let i = 0; i < count; i++) {
    const rng = new Mulberry32(seeds[from + i] as number);
    let s = truth.initial();
    for (;;) {
      if (truth.isWin(s, 0)) {
        perGame[i] = 1;
        won++;
        break;
      }
      if (!hasLegal(truth, s, 0)) break;
      const n = arena.expand(s, 0, 0, false);
      if (n === 1) {
        const col = arena.order[0] as number;
        s = arena.buf.slice(arena.offset(0, col), arena.offset(0, col) + W);
        continue;
      }
      // 看不见的车：各列位置 ≥ 2（开局序号 ≥ 指针 + 2）。
      hidden.length = 0;
      for (let k = 0; k < K; k++) {
        const ptr = truth.pointer(s, 0, k);
        for (let at = ptr + 2; at < (board.carColor[k] as Uint8Array).length; at++) hidden.push(k, at);
      }
      visits.fill(0);
      wins.fill(0);
      for (let b = 0; b < options.budget; b++) {
        const a = selectUcb(visits, wins, n, b, options.ucb);
        for (let k = 0; k < K; k++) {
          (colors[k] as Uint8Array).set(board.carColor[k] as Uint8Array);
          (seats[k] as Uint8Array).set(board.carSeats[k] as Uint8Array);
        }
        if (!full) shuffleHidden(colors, seats, hidden, rng);
        const col = arena.order[a] as number;
        const child = arena.buf.subarray(arena.offset(0, col), arena.offset(0, col) + W);
        visits[a] = (visits[a] as number) + 1;
        if (rollout.playFrom(child, rng)) wins[a] = (wins[a] as number) + 1;
      }
      let best = 0;
      for (let a = 1; a < n; a++)
        if ((wins[a] as number) / (visits[a] as number) > (wins[best] as number) / (visits[best] as number)) best = a;
      const col = arena.order[best] as number;
      s = arena.buf.slice(arena.offset(0, col), arena.offset(0, col) + W);
    }
  }
  return { perGame, wins: won };
}

/** UCB1：先按列号试未试过的动作，之后取 mean + c·√(ln b ÷ N) 最大者（同分取先者）。 */
function selectUcb(visits: Float64Array, wins: Float64Array, n: number, b: number, c: number): number {
  for (let a = 0; a < n; a++) if (visits[a] === 0) return a;
  const log = detLn(b);
  let best = 0;
  let top = Number.NEGATIVE_INFINITY;
  for (let a = 0; a < n; a++) {
    const nA = visits[a] as number;
    const u = (wins[a] as number) / nA + c * Math.sqrt(log / nA);
    if (u > top) {
      top = u;
      best = a;
    }
  }
  return best;
}

/** 把 `hidden`（[列, 序号] 成对）位置上的车随机重排（Fisher–Yates，颜色与座位一起换）。 */
function shuffleHidden(colors: Uint8Array[], seats: Uint8Array[], hidden: readonly number[], rng: Mulberry32): void {
  const m = hidden.length / 2;
  for (let i = m - 1; i > 0; i--) {
    const j = rng.below(i + 1);
    const k1 = hidden[2 * i] as number;
    const i1 = hidden[2 * i + 1] as number;
    const k2 = hidden[2 * j] as number;
    const i2 = hidden[2 * j + 1] as number;
    const c1 = colors[k1] as Uint8Array;
    const c2 = colors[k2] as Uint8Array;
    const s1 = seats[k1] as Uint8Array;
    const s2 = seats[k2] as Uint8Array;
    const c = c1[i1] as number;
    const t = s1[i1] as number;
    c1[i1] = c2[i2] as number;
    s1[i1] = s2[i2] as number;
    c2[i2] = c;
    s2[i2] = t;
  }
}

/** 测试用：一次确定化（拷真实车队并重排第 `ptrs` 指针下位置 ≥ 2 的车），返回新的车队数组。 */
export function determinize(
  board: Board,
  ptrs: readonly number[],
  rng: Mulberry32,
): { colors: Uint8Array[]; seats: Uint8Array[] } {
  const colors = board.carColor.map((a) => Uint8Array.from(a));
  const seats = board.carSeats.map((a) => Uint8Array.from(a));
  const hidden: number[] = [];
  ptrs.forEach((ptr, k) => {
    for (let at = ptr + 2; at < (colors[k] as Uint8Array).length; at++) hidden.push(k, at);
  });
  shuffleHidden(colors, seats, hidden, rng);
  return { colors, seats };
}
