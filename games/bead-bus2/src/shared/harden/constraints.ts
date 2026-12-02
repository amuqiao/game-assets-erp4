// 硬约束（B2-0008 §3.1）：骨架内部接口 Constraint，三个固定实现，不登记、不可由配置换掉或关闭；参数全部来自规格
// `structure`。组合语义（属骨架版本）：按 `CONSTRAINT_ORDER` 对已启用的约束全部求值、不短路（诊断列出每一条的结论），
// 合成结论 UNKNOWN 优先于 FAIL：有任一 UNKNOWN 即 UNKNOWN，否则有任一 FAIL 即 FAIL，否则 PASS。
//   快测（build）：加难每次评估、先于难度模型判；FAIL 与 UNKNOWN 都撤回这一步，基础关 UNKNOWN 即交出（READINGS_UNKNOWN）。
//   精测（根 Job）：用精测读数复核，只有 PASS 能参与挑选；精测不是 SOLVED（没有读数）时复核不适用（Q10-5，沿用现行）。
// 跨评估复用的胜负表 `ReadingsMemo` 与余量判定计数 `dockChecks` 由骨架按候选创建、放进快测上下文；`dock_slack_min`
// 读写同一张表，快测对局的提前判负也读这张表。它们只省时间与计数，不改任何判定结论。

import { judgeMechanisms, type MechanismJudgement } from "../level/mechanism-rules.ts";
import { DOCKS } from "../limits.ts";
import type { Board } from "../rules/board.ts";
import { MECHANISM_KINDS } from "../rules/mechanisms.ts";
import { blindAlong, dockFeasible, type ReadingsMemo } from "../solver/readings.ts";
import { coreFor } from "../solver/solve.ts";
import type { ResolvedSpec } from "../spec/types.ts";

export type Verdict = "PASS" | "FAIL" | "UNKNOWN";

export type ConstraintKey = "blind_max" | "dock_slack_min" | "mechanisms";

/** 一条约束的结论；不是 PASS 时 `note` 写原因（中文）。 */
export interface Judged {
  readonly key: ConstraintKey;
  readonly verdict: Verdict;
  readonly note: string | null;
}

/** 车位余量单点判定的计数：D* 下见证重放即赢、求解判可解、判不可解、预算用完。 */
export interface DockChecks {
  replayed: number;
  solved: number;
  infeasible: number;
  budget: number;
}

/** 快测上下文：当前关、当前见证，与骨架按候选创建的共享状态。 */
export interface QuickContext {
  readonly board: Board;
  readonly witness: readonly number[];
  readonly memo: ReadingsMemo;
  readonly dockChecks: DockChecks;
  /** 每次子求解的节点预算（快测）。 */
  readonly budget: number;
}

/** 精测上下文（读数已在 measure 端算好）：首选线盲发步数、车位压力全值与单点证明。 */
export interface PreciseContext {
  readonly blindSteps: number | null;
  readonly dockPressure: number | null;
  readonly dockProof: {
    readonly docks: number;
    readonly status: "FEASIBLE" | "INFEASIBLE" | "BUDGET_EXHAUSTED";
    readonly nodes: number;
  } | null;
}

export interface Constraint {
  readonly key: ConstraintKey;
  /** 规格里对应字段为 null（或不要求机制）时不启用。 */
  enabled(spec: ResolvedSpec): boolean;
  quick(spec: ResolvedSpec, ctx: QuickContext): Judged;
  precise(spec: ResolvedSpec, ctx: PreciseContext): Judged;
}

const pass = (key: ConstraintKey): Judged => ({ key, verdict: "PASS", note: null });

export const blindMax: Constraint = {
  key: "blind_max",
  enabled: (spec) => spec.blindMax !== null,
  quick(spec, ctx) {
    const limit = spec.blindMax as number;
    const blind = blindAlong(coreFor(ctx.board), ctx.witness);
    return blind > limit
      ? { key: "blind_max", verdict: "FAIL", note: `盲发 ${blind} > blind_max ${limit}` }
      : pass("blind_max");
  },
  precise(spec, ctx) {
    const limit = spec.blindMax as number;
    if (ctx.blindSteps === null)
      return { key: "blind_max", verdict: "UNKNOWN", note: `盲发步数未知，无法确认 ≤ blind_max ${limit}` };
    if (ctx.blindSteps > limit)
      return { key: "blind_max", verdict: "FAIL", note: `盲发步数 ${ctx.blindSteps} > blind_max ${limit}` };
    return pass("blind_max");
  },
};

/** 规格允许的最多车位数 D* = 5 − 余量。 */
export const slackDocksOf = (spec: ResolvedSpec): number | null =>
  spec.dockSlackMin === null ? null : DOCKS - spec.dockSlackMin;

