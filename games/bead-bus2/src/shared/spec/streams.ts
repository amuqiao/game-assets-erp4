// 种子子流（B2-0007 §7 子流表，S5）：一切随机取自 SplitMix64 子流，子流由「父种子 + 名字」确定地派生。名字严格按
// 子流表：根种子下 `n`、`target:l2_win_rate`、`cand:<i>`；候选子流下 `start:<j>:layout`、`start:<j>:ops`、`start:<j>:mech`、
// `play:<g>`、`measure:<g>`、`deep:<g>`（全名即 `cand:<i>:start:<j>:layout`、`cand:<i>:play:<g>` 等）。排布策略不满足
// 后置条件时换子流重试，第 r 次重试（r ≥ 1）用 `start:<j>:layout#<r>`（实现补充，子流表未写重试的命名）。
//   派生：seed(parent, name) = SplitMix64(parent XOR FNV-1a-64(name)) 的第一个输出。
//   对局子流（模拟玩家的热路径，B2-0008 §1.1）：第 g 局的 32 位种子 = 子流 `<kind>:<g>` 的第一个输出的高 32 位，局内
//   第 t 个决策取 Mulberry32(该种子) 的第 t 个输出 ÷ 2³² 作均匀数（`random.ts`：热路径用 32 位随机器）。
import { SplitMix64 } from "../core/random.ts";

const MASK = (1n << 64n) - 1n;
const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;

/** 名字的 FNV-1a 64 位哈希（名字只含 ASCII）。 */
function fnv1a64(name: string): bigint {
  let h = FNV_OFFSET;
  for (let i = 0; i < name.length; i++) {
    const code = name.charCodeAt(i);
    if (code > 0x7f) throw new RangeError(`stream name must be ASCII, got ${name}`);
    h = ((h ^ BigInt(code)) * FNV_PRIME) & MASK;
  }
  return h;
}

/** 子流种子：父种子下名为 `name` 的子流。 */
export function streamSeed(parent: bigint, name: string): bigint {
  if (parent < 0n || parent > MASK) throw new RangeError(`seed must be a uint64, got ${parent}`);
  return new SplitMix64(parent ^ fnv1a64(name)).next();
}

/** 子流随机器。 */
export const stream = (parent: bigint, name: string): SplitMix64 => new SplitMix64(streamSeed(parent, name));

/** 模拟对局的子流种类：快测（公共随机数）、精测（独立）、深测。 */
export type GameStream = "play" | "measure" | "deep";

/** 第 from..from+count−1 局的 32 位对局种子（候选子流下 `<kind>:<g>`）。 */
export function gameSeeds(candidate: bigint, kind: GameStream, count: number, from = 0): Uint32Array {
  const out = new Uint32Array(count);
  for (let i = 0; i < count; i++) out[i] = stream(candidate, `${kind}:${from + i}`).nextUint32();
  return out;
}

/** 子流表（B2-0007 §7）。根种子 = `level_make` 的种子；候选种子 = `candidate(root, i)`。 */
export const STREAMS = {
  /** 取 N。 */
  n: (root: bigint): SplitMix64 => stream(root, "n"),
  /** 难度模型目标点（名字固定为 `target:l2_win_rate`，不随模型变，B2-0008 §5）。 */
  target: (root: bigint): SplitMix64 => stream(root, "target:l2_win_rate"),
  /** 第 i 个候选的根子流种子（`cand:<i>`）。 */
  candidate: (root: bigint, i: number): bigint => streamSeed(root, `cand:${i}`),
  /** 候选的第 j 个起点的排布（第 r 次重试，r = 0 为首次）。 */
  layout: (candidate: bigint, j: number, retry = 0): SplitMix64 =>
    stream(candidate, retry === 0 ? `start:${j}:layout` : `start:${j}:layout#${retry}`),
  /** 该起点加难时选操作与对象。 */
  ops: (candidate: bigint, j: number): SplitMix64 => stream(candidate, `start:${j}:ops`),
  /** 该起点机制摆放（P2）。 */
  mech: (candidate: bigint, j: number): SplitMix64 => stream(candidate, `start:${j}:mech`),
} as const;
