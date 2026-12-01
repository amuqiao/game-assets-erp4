// 出关报告（B2-0010 §5，`ReportDocument`）：目标（规格、抽到的 N 与 L2 胜率目标点、硬约束、合并明细与逐步保真分、车队、
// 特征与估计、不可达说明）、结论（「L2 胜率 = p̂（局数），目标点 t（区间、容差），偏易 / 偏难」）、选中候选（梯队胜率与
// 局数、错误成本、结构读数与诊断）、加难轨迹（选中候选被接受的操作，带每步的快档 p̂ 与损失）、候选表（每个候选一行，与
// Job 树里的一个 `level_build` 子 Job 对应）、停止原因。
// 注意两个保真分不是同一个数：出关合并的保真分是逐格口径（与原件逐格一致的珠子格 ÷ 全部珠子格），画作属性
// `fidelity` 是规整时的像素口径（像素一致率）。
import type { ReportBlock, ReportDocument } from "@erp4/sdk";
import { DOCKS, type LevelFacts, type Loss, l2StepError } from "../../shared/index.ts";
import type { Admission } from "./admit.ts";
import type { BuildRecord, Measurement, Ranked } from "./pick.ts";

/** 出关停在哪里。 */
export type StopReason =
  | { readonly kind: "HITS"; readonly hits: number; readonly built: number }
  | { readonly kind: "CANDIDATES_USED_UP"; readonly built: number; readonly extra: number };

export interface MakeRecord {
  readonly admission: Admission;
  /** 根种子（实际用的）。 */
  readonly seed: number;
  readonly builds: readonly BuildRecord[];
  readonly measurements: ReadonlyMap<number, Measurement>;
  readonly ranked: readonly Ranked[];
  readonly stop: StopReason;
  /** 全部候选都没命中时不可达策略的说明（命中为 null）。 */
  readonly unreachable: string | null;
}

const DIRECTION_TITLE = { on: "命中", easy: "偏易", hard: "偏难" } as const;
const STATUS_TITLE = { BUILT: "构造成功", BASE_UNBUILDABLE: "基础关构造失败", READINGS_UNKNOWN: "读数说不清" } as const;

const round = (v: number, digits = 3) => Math.round(v * 10 ** digits) / 10 ** digits;
const percent = (v: number) => `${round(v * 100, 1)}%`;
const interval = (v: readonly [number, number]) => (v[0] === v[1] ? `[${v[0]}]` : `[${v[0]}, ${v[1]}]`);
const rate = (c: { wins: number; games: number }) => `${round(c.wins / c.games)}（${c.games} 局）`;

/** 「L2 胜率 = 0.62（512 局），目标点 0.7（区间 [0.5, 0.75]，容差 0.05），偏难」。 */
export function lossLine(loss: Loss, games: number, admission: Admission): string {
  const r = admission.resolved;
  return `L2 胜率 = ${round(loss.value)}（${games} 局），目标点 ${loss.target}（区间 ${interval(r.target)}，容差 ${r.tolerance}），${DIRECTION_TITLE[loss.direction]}`;
}

