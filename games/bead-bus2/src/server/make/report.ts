// 出关报告（B2-0010 §5）：规格验收先对照要求与精测，再给生成方式、附加实测和出关诊断。
// 规格命中按精测区间判断，搜索损失只解释候选挑选。报告保留生成时的要求与口径。
import type { ReportBlock, ReportDocument } from "@erp4/sdk";
import { DOCKS, LAYOUTS, type LevelFacts, type Loss, l2StepError, SEARCH_STRATEGIES } from "../../shared/index.ts";
import type { Admission } from "./admit.ts";
import type { EffectiveConfig } from "./config.ts";
import {
  type BuildRecord,
  hasDockProof,
  type Measurement,
  preciseViolations,
  type Ranked,
  usableMeasurements,
} from "./pick.ts";
import { UNREACHABLE_POLICIES } from "./unreachable.ts";

/** 出关停在哪里。 */
export type StopReason =
  | { readonly kind: "HITS"; readonly hits: number; readonly built: number }
  | { readonly kind: "CANDIDATES_USED_UP"; readonly built: number; readonly extra: number };

export interface MakeRecord {
  readonly admission: Admission;
  readonly config: EffectiveConfig;
  /** 根种子（实际用的）。 */
  readonly seed: number;
  readonly candidateLimit: number;
  readonly requestedCount: number;
  readonly selectedCount: number;
  readonly builds: readonly BuildRecord[];
  readonly measurements: ReadonlyMap<number, Measurement>;
  readonly ranked: readonly Ranked[];
  readonly stop: StopReason;
  /** 全部候选都没命中时不可达策略的说明（命中为 null）。 */
  readonly unreachable: string | null;
}

const DIRECTION_TITLE = { on: "到达目标点容差", easy: "高于目标点", hard: "低于目标点" } as const;
const STATUS_TITLE = { BUILT: "构造成功", BASE_UNBUILDABLE: "基础关构造失败", READINGS_UNKNOWN: "读数说不清" } as const;

const round = (v: number, digits = 3) => Math.round(v * 10 ** digits) / 10 ** digits;
const percent = (v: number) => `${round(v * 100, 3)}%`;
const interval = (v: readonly [number, number]) => (v[0] === v[1] ? `[${v[0]}]` : `[${v[0]}, ${v[1]}]`);
const rate = (c: { wins: number; games: number }) => `${percent(c.wins / c.games)}（胜 ${c.wins} / ${c.games} 局）`;

type DetailRow = { readonly label: string; readonly value: number | string };

const detailsTable = (rows: readonly DetailRow[]): Extract<ReportBlock, { kind: "TABLE" }> => ({
  kind: "TABLE",
  columns: [
    { key: "label", label: "项目" },
    { key: "value", label: "值" },
  ],
  rows,
});

const CATEGORY_TAGS = ["组件", "配置参数", "任务参数", "内部超参数"] as const;
type Category = (typeof CATEGORY_TAGS)[number] | "本次派生" | "实际用量";

function classifiedTable(rows: readonly (DetailRow & { readonly category: Category })[]) {
  const table = detailsTable(rows);
  return {
    ...table,
    columns: [{ key: "category", label: "类别", format: "TAG" as const, tags: CATEGORY_TAGS }, ...table.columns],
  };
}

/** 搜索方向以本次目标点为准，规格验收另按区间判断。 */
export function lossLine(loss: Loss, games: number, admission: Admission): string {
  return `精测 ${percent(loss.value)}（${games} 局），搜索目标点 ${percent(loss.target)}，容差 ${percent(admission.resolved.difficulty.tolerance)}，${DIRECTION_TITLE[loss.direction]}`;
}

function missingReading(m: Measurement | null): string {
  if (m === null) return "未精测";
  if (m.status === "BUDGET_EXHAUSTED") return "精测求解预算用完，没有读数";
  if (m.status === "UNSOLVABLE") return "精测未找到获胜解，没有读数";
  return "求解预算用完，该项读数未知";
}

