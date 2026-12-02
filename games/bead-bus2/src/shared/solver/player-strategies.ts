// 游戏内模拟玩家策略（B2-0008 §7：由难度模型提供）。每个配置创建独立策略实例，共用 Player 的结算、种子和逐局计数。
import type { RuleCore } from "../rules/core.ts";
import { L2_MODEL, type Lookahead, type PlayerPolicy, PolicyCache } from "./players.ts";

export type PlayerConfig =
  | {
      readonly strategy: "lookahead";
      readonly depth: 1 | 2;
      readonly temperature: number;
      readonly free_dock_weight: number;
    }
  | { readonly strategy: "uniform" };

export const DEFAULT_PLAYER = Object.freeze({
  strategy: "lookahead",
  depth: L2_MODEL.depth,
  temperature: L2_MODEL.tau,
  free_dock_weight: L2_MODEL.lambda,
} satisfies PlayerConfig);

/** 算法语义改变时升级版本，生效配置与报告记录此值。 */
export const PLAYER_STRATEGY_VERSIONS = { lookahead: "1", uniform: "1" } as const;

export function isOfficialPlayer(config: PlayerConfig): boolean {
  return (
    config.strategy === "lookahead" &&
    config.depth === L2_MODEL.depth &&
    config.temperature === L2_MODEL.tau &&
    config.free_dock_weight === L2_MODEL.lambda
  );
}

/** 每步在合法列中均匀选取，沿用执行器提供的单个随机数。 */
class UniformPolicy implements PlayerPolicy {
  readonly visits = 0;
  readonly misses = 0;

  select(_core: RuleCore, look: Lookahead, s: Uint8Array, so: number, u: number): number {
    const count = look.expand(s, so, 0);
    if (count === 0) throw new Error("uniform policy: the position has no legal dispatch");
    return look.column(0, Math.floor(u * count));
  }
}

export function createPlayerPolicy(config: PlayerConfig, meanSeats: number): PlayerPolicy {
  switch (config.strategy) {
    case "lookahead":
      if (config.depth !== 1 && config.depth !== 2) throw new RangeError("player depth must be 1 or 2");
      if (!Number.isFinite(config.temperature) || config.temperature <= 0)
        throw new RangeError("player temperature must be finite and positive");
      if (!Number.isFinite(config.free_dock_weight) || config.free_dock_weight < 0)
        throw new RangeError("player free dock weight must be finite and nonnegative");
      return new PolicyCache(
        { depth: config.depth, tau: config.temperature, lambda: config.free_dock_weight },
        meanSeats,
      );
    case "uniform":
      return new UniformPolicy();
    default:
      throw new RangeError("unknown player strategy");
  }
}
