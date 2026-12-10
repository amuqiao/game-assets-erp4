// 付费单张链路清单（B2-0017 §4）：每条由 `definePaidChain` 推出单张 Job、批量 Job 与抽卡预览。加一条付费链路 = 链路文件
// + 这里一行；落成画作的再进画作链路清单（`../index.ts`，画作属性 `chain` 的枚举）。
import { BACKDROP_CHAIN } from "./backdrop.ts";
import { PIXEL_OPENAI_CHAIN } from "./pixel-art.ts";
import { SPRITE_CHAIN } from "./sprite-openai.ts";

export const PAID_CHAINS = [PIXEL_OPENAI_CHAIN, SPRITE_CHAIN, BACKDROP_CHAIN] as const;
/** 落成素材（角色件、背景件）的单张 Job；落成画作的在画作链路清单里。 */
export const ASSET_CHAIN_JOBS = PAID_CHAINS.filter((c) => c.product !== "artwork").map((c) => c.job);
export const PAID_BATCH_JOBS = PAID_CHAINS.map((c) => c.batch);