function acceptanceSection(chosen: Ranked, a: Admission): ReportBlock {
  const r = a.resolved;
  const readings = chosen.measurement?.readings ?? null;
  const l2 = readings === null ? null : readings.l2.wins / readings.l2.games;
  const d = r.difficulty;
  const [lo, hi] = d.interval;
  const direction = l2 === null ? "无法确认" : l2 < lo ? "偏难" : l2 > hi ? "偏易" : "命中区间";
  const dock = readings?.dock_pressure ?? null;
  const dockLimit = r.dockSlackMin === null ? null : DOCKS - r.dockSlackMin;
  const dockBoundProved = dockLimit !== null && hasDockProof(chosen.measurement, dockLimit);
  const blind = readings?.blind_steps ?? null;
  const unknown = missingReading(chosen.measurement);
  const constraintVerdict = (limit: number | null, value: number | null, meets: boolean) =>
    limit === null ? "不约束" : value === null ? "无法确认" : meets ? "满足" : "不满足";
  const verdict = chosen.hit
    ? "命中"
    : l2 === null
      ? "无法确认"
      : direction === "命中区间"
        ? "未命中"
        : `未命中 · ${direction}`;
  const blocks: ReportBlock[] = [
    {
      kind: "TABLE",
      title: `${r.title} · ${r.key} · ${verdict}`,
      columns: [
        { key: "metric", label: "验收项" },
        { key: "requirement", label: "规格要求" },
        { key: "measured", label: "成品精测" },
        { key: "verdict", label: "判定" },
      ],
      rows: [
        {
          metric: `${d.title}胜率（${d.model} v${d.version}）`,
          requirement: `${d.tier} 档 ${percent(lo)}–${percent(hi)}（含端点）`,
          measured: readings === null ? "未知" : rate(readings.l2),
          verdict: direction,
        },
        {
          metric: "车位余量",
          requirement: r.dockSlackMin === null ? "不约束" : `至少 ${r.dockSlackMin} 位`,
          measured:
            dock !== null
              ? `余 ${DOCKS - dock} 位（最少需 ${dock} 位，共 ${DOCKS} 位）`
              : dockBoundProved
                ? `已证明至少余 ${r.dockSlackMin} 位，最少所需车位数未知`
                : "未知",
          verdict:
            dock === null && dockBoundProved
              ? "满足"
              : constraintVerdict(r.dockSlackMin, dock, dock !== null && DOCKS - dock >= (r.dockSlackMin ?? 0)),
        },
        {
          metric: "盲发步数",
          requirement: r.blindMax === null ? "不约束" : `最多 ${r.blindMax} 步`,
          measured: blind === null ? "未知" : `${blind} 步`,
          verdict: constraintVerdict(r.blindMax, blind, blind !== null && blind <= (r.blindMax ?? 0)),
        },
      ],
    },
  ];
  const unknowns: string[] = [];
  if (l2 === null) unknowns.push(`${d.title}胜率无法确认：${unknown}`);
  if (r.dockSlackMin !== null && dock === null && !dockBoundProved) unknowns.push(`车位余量无法确认：${unknown}`);
  if (r.blindMax !== null && blind === null) unknowns.push(`盲发步数无法确认：${unknown}`);
  if (unknowns.length > 0) blocks.push({ kind: "LIST", title: "测量说明", entries: unknowns });
  return { kind: "SECTION", title: "规格验收", blocks };
}

function generationSection(record: MakeRecord): ReportBlock {
  const { admission, builds, config, measurements } = record;
  const m = config.difficulty_model;
  const given = new Set(config.given);
  const origin = (path: string) => (given.has(path) ? "本次指定" : "默认");
  const component = (slot: "layout" | "search" | "unreachable", title: string) =>
    `${config[slot].name} v${config[slot].version} · ${title}（${origin(slot)}）`;
  const mix = Object.entries(config.skeleton.mix)
    .map(([op, weight]) => `${op} ${weight}`)
    .join(" : ");
  return {
    kind: "SECTION",
    title: "生成方式",
    blocks: [
      {
        ...classifiedTable([
          {
            category: "组件",
            label: "难度模型",
            value: `${m.name} v${m.version} · ${m.title}（前瞻 ${m.player.depth} 步，选择温度 ${m.player.temperature}，空车位权重 ${m.player.free_dock_weight}）`,
          },
          {
            category: "组件",
            label: "难度档位",
            value: `${m.tier} ${interval(m.interval)}，容差 ${m.tolerance}，损失尺度 ${m.scale}`,
          },
          { category: "组件", label: "排布", value: component("layout", LAYOUTS.get(config.layout.name).title) },
          {
            category: "组件",
            label: "加难选择",
            value: component("search", SEARCH_STRATEGIES.get(config.search.name).title),
          },
          {
            category: "组件",
            label: "不可达策略",
            value: component("unreachable", UNREACHABLE_POLICIES.get(config.unreachable.name).title),
          },
          {
            category: "配置参数",
            label: "每候选评估上限",
            value: `${config.stop.evaluations}（${origin("stop.evaluations")}）`,
          },
          {
            category: "配置参数",
            label: "换起点耐心（无显著改进的次数）",
            value: `${config.stop.patience}（${origin("stop.patience")}）`,
          },
          {
            category: "配置参数",
            label: "快测局数",
            value: `${m.games.sequential ? `序贯，先 ${Math.max(2, Math.floor(m.games.quick / 2))} 局、至多 ${m.games.quick} 局` : `${m.games.quick} 局`}（${origin("games.quick")}）`,
          },
          { category: "配置参数", label: "加测局数", value: `${m.games.extra}（${origin("games.extra")}）` },
          { category: "内部超参数", label: "精测局数（难度模型）", value: m.games.precise },
          { category: "内部超参数", label: "骨架版本", value: config.skeleton.version },
          { category: "内部超参数", label: "操作配比", value: mix },
          { category: "内部超参数", label: "噪声带 z", value: config.skeleton.z },
          {
            category: "内部超参数",
            label: "节点预算（快测 / 复核）",
            value: `${config.skeleton.budgets.quick_nodes} / ${config.skeleton.budgets.verify_nodes}`,
          },
          { category: "本次派生", label: "本次搜索目标点", value: percent(admission.target) },
        ]),
        title: "生效配置",
      },
      {
        ...classifiedTable([
          { category: "任务参数", label: "候选上限", value: record.candidateLimit },
          { category: "实际用量", label: "已尝试候选数", value: builds.length },
          { category: "实际用量", label: "返回精测结果的候选数（含无读数）", value: measurements.size },
          {
            category: "实际用量",
            label: "可用精测数（有读数且通过复核）",
            value: usableMeasurements(measurements, admission.resolved),
          },
          { category: "任务参数", label: "目标产出数", value: record.requestedCount },
          { category: "实际用量", label: "最终选中数", value: record.selectedCount },
        ]),
        title: "候选与产出",
      },
    ],
  };
}

