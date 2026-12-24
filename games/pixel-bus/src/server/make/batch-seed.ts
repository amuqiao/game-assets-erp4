import { high32, splitMix64 } from "../../shared/index.ts";

/** 批量正式计划和逐行预检共用种子派生，显式种子（含 0）优先。 */
export function levelEntrySeed(batchSeed: number, index: number, seed?: number): number {
  return seed ?? high32(splitMix64(BigInt(batchSeed), index + 1)[index] as bigint);
}
