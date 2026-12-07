// 像素画链路清单（B2-0016 §7）：每条链路一个独立的出画 Job（`chains/<名>/`），底座在 `kit.ts`。加一条链路只在这里加一行；
// 画作属性 `chain` 的枚举、Job 清单都由它推出。

import { artCellular, CELLULAR } from "./cellular/index.ts";
import { artChibi, CHIBI } from "./chibi/index.ts";
import { artImport, IMPORT } from "./import/index.ts";
import type { ChainInfo } from "./kit.ts";
import { artLlmGrid, artLlmShapes, LLM_GRID, LLM_SHAPES } from "./llm/index.ts";
import { artNoiseDither, NOISE_DITHER } from "./noise-dither/index.ts";
import { artPixelOpenai, PIXEL_OPENAI } from "./pixel-openai/pixel-art.ts";
import { artOpenaiSprite, OPENAI_SPRITE } from "./pixel-openai/sprite.ts";
import { artPatternMotif, PATTERN_MOTIF } from "./pixel-sprite/pattern-motif.ts";
import { artSdfSprite, SDF_SPRITE } from "./pixel-sprite/sdf-sprite.ts";
import { artPixelize, PIXELIZE } from "./pixelize/index.ts";
import { artTileQuilt, TILE_QUILT } from "./tile-quilt/index.ts";
import { artWfc, WFC } from "./wfc/index.ts";

/** 每条链路：身份、Job 与 Job 接入测试用的最小参数（LEAF 链路由 `job-contract.test.ts` 逐条跑；要子 Job 的链路自己补用例）。 */
const CHAINS = [
  { info: NOISE_DITHER, job: artNoiseDither, example: { candidates: 1, count: 1, seed: 7 } },
  { info: CHIBI, job: artChibi, example: { candidates: 1, count: 1, seed: 7 } },
  // 文本模型链路要 `texts.generate` 子 Job，接入用例在 `job-contract.test.ts` 自带替身。
  { info: LLM_SHAPES, job: artLlmShapes, example: { candidates: 1, count: 1, seed: 7 } },
  { info: LLM_GRID, job: artLlmGrid, example: { candidates: 1, count: 1, seed: 7 } },
  // 证据 ev-1 由接入测试给（一张不透明插画夹具）。
  { info: PIXELIZE, job: artPixelize, example: { evidence: ["ev-1"], candidates: 1, count: 1, seed: 7 } },
  { info: TILE_QUILT, job: artTileQuilt, example: { candidates: 1, count: 1, seed: 7 } },
  { info: PIXEL_OPENAI, job: artPixelOpenai, example: { candidates: 1, count: 1, seed: 7 } },
  { info: OPENAI_SPRITE, job: artOpenaiSprite, example: { candidates: 1, count: 1, seed: 7 } },
  { info: WFC, job: artWfc, example: { candidates: 1, count: 1, seed: 7 } },
  { info: CELLULAR, job: artCellular, example: { candidates: 1, count: 1, seed: 7 } },
  { info: SDF_SPRITE, job: artSdfSprite, example: { candidates: 1, count: 1, seed: 7 } },
  { info: PATTERN_MOTIF, job: artPatternMotif, example: { candidates: 1, count: 1, seed: 7 } },
  // 导入的原图随参数传入，接入用例在 `chains/import.test.ts` 自带原图。
  { info: IMPORT, job: artImport, example: null },
] as const;

export const CHAIN_INFOS: readonly ChainInfo[] = CHAINS.map((c) => c.info);
export const CHAIN_JOBS = CHAINS.map((c) => c.job);
/** LEAF 链路的 Job 接入用例。 */
export const CHAIN_EXAMPLES: readonly { readonly type: string; readonly params: Record<string, unknown> }[] =
  CHAINS.flatMap((c) =>
    "execution" in c.job && c.job.execution === "LEAF" && c.example !== null
      ? [{ type: c.job.type, params: c.example }]
      : [],
  );
export { type ChainCandidate, type ChainInfo, chainParams, defineLeafChain, finishChain } from "./kit.ts";