function inputDiagnostics(a: Admission): ReportBlock {
  const r = a.resolved;
  const fleetSeats = a.fleet.map((c) => c.seats);
  const blocks: ReportBlock[] = [
    detailsTable([
      { label: "单车上限 Smax", value: r.seatCap },
      { label: "列数", value: r.columns },
      { label: "预设尺寸", value: a.size },
      { label: "原件颜色数", value: a.sourceColors },
      { label: "取 N 的区间", value: interval(a.nRange) },
      { label: "抽到的 N", value: a.n },
      { label: "车队", value: `${a.fleet.length} 辆，座位 ${Math.min(...fleetSeats)}–${Math.max(...fleetSeats)}` },
      { label: "静态剥层层数", value: a.features.layers },
      {
        label: "被遮挡的颜色（遮挡度、车数）",
        value:
          a.features.occluded.length === 0
            ? "无（每色都能自己剥完）"
            : a.features.occluded.map((o) => `${o.color} ${percent(o.share)}·${o.cars} 辆`).join("、"),
      },
      { label: "依赖环数", value: a.features.dependencyCycles },
      { label: "车位压力估计（偏乐观）", value: a.features.ceilingDock },
    ]),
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
        : "出关合并的保真分是逐格口径：与原件逐格一致的珠子格 ÷ 全部珠子格",
      "画作属性 fidelity 是规整时的像素口径（像素一致率），与上面不是同一个数",
    ],
  });
  return { kind: "SECTION", title: "画作与车队", blocks };
}

function chosenDiagnostics(
  chosen: Ranked,
  rank: number,
  facts: LevelFacts,
  candidateSeed: string,
  a: Admission,
): ReportBlock {
  const b = chosen.build;
  const m = chosen.measurement;
  const blocks: ReportBlock[] = [
    detailsTable([
      { label: "候选序号", value: b.index },
      { label: "排序名次", value: rank + 1 },
      { label: "候选子流种子", value: candidateSeed },
      { label: "交出的起点", value: `第 ${b.start} 个（共 ${b.starts} 个起点）` },
      { label: "快档胜率（公共随机数）", value: rate(b.quick) },
      { label: "加测胜率（新局）", value: b.extra === null ? "没加测" : rate(b.extra) },
      { label: "沿见证的盲发", value: facts.base_blind },
      { label: "求解类读数全部已知", value: m?.exact === true ? "是" : "否" },
      { label: "排序损失", value: round(chosen.loss, 4) },
    ]),
  ];
  if (chosen.precise !== null && m?.readings != null)
    blocks.push({
      kind: "LIST",
      title: "精测排序依据",
      entries: [lossLine(chosen.precise, m.readings.l2.games, a)],
    });
  const readings = m?.readings ?? null;
  const stepError = readings === null ? null : l2StepError(readings.l2.wins / readings.l2.games, readings.decisions);
  blocks.push({
    kind: "TABLE",
    title: "模拟诊断",
    columns: [
      { key: "reading", label: "读数" },
      { key: "value", label: "值" },
    ],
    rows: [
      { reading: "每步失误率", value: stepError === null ? "未知" : percent(stepError) },
      { reading: "可见贪心胜率", value: readings?.p_greedy == null ? "未知" : percent(readings.p_greedy) },
      {
        reading: "随机胜率",
        value:
          readings === null
            ? "未知"
            : `${percent(readings.p_rand)}（${readings.p_rand_exact ? "全枚举" : "蒙特卡洛估计"}）`,
      },
    ],
  });
  return { kind: "SECTION", title: "选中候选", blocks };
}

