// SplitMix64（B2-0002 A4、B2-0006 §1–§2）：64 位确定随机流，种子流与批量 plan 的显式种子都用它。纯函数，BigInt 运算。

const MASK = (1n << 64n) - 1n;
const GOLDEN = 0x9e3779b97f4a7c15n;

/** 从 `seed` 起的前 `count` 个 64 位输出（第 0 个即标准 SplitMix64 的第一个输出）。 */
export function splitMix64(seed: bigint, count: number): bigint[] {
  if (seed < 0n || seed > MASK) throw new RangeError(`seed must be a uint64, got ${seed}`);
  const outputs: bigint[] = [];
  let state = seed;
  for (let i = 0; i < count; i++) {
    state = (state + GOLDEN) & MASK;
    let z = state;
    z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK;
    z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK;
    outputs.push(z ^ (z >> 31n));
  }
  return outputs;
}

/** 64 位输出的高 32 位：给只收 32 位种子的参数用（`level_make.seed`）。 */
export const high32 = (value: bigint): number => Number(value >> 32n);