function targetSection(a: Admission, seed: number, unreachable: string | null): ReportBlock {
  const r = a.resolved;
  const fleetSeats = a.fleet.map((c) => c.seats);
  const blocks: ReportBlock[] = [
    { kind: "METRIC", label: "规格", value: `${r.key}（${r.title}）` },
    { kind: "METRIC", label: "规格摘要", value: a.specDigest },
    { kind: "METRIC", label: "根种子", value: seed },
    {
      kind: "TABLE",
      title: "目标区间与本次抽到的目标点（R32、R37）",
      columns: [
        { key: "metric", label: "指标" },
        { key: "range", label: "区间" },
        { key: "target", label: "目标点" },
        { key: "tolerance", label: "容差 ε" },
      ],
      rows: [{ metric: "L2 胜率", range: interval(r.target), target: a.targets.l2_win_rate, tolerance: r.tolerance }],
    },
    { kind: "METRIC", label: "盲发上限", value: r.blindMax ?? "不约束" },
    {
      kind: "METRIC",
      label: "车位余量下限",
      value: r.dockSlackMin === null ? "不约束" : `${r.dockSlackMin}（车位压力 ≤ ${DOCKS - r.dockSlackMin}）`,
    },
    { kind: "METRIC", label: "排布策略", value: r.layout },
    { kind: "METRIC", label: "单车上限 Smax", value: r.seatCap },
    { kind: "METRIC", label: "列数", value: r.columns },
    { kind: "METRIC", label: "预设尺寸", value: a.size },
    { kind: "METRIC", label: "原件颜色数", value: a.sourceColors },
    { kind: "METRIC", label: "取 N 的区间（R30）", value: interval(a.nRange) },
    { kind: "METRIC", label: "抽到的 N", value: a.n },
  ];
  if (a.merges.length > 0)
    blocks.push({
      kind: "TABLE",
      title: "合并明细（色差 × 边界惩罚，逐步保真分）",
      columns: [
        { key: "step", label: "步" },
        { key: "merge", label: "合并" },
        { key: "delta", label: "ΔE" },
        { key: "contact", label: "接触率" },
        { key: "cost", label: "代价" },
        { key: "changed", label: "改色格数" },
        { key: "colors", label: "之后颜色数" },
        { key: "fidelity", label: "保真分（逐格）" },
      ],
      rows: a.merges.map((m, i) => ({
        step: i + 1,
        merge: `${m.from} → ${m.into}`,
        delta: round(m.deltaE, 2),
        contact: round(m.r),
        cost: round(m.cost, 2),
        changed: m.changedCells,
        colors: m.colors,
        fidelity: percent(m.fidelity),
      })),
    });
  blocks.push({
    kind: "LIST",
    title: "保真分口径",
    entries: [
      a.merges.length === 0
        ? `原件颜色数已是 N（${a.n}），出关不合并`
        : `出关合并的保真分是逐格口径：与原件逐格一致的珠子格 ÷ 全部珠子格`,
      "画作属性 fidelity 是规整时的像素口径（像素一致率），与上面不是同一个数",
    ],
  });
  blocks.push(
    {
      kind: "METRIC",
      label: "车队",
      value: `${a.fleet.length} 辆，座位 ${Math.min(...fleetSeats)}–${Math.max(...fleetSeats)}`,
    },
    { kind: "METRIC", label: "静态剥层层数", value: a.features.layers },
    {
      kind: "METRIC",
      label: "被遮挡的颜色（遮挡度、车数）",
      value:
        a.features.occluded.length === 0
          ? "无（每色都能自己剥完）"
          : a.features.occluded.map((o) => `${o.color} ${percent(o.share)}·${o.cars} 辆`).join("、"),
    },
    { kind: "METRIC", label: "依赖环数", value: a.features.dependencyCycles },
    { kind: "METRIC", label: "车位压力估计 ceiling_dock（偏乐观，只作解释）", value: a.features.ceilingDock },
  );
  if (unreachable !== null) blocks.push({ kind: "METRIC", label: `不可达（${r.onUnreachable}）`, value: unreachable });
  return { kind: "SECTION", title: "目标", blocks };
}

function conclusion(chosen: Ranked, a: Admission): ReportBlock {
  const games = chosen.measurement?.readings?.l2.games ?? 0;
  const entries = chosen.hit
    ? [`命中规格 ${a.resolved.key}（损失 0）`, ...(chosen.precise === null ? [] : [lossLine(chosen.precise, games, a)])]
    : [
        `未命中规格 ${a.resolved.key}（损失 ${round(chosen.loss, 4)}）`,
        chosen.precise === null ? "精测没有读数（求解预算用完），按快档损失排序" : lossLine(chosen.precise, games, a),
      ];
  return { kind: "LIST", title: "结论", entries };
}