function readingsTable(m: Measurement | null, facts: LevelFacts): ReportBlock {
  const r = m?.readings ?? null;
  const v = (value: number | null | undefined, digits?: number) =>
    value === null || value === undefined ? "未知" : digits === undefined ? value : round(value, digits);
  const probability = (value: number | null | undefined) => (value == null ? "未知" : percent(value));
  return {
    kind: "TABLE",
    columns: [
      { key: "group", label: "类" },
      { key: "reading", label: "读数" },
      { key: "value", label: "值" },
    ],
    rows: [
      { group: "模拟", reading: "L1 胜率", value: r === null ? "未知" : rate(r.l1) },
      { group: "模拟", reading: "L3 胜率", value: m?.deep == null ? "未深测" : rate(m.deep.l3) },
      {
        group: "模拟",
        reading: "信息代价",
        value:
          m?.deep == null
            ? "未深测"
            : `${round((m.deep.l3_full.wins / m.deep.l3_full.games - m.deep.l3.wins / m.deep.l3.games) * 100)} 个百分点`,
      },
      { group: "错误成本", reading: "致命率", value: probability(r?.fatal_share) },
      {
        group: "错误成本",
        reading: "陷阱深度（中位 / 最大）",
        value:
          r?.trap_depth != null
            ? `${r.trap_depth} / ${r.trap_depth_max}`
            : r !== null && r.fatal_share === 0
              ? "没有致命发车"
              : "未知",
      },
      { group: "结构", reading: "关键步数", value: v(r?.critical) },
      { group: "结构", reading: "决策点数", value: v(r?.decisions) },
      { group: "规模", reading: "车数 / 步数", value: `${facts.cars} / ${facts.steps}` },
      { group: "规模", reading: "颜色数", value: facts.colors },
      { group: "规模", reading: "座位上下限", value: `${facts.min_seats}–${facts.max_seats}` },
    ],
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
      { key: "quick", label: "快档胜率" },
      { key: "loss", label: "之后损失" },
      { key: "extra", label: "加测胜率" },
      { key: "witness", label: "见证" },
    ],
    rows: steps.map((s) => ({
      evaluation: s.evaluation,
      op: s.op === "BASE" ? "基础关" : s.op,
      target: s.target ?? "—",
      k: s.op === "BASE" ? "—" : s.k,
      quick: rate(s),
      loss: round(s.loss, 4),
      extra: s.extra === null ? "—" : percent(s.extra),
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
      { key: "quick", label: "快档胜率" },
      { key: "extra", label: "加测（次数，交出关的胜率）" },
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
      const violations = [...b.violations, ...(m === undefined ? [] : preciseViolations(m, record.admission.resolved))];
      return {
        index: b.index,
        status: STATUS_TITLE.BUILT,
        starts: `${b.starts}（${b.hard_ends}）`,
        evaluations: b.evaluations,
        retracted: `${t.unsolvable} / ${t.budget_exhausted} / ${t.constraint} / ${t.loss_up} / ${t.crossed}`,
        quick: rate(b.quick),
        extra: `${b.extra_tests}，${b.extra === null ? "—" : rate(b.extra)}`,
        loss: round(b.loss, 4),
        violations: violations.length === 0 ? "否" : violations.join("；"),
        measured:
          m === undefined
            ? "否"
            : m.status === "SOLVED"
              ? m.exact
                ? "是（求解类读数齐全）"
                : "是（部分求解类读数未知）"
              : m.status === "BUDGET_EXHAUSTED"
                ? "预算用完"
                : "未找到获胜解",
        precise:
          m?.readings == null
            ? "—"
            : `${rate(m.readings.l2)} / ${rank?.precise == null ? "未参加排序" : round(rank.precise.loss, 4)}`,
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
      acceptanceSection(chosen, record.admission),
      generationSection(record),
      { kind: "SECTION", title: "其他实测", blocks: [readingsTable(chosen.measurement, facts)] },
      {
        kind: "SECTION",
        title: "出关诊断",
        blocks: [
          detailsTable([
            { label: "规格摘要", value: record.admission.specDigest },
            { label: "根种子", value: String(record.seed) },
            { label: "搜索容差", value: percent(record.config.difficulty_model.tolerance) },
          ]),
          chosenDiagnostics(chosen, rank, facts, candidateSeed, record.admission),
          inputDiagnostics(record.admission),
          traceTable(chosen),
          candidateTable(record, chosen.build.index),
          { kind: "LIST", title: "停止原因", entries: [stopLine(record.stop)] },
          ...(record.unreachable === null
            ? []
            : [
                {
                  kind: "LIST" as const,
                  title: `不可达（${record.config.unreachable.name}）`,
                  entries: [record.unreachable],
                },
              ]),
        ],
      },
    ],
  };
}
