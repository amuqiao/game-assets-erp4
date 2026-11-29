// 种子随机器（ADR-0028 §2）：只用这里的两种，同种子同输出。
// - SplitMix64（B2-0002 A4、B2-0006 §1–§2）：64 位，BigInt 运算；A4 重排、种子流、批量 plan 的显式种子、搜索里的
//   每一步随机选择都用它（每种子至多几百次调用，BigInt 的开销可以忽略）。
// - Mulberry32：32 位整数运算，只给蒙特卡洛这种每局几十步、每次上千局的热路径用；种子由 SplitMix64 派生。

const MASK = (1n << 64n) - 1n;
const GOLDEN = 0x9e3779b97f4a7c15n;
const TWO_POW_32 = 4294967296;

/** 流式 SplitMix64：第 k 次 `next()` 等于 `splitMix64(seed, k + 1)` 的最后一个输出。 */
export class SplitMix64 {
  private state: bigint;

  constructor(seed: bigint) {
    if (seed < 0n || seed > MASK) throw new RangeError(`seed must be a uint64, got ${seed}`);
    this.state = seed;
  }

  next(): bigint {
    this.state = (this.state + GOLDEN) & MASK;
    let z = this.state;
    z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK;
    z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK;
    return z ^ (z >> 31n);
  }

  /** `[0, bound)` 的整数：`next() mod bound`（A4 原文的取法，D2:315）。 */
  below(bound: number): number {
    if (!Number.isSafeInteger(bound) || bound < 1) throw new RangeError(`bound must be ≥ 1, got ${bound}`);
    return Number(this.next() % BigInt(bound));
  }

  /** 下一个输出的高 32 位：给 32 位随机器做种子。 */
  nextUint32(): number {
    return high32(this.next());
  }
}

/** 从 `seed` 起的前 `count` 个 64 位输出（第 0 个即标准 SplitMix64 的第一个输出）。 */
export function splitMix64(seed: bigint, count: number): bigint[] {
  const rng = new SplitMix64(seed);
  return Array.from({ length: count }, () => rng.next());
}

/** 64 位输出的高 32 位：给只收 32 位种子的参数用（`level_make.seed`）。 */
export const high32 = (value: bigint): number => Number(value >> 32n);

/** Mulberry32：32 位种子随机器，只给热路径用（蒙特卡洛的走法选择）。 */
export class Mulberry32 {
  private state: number;

  constructor(seed: number) {
    if (!Number.isSafeInteger(seed) || seed < 0 || seed >= TWO_POW_32)
      throw new RangeError(`seed must be a uint32, got ${seed}`);
    this.state = seed;
  }

  /** 下一个 uint32。 */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }

  /** `[0, bound)` 的整数（`bound` 很小，乘积是精确的二进制小数，两端结果一致）。 */
  below(bound: number): number {
    return Math.floor((this.next() / TWO_POW_32) * bound);
  }
}