function chosenSection(chosen: Ranked, rank: number, facts: LevelFacts, candidateSeed: string): ReportBlock {
  const b = chosen.build;
  const m = chosen.measurement;
  const metric = (label: string, value: number | string | null) =>
    ({ kind: "METRIC", label, value: value ?? "未知" }) as const;
  return {
    kind: "SECTION",
    title: "选中候选",
    blocks: [
      metric("候选序号", b.index),
      metric("排序名次", rank + 1),
      metric("候选子流种子", candidateSeed),
      metric("排布策略", b.layout),
      metric("交出的起点", `第 ${b.start} 个（共 ${b.starts} 个起点）`),
      metric("快档 L2 胜率（公共随机数）", rate(b.quick)),
      metric("加测 L2 胜率（新局）", b.extra === null ? "没加测" : rate(b.extra)),
      metric("base_blind（沿见证的盲发）", facts.base_blind),
      metric("结构读数精确", m?.exact === true ? "是" : "否"),
      metric("随机胜率精确", m?.readings?.p_rand_exact === true ? "是（全枚举）" : "否（蒙特卡洛）"),
      metric("到目标点的损失", round(chosen.loss, 4)),
      readingsTable(m, facts),
    ],
  };
}

/** 全部指标（B2-0008 §1）：梯队胜率是难度（L2 是规格目标），其余只记录。 */
function readingsTable(m: Measurement | null, facts: LevelFacts): ReportBlock {
  const r = m?.readings ?? null;
  const v = (value: number | null | undefined, digits?: number) =>
    value === null || value === undefined ? "未知" : digits === undefined ? value : round(value, digits);
  const l2 = r === null ? null : r.l2.wins / r.l2.games;
  const stepError = l2 === null ? null : l2StepError(l2, r?.decisions ?? null);
  const rows: { group: string; reading: string; value: number | string; role: string }[] = [
    { group: "梯队", reading: "L2 胜率", value: r === null ? "未知" : rate(r.l2), role: "规格目标" },
    { group: "梯队", reading: "L1 胜率", value: r === null ? "未知" : rate(r.l1), role: "只记录" },
    {
      group: "梯队",
      reading: "L3 胜率 / 信息代价",
      value:
        m?.deep == null
          ? "未深测"
          : `${rate(m.deep.l3)} / ${round(m.deep.l3_full.wins / m.deep.l3_full.games - m.deep.l3.wins / m.deep.l3.games)}`,
      role: "只记录（深测）",
    },
    { group: "梯队", reading: "每步失误率", value: v(stepError, 4), role: "诊断" },
    { group: "错误成本", reading: "致命率", value: v(r?.fatal_share, 4), role: "只记录" },
    {
      group: "错误成本",
      reading: "陷阱深度（中位 / 最大）",
      value:
        r?.trap_depth != null
          ? `${r.trap_depth} / ${r.trap_depth_max}`
          : r !== null && r.fatal_share === 0
            ? "没有致命发车"
            : "未知",
      role: "只记录",
    },
    { group: "结构", reading: "车位压力", value: v(r?.dock_pressure), role: "车位余量约束的依据" },
    { group: "结构", reading: "关键步数", value: v(r?.critical), role: "只记录" },
    { group: "结构", reading: "决策点数", value: v(r?.decisions), role: "只记录" },
    { group: "结构", reading: "盲发步数", value: v(r?.blind_steps), role: "盲发上限复核" },
    { group: "诊断", reading: "可见贪心胜率", value: v(r?.p_greedy, 4), role: "诊断" },
    { group: "诊断", reading: "随机胜率", value: v(r?.p_rand, 4), role: "诊断" },
    { group: "规模", reading: "车数 / 步数", value: `${facts.cars} / ${facts.steps}`, role: "只记录" },
    { group: "规模", reading: "颜色数", value: facts.colors, role: "只记录" },
    { group: "规模", reading: "座位上下限", value: `${facts.min_seats}–${facts.max_seats}`, role: "只记录" },
  ];
  return {
    kind: "TABLE",
    title: "指标（B2-0008 §1）",
    columns: [
      { key: "group", label: "类" },
      { key: "reading", label: "读数" },
      { key: "value", label: "值" },
      { key: "role", label: "用途" },
    ],
    rows,
  };
}

