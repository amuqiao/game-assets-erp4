// 像素画链路清单（B2-0016 §7）：每条链路一个独立的出画 Job（`chains/<名>/`），底座在 `kit.ts`。新增链路在此注册，画幅和参考依据分别写入 sizes.ts 和 routes.ts；
// 画作属性 `chain` 的枚举、Job 清单都由它推出。

import { artProcedural, PROCEDURAL } from "../procedural/index.ts";
import { artChibi, CHIBI } from "./chibi/index.ts";
import { artCompose, COMPOSE } from "./compose/index.ts";
import { artIcon, ICON } from "./icon/index.ts";
import { artBeadImport, BEAD } from "./import/bead.ts";
import { artImport, artImportBatch, IMPORT } from "./import/index.ts";
import type { ChainInfo } from "./kit.ts";
import { labConvert, labPerfect, labPixelOE } from "./lab/convert.ts";
import { labDirect } from "./lab/direct.ts";
import { labBead, labSketch } from "./lab/image.ts";
import { labInstruct } from "./lab/instruct.ts";
import { artLabMatrix, MATRIX } from "./lab/matrix.ts";
import { labReference } from "./lab/reference.ts";
import { labRefine } from "./lab/refine.ts";
import { labScene } from "./lab/scene.ts";

/** 每条链路：身份与 Job（Job 接入用例在 `job-contract.test.ts`）。 */
const labs = [
  labConvert,
  labPerfect,
  labPixelOE,
  labReference,
  labDirect,
  labRefine,
  labScene,
  labInstruct,
  labBead,
  labSketch,
  { info: MATRIX, job: artLabMatrix },
] as const;
export const LAB_TYPES = new Set(labs.map((c) => c.job.type));
const CHAINS = [
  // 程序生图：标定「画面结构 → 可达难度」的工具，有自己的参数与报告（B2-0016 §5）。
  { info: PROCEDURAL, job: artProcedural },
  // 免费对照：程序 Q 版，不花钱、同种子同图（B2-0016 §7）。
  { info: CHIBI, job: artChibi },
  { info: ICON, job: artIcon },
  { info: BEAD, job: artBeadImport },
  { info: IMPORT, job: artImport },
  { info: COMPOSE, job: artCompose },
  ...labs,
] as const;

export const CHAIN_INFOS: readonly ChainInfo[] = CHAINS.map((c) => c.info);
export const CHAIN_JOBS = CHAINS.map((c) => c.job);
export { type ChainCandidate, type ChainInfo, chainParams, defineLeafChain, finishChain } from "./kit.ts";
export { artImportBatch };