export const dockSlackMin: Constraint = {
  key: "dock_slack_min",
  enabled: (spec) => spec.dockSlackMin !== null,
  quick(spec, ctx) {
    const docks = slackDocksOf(spec) as number;
    const r = dockFeasible(ctx.board, docks, ctx.witness, ctx.budget, ctx.memo);
    if (r.status === "BUDGET_EXHAUSTED") {
      ctx.dockChecks.budget++;
      return {
        key: "dock_slack_min",
        verdict: "UNKNOWN",
        note: `车位余量：D* = ${docks} 的求解用完 ${ctx.budget} 节点预算仍未判出可解与否`,
      };
    }
    if (r.status === "INFEASIBLE") {
      ctx.dockChecks.infeasible++;
      return {
        key: "dock_slack_min",
        verdict: "FAIL",
        note: `车位压力 > ${docks}（dock_slack_min ${spec.dockSlackMin}）`,
      };
    }
    if (r.replayed) ctx.dockChecks.replayed++;
    else ctx.dockChecks.solved++;
    return pass("dock_slack_min");
  },
  precise(spec, ctx) {
    const most = slackDocksOf(spec) as number;
    const slack = spec.dockSlackMin;
    if (ctx.dockPressure !== null)
      return ctx.dockPressure > most
        ? {
            key: "dock_slack_min",
            verdict: "FAIL",
            note: `车位压力 ${ctx.dockPressure} > ${most}（dock_slack_min ${slack}）`,
          }
        : pass("dock_slack_min");
    const proof = ctx.dockProof;
    if (proof?.docks === most && proof.status === "FEASIBLE") return pass("dock_slack_min");
    const head = `车位压力未知，无法确认 ≤ ${most}（dock_slack_min ${slack}）：`;
    if (proof?.docks === most && proof.status === "INFEASIBLE")
      return { key: "dock_slack_min", verdict: "FAIL", note: `${head}${most} 个车位已证不可解` };
    return {
      key: "dock_slack_min",
      verdict: "UNKNOWN",
      note:
        proof?.docks === most && proof.status === "BUDGET_EXHAUSTED"
          ? `${head}单点复核用完 ${proof.nodes} 节点`
          : `${head}缺少对应规格的单点证明`,
    };
  },
};

/**
 * 机制（B2-0002 §5，P2-11、P2-15）：数量在规格区间内、总数不超上限、每个机制有效且出场、教学用途满足教学构成。判定用
 * `judgeMechanisms`（与属性、导出共用）。它只看关卡与见证、不看读数，精测用的正是构造时判过的同一关与见证，所以精测
 * 复核直接通过（构造时违反的候选已不可挑）。
 */
export const mechanisms: Constraint = {
  key: "mechanisms",
  enabled: (spec) => MECHANISM_KINDS.some((k) => spec.mechanisms[k][1] > 0),
  quick: (spec, ctx) => judgeMechanismSpec(spec, judgeMechanisms(ctx.board, ctx.witness)),
  precise: () => ({ key: "mechanisms", verdict: "PASS", note: null }),
};

function judgeMechanismSpec(spec: ResolvedSpec, j: MechanismJudgement): Judged {
  const notes: string[] = [];
  for (const k of MECHANISM_KINDS) {
    const [lo, hi] = spec.mechanisms[k];
    const n = j.counts[k];
    if (n < lo || n > hi) notes.push(`${MECHANISM_TITLES[k]} ${n} 个，不在 [${lo}, ${hi}]`);
  }
  const total = MECHANISM_KINDS.reduce((n, k) => n + j.counts[k], 0);
  if (spec.mechanismMax !== null && total > spec.mechanismMax)
    notes.push(`机制共 ${total} 个，超过上限 ${spec.mechanismMax}`);
  notes.push(...j.issues);
  if (spec.mechanismUse === "teach" && !j.teachOk) notes.push("教学构成不满足");
  return notes.length === 0
    ? { key: "mechanisms", verdict: "PASS", note: null }
    : { key: "mechanisms", verdict: "FAIL", note: `机制：${notes.join("；")}` };
}

const MECHANISM_TITLES = { freeze: "冰冻", pair: "双车", mystery: "神秘", tunnel: "隧道" } as const;

/** 固定顺序（属骨架版本）。 */
export const CONSTRAINT_ORDER: readonly Constraint[] = [blindMax, dockSlackMin, mechanisms];

export interface Combined {
  readonly verdict: Verdict;
  /** 已启用约束的逐条结论（按固定顺序）。 */
  readonly judged: readonly Judged[];
}

/** 合成：UNKNOWN 优先于 FAIL。 */
export function combine(judged: readonly Judged[]): Combined {
  const verdict = judged.some((j) => j.verdict === "UNKNOWN")
    ? "UNKNOWN"
    : judged.some((j) => j.verdict === "FAIL")
      ? "FAIL"
      : "PASS";
  return { verdict, judged };
}

/** 快测：已启用的约束按顺序全部求值。 */
export const judgeQuick = (spec: ResolvedSpec, ctx: QuickContext): Combined =>
  combine(CONSTRAINT_ORDER.filter((c) => c.enabled(spec)).map((c) => c.quick(spec, ctx)));

/** 精测复核：已启用的约束按顺序全部求值。 */
export const judgePrecise = (spec: ResolvedSpec, ctx: PreciseContext): Combined =>
  combine(CONSTRAINT_ORDER.filter((c) => c.enabled(spec)).map((c) => c.precise(spec, ctx)));

/** 不是 PASS 的结论的原因（按固定顺序）。 */
export const notesOf = (combined: Combined, verdict?: Verdict): string[] =>
  combined.judged
    .filter((j) => (verdict === undefined ? j.verdict !== "PASS" : j.verdict === verdict))
    .map((j) => j.note as string);
