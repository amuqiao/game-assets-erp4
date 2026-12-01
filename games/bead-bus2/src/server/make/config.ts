import type { z } from "@erp4/sdk";
import {
  DEFAULT_PLAYER,
  type HardenLimits,
  hardenLimits,
  isOfficialPlayer,
  MEASURE_GAMES,
  PLAYER_STRATEGY_VERSIONS,
  type PlayerConfig,
  type SizeKey,
} from "../../shared/index.ts";
import type { LevelMakeParams } from "../job-schemas.ts";

export interface PlayerRun {
  readonly config: PlayerConfig;
  readonly version: string;
}

export interface MakeConfig {
  readonly player: PlayerRun;
  readonly officialPlayer: PlayerRun;
  readonly officialGames: number;
  readonly limits: HardenLimits;
  readonly preciseGames: number;
}

export function experimentOf(config: MakeConfig): { player: PlayerRun; games: number } | undefined {
  return isOfficialPlayer(config.player.config) && config.preciseGames === config.officialGames
    ? undefined
    : { player: config.player, games: config.preciseGames };
}

/** 准入时冻结生效值，父 Job、子 Job 与报告沿用同一份配置。 */
export function resolveMakeConfig(
  size: SizeKey,
  params: Pick<z.output<typeof LevelMakeParams>, "player" | "sampling" | "search">,
): MakeConfig {
  const player = params.player ?? DEFAULT_PLAYER;
  const limits = hardenLimits(size);
  return {
    player: { config: player, version: PLAYER_STRATEGY_VERSIONS[player.strategy] },
    officialPlayer: { config: DEFAULT_PLAYER, version: PLAYER_STRATEGY_VERSIONS[DEFAULT_PLAYER.strategy] },
    officialGames: MEASURE_GAMES,
    limits: {
      ...limits,
      strategy: params.search?.strategy ?? limits.strategy,
      evaluations: params.search?.evaluations ?? limits.evaluations,
      patience: params.search?.patience ?? limits.patience,
      games: params.sampling?.quick_games ?? limits.games,
      extraGames: params.sampling?.extra_games ?? limits.extraGames,
    },
    preciseGames: params.sampling?.precise_games ?? MEASURE_GAMES,
  };
}
