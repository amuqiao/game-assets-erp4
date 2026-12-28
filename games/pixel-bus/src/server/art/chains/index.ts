// 关卡画作只通过成品导入或取景加工生产，历史来源合同放在 products/artwork-history.ts。
import { artImport, artImportBatch, IMPORT } from "./import/index.ts";
import type { ChainInfo } from "./kit.ts";
import { artProcess, PROCESS } from "./process/index.ts";

const CHAINS = [
  { info: IMPORT, job: artImport },
  { info: PROCESS, job: artProcess },
] as const;

export const CHAIN_INFOS: readonly ChainInfo[] = CHAINS.map((c) => c.info);
export const CHAIN_JOBS = CHAINS.map((c) => c.job);
export type { ChainCandidate, ChainInfo } from "./kit.ts";
export { artImport, artImportBatch };
