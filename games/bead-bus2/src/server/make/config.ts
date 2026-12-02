// 生效配置（B2-0010 §4）：准入时把规格与出关配置解析为完整值并冻结；子 Job、挑选、兜底与报告只读这份值。
//   组件槽（排布、加难选择、不可达策略）记名与版本；难度模型记玩家、档位区间、ε、s 与局数；骨架记版本与内部超参数。
//   `given` 列出本次参数写了的项（报告区分「本次指定」与「默认」）。配置不进规格摘要。
import type { z } from "@erp4/sdk";
import {
  DEFAULT_LAYOUT,
  DEFAULT_PATIENCE,
  DEFAULT_SEARCH,
  DIFFICULTY_MODELS,
  type HardenLimits,
  type Interval,
  LAYOUTS,
  MECHANISM_KINDS,
  type MechanismKind,
  OP_MIX,
  type OperationKey,
  type ResolvedSpec,
  SEARCH_STRATEGIES,
  SKELETON_LIMITS,
  SKELETON_VERSION,
} from "../../shared/index.ts";
import type { MakeConfigParams } from "../job-schemas.ts";
import { DEFAULT_UNREACHABLE, UNREACHABLE_POLICIES } from "./unreachable.ts";

export interface ComponentChoice {
  readonly name: string;
  readonly version: number;
}

export interface EffectiveConfig {
  readonly skeleton: {
    readonly version: number;
    readonly mix: Readonly<Record<OperationKey, number>>;
    readonly z: number;
    readonly budgets: { readonly quick_nodes: number; readonly verify_nodes: number };
  };
  readonly difficulty_model: {
    readonly name: string;
    readonly version: number;
    readonly title: string;
    readonly player: { readonly depth: number; readonly temperature: number; readonly free_dock_weight: number };
    readonly tier: string;
    readonly interval: Interval;
    readonly tolerance: number;
    readonly scale: number;
    readonly games: {
      readonly quick: number;
      readonly extra: number;
      readonly precise: number;
      readonly sequential: boolean;
    };
  };
  readonly constraints: {
    readonly blind_max: number | null;
    readonly dock_slack_min: number | null;
    /** 机制数量区间；规格不要求任何机制时为 null。 */
    readonly mechanisms: { readonly [K in MechanismKind]: Interval } | null;
  };
  readonly layout: ComponentChoice;
  readonly search: ComponentChoice;
  readonly unreachable: ComponentChoice;
  readonly stop: { readonly evaluations: number; readonly patience: number };
  /** 本次参数写了的项（如 `layout`、`stop.evaluations`、`games.quick`），其余为默认。 */
  readonly given: readonly string[];
}

type ConfigParams = z.output<typeof MakeConfigParams>;

/** 规格（已按尺寸解析）+ 出关配置 → 生效配置。组件名已由 Job 合同保证登记过。 */
export function resolveMakeConfig(spec: ResolvedSpec, params: ConfigParams | undefined): EffectiveConfig {
  const model = DIFFICULTY_MODELS.get(spec.difficulty.model);
  const plan = model.quickPlan(spec.size);
  const given: string[] = [];
  const component = <T>(
    slot: string,
    name: string | undefined,
    fallback: string,
    get: (key: string) => T & { version: number },
  ) => {
    if (name !== undefined) given.push(slot);
    const key = name ?? fallback;
    return { name: key, version: get(key).version };
  };
  const value = (path: string, own: number | undefined, fallback: number): number => {
    if (own !== undefined) given.push(path);
    return own ?? fallback;
  };
  const layout = component("layout", params?.layout?.name, DEFAULT_LAYOUT, (k) => LAYOUTS.get(k));
  const search = component("search", params?.search?.name, DEFAULT_SEARCH, (k) => SEARCH_STRATEGIES.get(k));
  const unreachable = component("unreachable", params?.unreachable?.name, DEFAULT_UNREACHABLE, (k) =>
    UNREACHABLE_POLICIES.get(k),
  );
  const stop = {
    evaluations: value("stop.evaluations", params?.stop?.evaluations, plan.evaluations),
    patience: value("stop.patience", params?.stop?.patience, DEFAULT_PATIENCE),
  };
  const games = {
    quick: value("games.quick", params?.games?.quick, plan.quick),
    extra: value("games.extra", params?.games?.extra, plan.extra),
    precise: model.games.precise,
    sequential: plan.sequential,
  };
  const mechanisms = MECHANISM_KINDS.some((k) => spec.mechanisms[k][1] > 0) ? spec.mechanisms : null;
  return {
    skeleton: {
      version: SKELETON_VERSION,
      mix: OP_MIX,
      z: SKELETON_LIMITS.z,
      budgets: { quick_nodes: SKELETON_LIMITS.quickBudget, verify_nodes: SKELETON_LIMITS.verifyBudget },
    },
    difficulty_model: {
      name: model.key,
      version: model.version,
      title: model.title,
      player: model.player,
      tier: spec.difficulty.tier,
      interval: spec.difficulty.interval,
      tolerance: model.tolerance,
      scale: model.scale,
      games,
    },
    constraints: { blind_max: spec.blindMax, dock_slack_min: spec.dockSlackMin, mechanisms },
    layout,
    search,
    unreachable,
    stop,
    given,
  };
}

/** 子 Job 参数里的生效配置 → 加难上限（骨架内部超参数取常量）。 */
export function hardenLimitsOf(
  config: { readonly search: ComponentChoice; readonly stop: { evaluations: number; patience: number } },
  games: { readonly quick: number; readonly extra: number; readonly sequential: boolean },
): HardenLimits {
  return {
    strategy: config.search.name,
    evaluations: config.stop.evaluations,
    patience: config.stop.patience,
    games: games.quick,
    extraGames: games.extra,
    sequential: games.sequential,
    ...SKELETON_LIMITS,
  };
}
