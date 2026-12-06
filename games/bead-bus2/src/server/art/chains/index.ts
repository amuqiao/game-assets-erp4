// 像素画链路清单（B2-0016 §7）：每条链路一个独立的出画 Job（`chains/<名>/`），底座在 `kit.ts`。加一条链路只在这里加一行；
// 画作属性 `chain` 的枚举、Job 清单都由它推出。
import type { ChainInfo } from "./kit.ts";
import { artNoiseDither, NOISE_DITHER } from "./noise-dither/index.ts";
import { artPixelOpenai, PIXEL_OPENAI } from "./pixel-openai/pixel-art.ts";
import { artOpenaiSprite, OPENAI_SPRITE } from "./pixel-openai/sprite.ts";

/** 每条链路：身份、Job 与 Job 接入测试用的最小参数（LEAF 链路由 `job-contract.test.ts` 逐条跑；要子 Job 的链路自己补用例）。 */
const CHAINS = [
  { info: NOISE_DITHER, job: artNoiseDither, example: { candidates: 2, count: 1, seed: 7 } },
  { info: PIXEL_OPENAI, job: artPixelOpenai, example: { candidates: 1, count: 1, seed: 7 } },
  { info: OPENAI_SPRITE, job: artOpenaiSprite, example: { candidates: 1, count: 1, seed: 7 } },
] as const;

export const CHAIN_INFOS: readonly ChainInfo[] = CHAINS.map((c) => c.info);
export const CHAIN_JOBS = CHAINS.map((c) => c.job);
/** LEAF 链路的 Job 接入用例。 */
export const CHAIN_EXAMPLES: readonly { readonly type: string; readonly params: Record<string, unknown> }[] =
  CHAINS.filter((c) => "execution" in c.job && c.job.execution === "LEAF").map((c) => ({
    type: c.job.type,
    params: c.example,
  }));
export { type ChainCandidate, type ChainInfo, chainParams, defineLeafChain, finishChain } from "./kit.ts";
