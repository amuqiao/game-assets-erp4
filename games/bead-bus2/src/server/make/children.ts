// 出关的两种叶子子 Job 的执行体（B2-0010 §1–§2，R35）：`level_build`（一个候选：排布策略 → 受控加难 → 快档读数）与
// `level_measure`（一个候选的精测，可选深测），各经 `ctx.compute` 在线程池跑一个任务（每个子 Job 同一时刻最多一个
// compute 任务，§6）。这里把共用核心的结果换成 Job 结果的线上形态（snake_case、可 JSON）：加难轨迹只留被接受的步
// （报告「加难轨迹」只写选中候选被接受的操作），撤回只留按原因的计数（候选表用）。
import type { GameContext, z } from "@erp4/sdk";
import { type HardenResult, resolveSpec, type SizeKey } from "../../shared/index.ts";
import type { LevelBuildParams, LevelBuildResult, LevelMeasureParams, LevelMeasureResult } from "../job-schemas.ts";
import { levelBuildTask, levelMeasureTask, type MeasureOutput } from "../search/index.ts";

type BuildParams = z.output<typeof LevelBuildParams>;
type MeasureParams = z.output<typeof LevelMeasureParams>;

/** 加难结果 → `level_build` 的结果。 */
export function buildResultOf(index: number, result: HardenResult): z.output<typeof LevelBuildResult> {
  if (result.status !== "BUILT")
    return { index, status: result.status, detail: result.detail, evaluations: result.evaluations };
  const r = result.retractions;
  return {
    index,
    status: "BUILT",
    layout: result.layout,
    start: result.start,
    starts: result.starts,
    columns: result.columns.map((column) => column.map((car) => ({ color: car.color, seats: car.seats }))),
    witness: [...result.witness],
    quick: { ...result.quick },
    extra: result.extra === null ? null : { ...result.extra },
    loss: result.loss.loss,
    direction: result.loss.direction,
    reached: result.reached,
    base_loss: result.baseLoss,
    evaluations: result.evaluations,
    retractions: {
      unsolvable: r.UNSOLVABLE,
      budget_exhausted: r.BUDGET_EXHAUSTED,
      constraint: r.CONSTRAINT,
      loss_up: r.LOSS_UP,
      crossed: r.CROSSED,
    },
    extra_tests: result.extraTests,
    hard_ends: result.startEnds.filter((e) => e === "HARD").length,
    cache: { ...result.cache },
    dock_checks: { ...result.dockChecks },
    trace: result.trace
      .filter((step) => step.accepted)
      .map((step) => ({
        evaluation: step.evaluation,
        start: step.start,
        op: step.op,
        target: step.target,
        k: step.k,
        wins: step.wins as number,
        games: step.games as number,
        loss: step.loss as number,
        extra: step.extra,
        solver_witness: step.solverWitness,
      })),
    violations: [...result.constraints.violations],
  };
}

/** 精测结果 → `level_measure` 的结果。 */
export function measureResultOf(index: number, output: MeasureOutput): z.output<typeof LevelMeasureResult> {
  const result = output.precise;
  const deep =
    output.deep === null
      ? null
      : {
          l3: { wins: output.deep.l3.wins, games: output.deep.l3.perGame.length },
          l3_full: { wins: output.deep.l3Full.wins, games: output.deep.l3Full.perGame.length },
        };
  if (result.status !== "SOLVED") return { index, status: result.status, readings: null, exact: false, deep };
  const r = result.readings;
  return {
    index,
    status: "SOLVED",
    readings: {
      dock_pressure: r.dockPressure,
      critical: r.critical,
      decisions: r.decisions,
      fatal_share: r.fatalShare,
      trap_depth: r.trapDepth,
      trap_depth_max: r.trapDepthMax,
      blind_steps: r.blindSteps,
      l1: { ...r.l1 },
      l2: { ...r.l2 },
      p_greedy: r.pGreedy,
      p_rand: r.pRand,
      p_rand_exact: r.pRandExact,
      states: r.states,
    },
    exact: result.exact,
    deep,
    ...(output.experiment === null ? {} : { experiment: output.experiment }),
    ...(output.dockProof === null ? {} : { dock_proof: { docks: output.dockProof.docks, ...output.dockProof.result } }),
  };
}

export async function executeLevelBuild(
  ctx: Pick<GameContext<BuildParams>, "compute">,
  params: BuildParams,
): Promise<z.output<typeof LevelBuildResult>> {
  const result = await ctx.compute(levelBuildTask, {
    grid: params.grid,
    fleet: params.fleet,
    spec: resolveSpec(params.spec, params.size as SizeKey),
    targets: params.targets,
    candidate_seed: params.candidate_seed,
    ...(params.limits === undefined ? {} : { limits: definedOnly(params.limits) }),
    player: params.player,
  });
  return buildResultOf(params.index, result);
}

export async function executeLevelMeasure(
  ctx: Pick<GameContext<MeasureParams>, "compute">,
  params: MeasureParams,
): Promise<z.output<typeof LevelMeasureResult>> {
  const result = await ctx.compute(levelMeasureTask, {
    grid: params.grid,
    columns: params.columns,
    witness: params.witness,
    seed: params.seed,
    ...(params.dock_limit === undefined ? {} : { dock_limit: params.dock_limit }),
    deep: params.deep,
    official: params.official,
    ...(params.experiment === undefined ? {} : { experiment: params.experiment }),
  });
  return measureResultOf(params.index, result);
}

/** 去掉值为 undefined 的键（zod 的可选字段 → 精确可选的覆盖）。 */
function definedOnly<T extends object>(value: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };
}
