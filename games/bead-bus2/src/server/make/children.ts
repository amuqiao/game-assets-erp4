// 出关的两种叶子子 Job 的执行体（B2-0010 §1–§2，R35）：`level_build`（一个候选：排布策略 → 受控加难 → 快测读数）与
// `level_measure`（一个候选的精测，可选深测），各经 `ctx.compute` 在线程池跑一个任务（每个子 Job 同一时刻最多一个
// compute 任务，§6）。这里把共用核心的结果换成 Job 结果的线上形态（snake_case、可 JSON）：加难轨迹只留被接受的步
// （报告「加难轨迹」只写选中候选被接受的操作），撤回另存紧凑元组 `retracted`，并带按原因的计数（候选表用）。
import type { GameContext, z } from "@erp4/sdk";
import { type HardenResult, RETRACT_REASONS, resolveSpec, type SizeKey } from "../../shared/index.ts";
import type { LevelBuildParams, LevelBuildResult, LevelMeasureParams, LevelMeasureResult } from "../job-schemas.ts";
import { DIFFICULTY_MODELS } from "../registries.ts";
import { levelBuildTask, levelMeasureTask, type MeasureOutput } from "../search/index.ts";
import { hardenLimitsOf } from "./config.ts";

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
    // 机制字段原样带出（P2）：精测重放与落件都要它们。
    columns: result.columns.map((column) => column.map((car) => ({ ...car }))),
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
    dock_checks: {
      replayed: result.dockChecks.replayed,
      solved: result.dockChecks.solved,
      infeasible: result.dockChecks.infeasible,
      budget: result.dockChecks.budget,
    },
    retracted: result.retracted.map((t) => [
      t.evaluation,
      t.start,
      t.op,
      RETRACT_REASONS.indexOf(t.reason),
      t.wins,
      t.games,
    ]),
    start_details: result.startDetails.map((d) => ({ end: d.end, wins: d.wins, games: d.games })),
    mechanisms:
      result.mechanisms === null
        ? null
        : {
            slots: [result.mechanisms.slots[0], result.mechanisms.slots[1]],
            drawn: result.mechanisms.drawn,
            kinds: result.mechanisms.kinds.map((k) => ({ ...k })),
            items: result.mechanisms.items.map((i) => ({ ...i, mate: i.mate === null ? null : { ...i.mate } })),
          },
    solver_nodes: result.solverNodes,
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
    ...(output.dockProof === null ? {} : { dock_proof: { docks: output.dockProof.docks, ...output.dockProof.result } }),
  };
}

export async function executeLevelBuild(
  ctx: Pick<GameContext<BuildParams>, "compute">,
  params: BuildParams,
): Promise<z.output<typeof LevelBuildResult>> {
  const size = params.size as SizeKey;
  // 是否序贯由难度模型按尺寸给；快测与加测局数来自生效配置（B2-0010 §4）。
  const { sequential } = DIFFICULTY_MODELS.get(params.model.name).quickPlan(size);
  const result = await ctx.compute(levelBuildTask, {
    grid: params.grid,
    fleet: params.fleet,
    spec: resolveSpec(params.spec, size, DIFFICULTY_MODELS),
    model: params.model.name,
    target: params.target,
    layout: params.config.layout.name,
    search: params.config.search.name,
    candidate_seed: params.candidate_seed,
    limits: hardenLimitsOf(params.config, { quick: params.model.quick, extra: params.model.extra, sequential }),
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
    model: params.model.name,
    ...(params.dock_limit === undefined ? {} : { dock_limit: params.dock_limit }),
    deep: params.deep,
  });
  return measureResultOf(params.index, result);
}
