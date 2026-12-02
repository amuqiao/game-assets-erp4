import type { z } from "@erp4/sdk";
import { type HardenLimits, hardenLimits, type SizeKey } from "../../shared/index.ts";
import type { LevelMakeParams } from "../job-schemas.ts";

export interface MakeConfig {
  readonly limits: HardenLimits;
}

/** 准入时冻结生效值，父 Job、子 Job 与报告沿用同一份配置。 */
export function resolveMakeConfig(
  size: SizeKey,
  params: Pick<z.output<typeof LevelMakeParams>, "sampling" | "search">,
): MakeConfig {
  const limits = hardenLimits(size);
  return {
    limits: {
      ...limits,
      strategy: params.search?.strategy ?? limits.strategy,
      evaluations: params.search?.evaluations ?? limits.evaluations,
      patience: params.search?.patience ?? limits.patience,
      games: params.sampling?.quick_games ?? limits.games,
      extraGames: params.sampling?.extra_games ?? limits.extraGames,
    },
  };
}