function traceTable(chosen: Ranked): ReportBlock {
  const steps = chosen.build.trace.filter((s) => s.start === chosen.build.start);
  return {
    kind: "TABLE",
    title: "加难轨迹（选中候选被接受的操作）",
    columns: [
      { key: "evaluation", label: "评估序号" },
      { key: "op", label: "操作" },
      { key: "target", label: "对象" },
      { key: "k", label: "步长" },
      { key: "quick", label: "快档 L2" },
      { key: "loss", label: "之后损失" },
      { key: "extra", label: "加测 L2" },
      { key: "witness", label: "见证" },
    ],
    rows: steps.map((s) => ({
      evaluation: s.evaluation,
      op: s.op === "BASE" ? "基础关" : s.op,
      target: s.target ?? "—",
      k: s.op === "BASE" ? "—" : s.k,
      quick: rate(s),
      loss: round(s.loss, 4),
      extra: s.extra === null ? "—" : round(s.extra),
      witness: s.solver_witness ? "求解器给出" : "修补重放",
    })),
  };
}

function candidateTable(record: MakeRecord, chosenIndex: number): ReportBlock {
  const ranked = new Map(record.ranked.map((r) => [r.build.index, r]));
  return {
    kind: "TABLE",
    title: "候选",
    columns: [
      { key: "index", label: "序号" },
      { key: "status", label: "构造" },
      { key: "starts", label: "起点数（偏难结束）" },
      { key: "evaluations", label: "评估次数" },
      { key: "retracted", label: "撤回（无解 / 预算用完 / 约束 / 变差 / 越过目标）" },
      { key: "quick", label: "快档 L2" },
      { key: "extra", label: "加测（次数，交出关的 L2）" },
      { key: "loss", label: "快档损失" },
      { key: "violations", label: "违反硬约束" },
      { key: "measured", label: "精测" },
      { key: "precise", label: "精测 L2 / 损失" },
      { key: "chosen", label: "选中" },
    ],
    rows: record.builds.map((b) => {
      const m = record.measurements.get(b.index);
      const rank = ranked.get(b.index);
      if (b.status !== "BUILT")
        return {
          index: b.index,
          status: `${STATUS_TITLE[b.status]}：${b.detail}`,
          starts: "—",
          evaluations: b.evaluations,
          retracted: "—",
          quick: "—",
          extra: "—",
          loss: "—",
          violations: "—",
          measured: "否",
          precise: "—",
          chosen: "",
        };
      const t = b.retractions;
      return {
        index: b.index,
        status: STATUS_TITLE.BUILT,
        starts: `${b.starts}（${b.hard_ends}）`,
        evaluations: b.evaluations,
        retracted: `${t.unsolvable} / ${t.budget_exhausted} / ${t.constraint} / ${t.loss_up} / ${t.crossed}`,
        quick: rate(b.quick),
        extra: `${b.extra_tests}，${b.extra === null ? "—" : rate(b.extra)}`,
        loss: round(b.loss, 4),
        violations: b.violations.length === 0 ? "否" : b.violations.join("；"),
        measured: m === undefined ? "否" : m.status === "SOLVED" ? (m.exact ? "是（精确）" : "是") : "预算用完",
        precise:
          rank?.precise == null || m?.readings == null
            ? "—"
            : `${rate(m.readings.l2)} / ${round(rank.precise.loss, 4)}`,
        chosen: b.index === chosenIndex ? "是" : "",
      };
    }),
  };
}

export function stopLine(stop: StopReason): string {
  return stop.kind === "HITS"
    ? `精测命中 ${stop.hits} 个，达到产出数（构造了 ${stop.built} 个候选）`
    : `候选用完（构造了 ${stop.built} 个），补测 ${stop.extra} 个`;
}

/** 一件关卡的报告；`rank` 是它在挑选结果里的名次（从 0 起）。 */
export function levelReport(
  record: MakeRecord,
  chosen: Ranked,
  rank: number,
  facts: LevelFacts,
  candidateSeed: string,
): ReportDocument {
  return {
    blocks: [
      targetSection(record.admission, record.seed, record.unreachable),
      conclusion(chosen, record.admission),
      chosenSection(chosen, rank, facts, candidateSeed),
      traceTable(chosen),
      candidateTable(record, chosen.build.index),
      { kind: "LIST", title: "停止原因", entries: [stopLine(record.stop)] },
    ],
  };
}
