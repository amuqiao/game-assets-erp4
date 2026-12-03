// 出关报告（B2-0010 §5）分三层：结论常显；出关链路一节一步（① 准入 → ⑦ 出件）默认收起，标题后跟这一步的结果，
// 收起时就是提纲；展开后是输入、做法、关键图与小表；查值用的大表再收一层。没发生的步写明原因、不省略节。
// 报告不写耗时、只写工作量，同输入同字节。
import type { ReportBlock, ReportDocument } from "@erp4/sdk";
import { DOCKS, LAYOUTS, type LevelFacts, l2StepError, SEARCH_STRATEGIES } from "../../shared/index.ts";
import type { Admission } from "./admit.ts";
import type { EffectiveConfig } from "./config.ts";
import {
  type BuildRecord,
  type BuiltRecord,
  hasDockProof,
  isBuilt,
  type MeasuredRecord,
  type Measurement,
  preciseViolations,
  type Ranked,
  usableMeasurements,
} from "./pick.ts";
import { bulletChart, climbChart, ladderChart, pickChart, placementChart } from "./report-charts.ts";
import {
  classifiedTable,
  detailsTable,
  exactRate,
  flow,
  interval,
  lossText,
  MECH_LEVEL_TITLE,
  MECH_TITLE,
  nth,
  percent,
  RETRACT_TITLES,
  rangeText,
  rate,
  round,
  START_END_TITLE,
  type TableBlock,
} from "./report-format.ts";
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

const section = (title: string, blocks: readonly ReportBlock[], collapsed = false): ReportBlock => ({
  kind: "SECTION",
  title,
  ...(collapsed ? { collapsed: true } : {}),
  blocks,
});

/** 链路的一步（第一层）：默认收起，标题后跟一行结果；几步收起排在一起就是整份报告的提纲（ADR-0023 §2）。 */
const step = (title: string, result: string, blocks: readonly ReportBlock[]): ReportBlock => ({
  kind: "SECTION",
  title,
  summary: result,
  collapsed: true,
  blocks,
});

/** 生效的机制档；叠加了轻 / 中 / 重却被 `by_size` 去掉机制（17×18）时写明原因。 */
function mechLevelLine(a: Admission): string {
  const title = MECH_LEVEL_TITLE[a.mechLevel];
  return a.overlay !== "none" && a.mechLevel === "none"
    ? `${title}（本尺寸按 by_size 不放机制；叠加参数为${MECH_LEVEL_TITLE[a.overlay]}）`
    : title;
}

/** 搜索方向以本次目标点为准，结论另按区间判断。 */
function lossLine(chosen: Ranked, a: Admission): string {
  const loss = chosen.precise;
  return `精测 ${percent(loss.value)}（${chosen.measurement.readings.l2.games} 局），搜索目标点 ${percent(loss.target)}，容差 ${percent(a.resolved.difficulty.tolerance)}，${DIRECTION_TITLE[loss.direction]}`;
}

export function stopLine(stop: StopReason): string {
  return stop.kind === "HITS"
    ? `精测命中 ${stop.hits} 个，达到产出数（构造了 ${stop.built} 个候选）`
    : `候选用完（构造了 ${stop.built} 个），补测 ${stop.extra} 个`;
}

// ─── 结论 ───

function conclusion(chosen: Ranked, a: Admission, facts: LevelFacts): ReportBlock {
  const r = a.resolved;
  const readings = chosen.measurement.readings;
  const l2 = readings.l2.wins / readings.l2.games;
  const d = r.difficulty;
  const [lo, hi] = d.interval;
  const direction = l2 < lo ? "偏难" : l2 > hi ? "偏易" : "命中区间";
  const dock = readings.dock_pressure;
  const dockLimit = r.dockSlackMin === null ? null : DOCKS - r.dockSlackMin;
  const dockBoundProved = dockLimit !== null && hasDockProof(chosen.measurement, dockLimit);
  // 可挑的候选已通过精测复核（Q10-5）：启用的约束要么满足、要么由单点证明满足；读数未知只出现在不约束的项上。
  const verdictOf = (limit: number | null, meets: boolean) => (limit === null ? "不约束" : meets ? "满足" : "不满足");
  const verdict = chosen.hit ? "命中" : direction === "命中区间" ? "未命中" : `未命中 · ${direction}`;
  return section("结论", [
    {
      kind: "TABLE",
      title: `${r.title} · ${r.key} · ${MECH_LEVEL_TITLE[a.mechLevel]} · ${verdict}`,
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
          measured: exactRate(readings.l2),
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
                : "无法确认",
          verdict:
            dock === null && dockBoundProved
              ? "满足"
              : verdictOf(r.dockSlackMin, dock !== null && DOCKS - dock >= (r.dockSlackMin ?? 0)),
        },
        {
          metric: "盲发步数（沿见证）",
          requirement: r.blindMax === null ? "不约束" : `最多 ${r.blindMax} 步`,
          // 盲发约束沿见证计数（R41）；首选线的 blind_steps 只作记录、不判。
          measured: `${facts.base_blind} 步`,
          verdict: verdictOf(r.blindMax, facts.base_blind <= (r.blindMax ?? 0)),
        },
      ],
    },
    bulletChart({ tier: d.tier, interval: d.interval }, l2),
  ]);
}

// ─── ① 准入 ───

/** 被遮挡的颜色一句话汇总，逐色明细放收起的节。 */
function occludedLine(a: Admission): string {
  const o = a.features.occluded;
  if (o.length === 0) return "无（每色都能自己剥完）";
  const full = o.filter((c) => c.share >= 1).length;
  const cars = o.reduce((n, c) => n + c.cars, 0);
  return `${o.length} 色被遮挡（其中 ${full} 色完全被遮挡），共 ${cars} 辆车`;
}

function admissionSection(record: MakeRecord): ReportBlock {
  const a = record.admission;
  const r = a.resolved;
  const fleetSeats = a.fleet.map((c) => c.seats);
  const blocks: ReportBlock[] = [
    flow(
      `画作原件（${a.size}，${a.sourceColors} 色）、规格 ${r.key}、根种子 ${record.seed}`,
      "校验规格与画作，按种子取 N 并合并颜色，按单车上限拆车队，计算画作特征，在档位区间内抽搜索目标点",
    ),
    detailsTable([
      { label: "规格", value: `${r.title} · ${r.key}` },
      { label: "机制档", value: mechLevelLine(a) },
      { label: "预设尺寸", value: a.size },
      { label: "颜色", value: `原件 ${a.sourceColors} 色 → ${a.n} 色` },
      {
        label: "车队",
        value: `${a.fleet.length} 辆，${r.columns} 列，座位 ${Math.min(...fleetSeats)}–${Math.max(...fleetSeats)}`,
      },
      { label: "搜索目标点", value: percent(a.target) },
    ]),
    section(
      "全部准入参数与画作特征",
      [
        detailsTable([
          { label: "规格摘要", value: a.specDigest },
          { label: "根种子", value: String(record.seed) },
          { label: "候选上限", value: record.candidateLimit },
          { label: "目标产出数", value: record.requestedCount },
          { label: "取 N 的区间", value: interval(a.nRange) },
          { label: "单车上限 Smax", value: r.seatCap },
          { label: "静态剥层层数", value: a.features.layers },
          { label: "被遮挡的颜色", value: occludedLine(a) },
          { label: "依赖环数", value: a.features.dependencyCycles },
          { label: "车位压力估计（偏乐观）", value: a.features.ceilingDock },
        ]),
        {
          kind: "LIST",
          title: "保真分口径",
          entries: [
            a.merges.length === 0
              ? `原件颜色数已是 N（${a.n}），出关不合并`
              : "出关合并的保真分是逐格口径：与原件逐格一致的珠子格 ÷ 全部珠子格",
            "画作属性 fidelity 是规整时的像素口径（像素一致率），与上面不是同一个数",
          ],
        },
      ],
      true,
    ),
  ];
  if (a.features.occluded.length > 0)
    blocks.push(
      section(
        "被遮挡的颜色（逐色）",
        [
          {
            kind: "TABLE",
            columns: [
              { key: "color", label: "颜色" },
              { key: "share", label: "遮挡度" },
              { key: "cars", label: "车数" },
            ],
            rows: a.features.occluded.map((o) => ({ color: o.color, share: percent(o.share), cars: o.cars })),
          },
        ],
        true,
      ),
    );
  if (a.merges.length > 0)
    blocks.push(
      section(
        "合并明细（色差 × 边界惩罚，逐步保真分）",
        [
          {
            kind: "TABLE",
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
          },
        ],
        true,
      ),
    );
  return step("① 准入", `合并到 ${a.n} 色，拆成 ${a.fleet.length} 辆车，目标点 ${percent(a.target)}`, blocks);
}

// ─── ② 底稿 ───

function baseSection(chosen: Ranked, facts: LevelFacts, candidateSeed: string, rank: number): ReportBlock {
  const b = chosen.build;
  const delivered = b.start_details[b.start];
  const baseRate =
    delivered?.wins != null && delivered.games != null
      ? rate({ wins: delivered.wins, games: delivered.games })
      : "没跑快测";
  return step("② 底稿", `共试 ${b.starts} 个起点，交出第 ${nth(b.start)} 个；底稿快测胜率 ${baseRate}`, [
    flow(
      `选中候选 ${nth(b.index)} 的子流种子 ${candidateSeed}`,
      `按排布 ${LAYOUTS.get(b.layout).title} 构造最易基础关与获胜见证，逐个起点加难，交出其中一个`,
    ),
    detailsTable([
      { label: "候选", value: `候选 ${nth(b.index)}` },
      { label: "排序名次", value: rank + 1 },
      { label: "候选子流种子", value: candidateSeed },
      { label: "排布", value: `${b.layout} · ${LAYOUTS.get(b.layout).title}` },
      { label: "交出的起点", value: `第 ${nth(b.start)} 个（共 ${b.starts} 个起点）` },
      { label: "交出起点的底稿快测胜率", value: baseRate },
      { label: "底稿性质", value: `必然有解（有获胜见证），沿见证盲发 ${facts.base_blind} 步` },
    ]),
  ]);
}

// ─── ③ 摆机制 ───

function mechanismSection(chosen: Ranked, a: Admission, facts: LevelFacts): ReportBlock {
  const m = chosen.build.mechanisms;
  if (m === null)
    return step("③ 摆机制", "本规格不放机制", [
      flow(`机制档：${mechLevelLine(a)}`, "不摆机制"),
      { kind: "LIST", entries: ["本规格不放机制，没有机制名额，不出图"] },
    ]);
  const placed = m.kinds.reduce((n, k) => n + k.placed, 0);
  const blocks: ReportBlock[] = [
    flow(
      `机制档：${mechLevelLine(a)}，交出起点的底稿`,
      `按档位得到名额区间 ${interval(m.slots)}，抽到 ${m.drawn} 个，分给四种机制后逐个摆到车上`,
    ),
    {
      kind: "TABLE",
      title: "各机制分到与摆上（双车按对计）",
      columns: [
        { key: "kind", label: "机制" },
        { key: "wanted", label: "分到" },
        { key: "placed", label: "摆上" },
        { key: "reason", label: "摆不上的原因" },
      ],
      rows: m.kinds.map((k) => ({
        kind: MECH_TITLE[k.kind],
        wanted: k.wanted,
        placed: k.placed,
        reason: k.reason ?? "—",
      })),
    },
  ];
  if (m.items.length > 0)
    blocks.push(
      placementChart(m, facts.columns),
      section(
        "逐个机制（载车、开局位置与参数）",
        [
          {
            kind: "TABLE",
            columns: [
              { key: "kind", label: "机制" },
              { key: "car", label: "载车" },
              { key: "at", label: "开局位置" },
              { key: "param", label: "参数" },
            ],
            rows: m.items.map((i) => ({
              kind: MECH_TITLE[i.kind],
              car: i.car,
              at: `第 ${nth(i.col)} 列第 ${nth(i.pos)} 辆`,
              param:
                i.window !== null
                  ? `冰冻窗口 ${i.window}`
                  : i.length !== null
                    ? `隧道长度 ${i.length}`
                    : i.mate !== null
                      ? `同伴车 ${i.mate.car}（第 ${nth(i.mate.col)} 列第 ${nth(i.mate.pos)} 辆）`
                      : "—",
            })),
          },
        ],
        true,
      ),
    );
  return step("③ 摆机制", `分到 ${m.kinds.reduce((n, k) => n + k.wanted, 0)} 个，摆上 ${placed} 个`, blocks);
}

// ─── ④ 加难 ───

/** 各起点的结局与底稿快测胜率（起点从 1 数）。 */
function startsTable(b: BuiltRecord): TableBlock {
  return {
    kind: "TABLE",
    title: "各起点结局",
    columns: [
      { key: "start", label: "起点" },
      { key: "end", label: "结局" },
      { key: "base", label: "底稿快测胜率" },
      { key: "delivered", label: "交出" },
    ],
    rows: b.start_details.map((d, i) => ({
      start: nth(i),
      end: START_END_TITLE[d.end],
      base: d.wins !== null && d.games !== null ? rate({ wins: d.wins, games: d.games }) : "—",
      delivered: i === b.start ? "是" : "",
    })),
  };
}

function climbSection(chosen: Ranked, a: Admission, extraGames: number): ReportBlock {
  const b = chosen.build;
  const t = b.retractions;
  const steps = b.trace.filter((s) => s.op !== "BASE");
  const solverSteps = steps.filter((s) => s.solver_witness).length;
  const rows = [
    ...b.trace.map((s) => ({
      evaluation: s.evaluation,
      start: nth(s.start),
      op: s.op === "BASE" ? "基础关" : s.op,
      target: s.target ?? "—",
      k: s.op === "BASE" ? "—" : s.k,
      outcome: "接受",
      quick: rate(s),
      loss: lossText(s.loss),
      extra: s.extra === null ? "—" : percent(s.extra),
      witness: s.solver_witness ? "求解器给出" : "修补重放",
    })),
    ...b.retracted.map(([evaluation, start, op, reason, wins, games]) => ({
      evaluation,
      start: nth(start),
      op: op === "BASE" ? "基础关" : op,
      target: "—",
      k: "—" as string | number,
      outcome: `撤回：${RETRACT_TITLES[reason]}`,
      quick: wins !== null && games !== null ? rate({ wins, games }) : "—",
      loss: "—" as string | number,
      extra: "—",
      witness: "—",
    })),
  ].sort((x, y) => x.evaluation - y.evaluation);
  return step(
    "④ 加难",
    `共评估 ${b.evaluations} 次，接受 ${steps.length} 步，撤回 ${b.retracted.length} 步，加测 ${b.extra_tests} 次`,
    [
      flow(
        `交出起点的底稿，搜索目标点 ${percent(a.target)}（档位区间 ${rangeText(a.resolved.difficulty.interval)}）`,
        "每次评估由加难选择挑一个操作，快测胜率变好就接受，否则撤回；到达目标点时加测确认",
      ),
      climbChart(b, { tier: a.resolved.difficulty.tier, interval: a.resolved.difficulty.interval }, extraGames),
      startsTable(b),
      section(
        "评估统计",
        [
          detailsTable([
            { label: "搜索目标点", value: percent(a.target) },
            { label: "评估次数", value: b.evaluations },
            { label: "接受的操作数（含各起点基础关以外）", value: steps.length },
            {
              label: "撤回数（无解 / 预算用完 / 违反硬约束 / 损失上升 / 越过目标）",
              value: `${b.retracted.length}（${t.unsolvable} / ${t.budget_exhausted} / ${t.constraint} / ${t.loss_up} / ${t.crossed}）`,
            },
            { label: "见证来源", value: `修补重放 ${steps.length - solverSteps} 步，求解器给出 ${solverSteps} 步` },
            { label: "加测次数", value: b.extra_tests },
            { label: "交出起点的结局", value: START_END_TITLE[b.start_details[b.start]?.end ?? "UNBUILT"] },
          ]),
        ],
        true,
      ),
      section(
        "逐步明细（含撤回的步与原因）",
        [
          {
            kind: "TABLE",
            columns: [
              { key: "evaluation", label: "评估序号" },
              { key: "start", label: "起点" },
              { key: "op", label: "操作" },
              { key: "target", label: "对象" },
              { key: "k", label: "步长" },
              { key: "outcome", label: "结果" },
              { key: "quick", label: "快档胜率" },
              { key: "loss", label: "之后损失" },
              { key: "extra", label: "加测胜率" },
              { key: "witness", label: "见证" },
            ],
            rows,
          },
        ],
        true,
      ),
    ],
  );
}

// ─── ⑤ 精测 ───

function preciseSection(chosen: Ranked, facts: LevelFacts, a: Admission): ReportBlock {
  const m: MeasuredRecord = chosen.measurement;
  const r = m.readings;
  const v = (value: number | null | undefined) => (value === null || value === undefined ? "未知" : value);
  const probability = (value: number | null | undefined) => (value == null ? "未知" : percent(value));
  const stepError = l2StepError(r.l2.wins / r.l2.games, r.decisions);
  const proof = m.dock_proof;
  const dock =
    r.dock_pressure !== null
      ? `最少需 ${r.dock_pressure} 位，余 ${DOCKS - r.dock_pressure} 位（共 ${DOCKS} 位）`
      : proof?.status === "FEASIBLE"
        ? `单点证明：${proof.docks} 位车位可解（求解 ${proof.nodes} 节点），最少所需车位数未知`
        : "无法确认";
  return step("⑤ 精测", `精测胜率 ${percent(r.l2.wins / r.l2.games)}；求解类读数${m.exact ? "齐全" : "有未知项"}`, [
    flow(
      `选中候选 ${nth(chosen.build.index)} 的关卡与难度模型 ${a.resolved.difficulty.model} v${a.resolved.difficulty.version}`,
      `换一批子流跑 ${r.l2.games} 局精测，另算车位余量、模拟与结构读数`,
    ),
    ladderChart(m, { tier: a.resolved.difficulty.tier, interval: a.resolved.difficulty.interval }),
    section(
      "全部读数",
      [
        {
          kind: "TABLE",
          columns: [
            { key: "group", label: "类" },
            { key: "reading", label: "读数" },
            { key: "value", label: "值" },
          ],
          rows: [
            { group: "精测", reading: "L2 胜率", value: rate(r.l2) },
            { group: "精测", reading: "车位余量", value: dock },
            { group: "精测", reading: "求解类读数全部已知", value: m.exact ? "是" : "否" },
            { group: "模拟", reading: "L1 胜率", value: rate(r.l1) },
            { group: "模拟", reading: "L3 胜率", value: m.deep === null ? "未深测" : rate(m.deep.l3) },
            {
              group: "模拟",
              reading: "信息代价",
              value:
                m.deep === null
                  ? "未深测"
                  : `${round((m.deep.l3_full.wins / m.deep.l3_full.games - m.deep.l3.wins / m.deep.l3.games) * 100)} 个百分点`,
            },
            { group: "模拟", reading: "每步失误率", value: stepError === null ? "未知" : percent(stepError) },
            { group: "模拟", reading: "可见贪心胜率", value: probability(r.p_greedy) },
            {
              group: "模拟",
              reading: "随机胜率",
              value: `${percent(r.p_rand)}（${r.p_rand_exact ? "全枚举" : "蒙特卡洛估计"}）`,
            },
            { group: "错误成本", reading: "致命率", value: probability(r.fatal_share) },
            {
              group: "错误成本",
              reading: "陷阱深度（中位 / 最大）",
              value:
                r.trap_depth !== null
                  ? `${r.trap_depth} / ${r.trap_depth_max}`
                  : r.fatal_share === 0
                    ? "没有致命发车"
                    : "未知",
            },
            { group: "结构", reading: "关键步数", value: v(r.critical) },
            { group: "结构", reading: "决策点数", value: v(r.decisions) },
            { group: "规模", reading: "车数 / 步数", value: `${facts.cars} / ${facts.steps}` },
            { group: "规模", reading: "颜色数", value: facts.colors },
            { group: "规模", reading: "座位上下限", value: `${facts.min_seats}–${facts.max_seats}` },
          ],
        },
      ],
      true,
    ),
  ]);
}

// ─── ⑥ 挑选 ───

type RankOf = ReadonlyMap<number, { readonly r: Ranked; readonly name: number }>;

/**
 * 候选拆成两张窄表（每张不超过 8 列、表头不超过 5 个字）：搜索过程一张、精测与排序一张，候选多时只增行不增列。
 * 「构造」列只在有候选构造失败时出现；撤回只写合计（分原因见 ④）。
 */
function candidateTables(record: MakeRecord, chosen: Ranked): readonly [TableBlock, TableBlock] {
  const rankOf: RankOf = new Map(record.ranked.map((r, i) => [r.build.index, { r, name: i + 1 }]));
  const anyFailed = record.builds.some((b) => !isBuilt(b));
  const search: TableBlock = {
    kind: "TABLE",
    title: "候选：搜索过程",
    columns: [
      { key: "index", label: "候选" },
      ...(anyFailed ? [{ key: "status", label: "构造" }] : []),
      { key: "starts", label: "起点数" },
      { key: "evaluations", label: "评估" },
      { key: "retracted", label: "撤回" },
      { key: "quick", label: "快档胜率" },
      { key: "extra", label: "加测" },
      { key: "loss", label: "快档损失" },
    ],
    rows: record.builds.map((b) => {
      const status = isBuilt(b) ? STATUS_TITLE.BUILT : `${STATUS_TITLE[b.status]}：${b.detail}`;
      const row = isBuilt(b)
        ? {
            index: nth(b.index),
            starts: `${b.starts}（偏难 ${b.hard_ends}）`,
            evaluations: b.evaluations,
            retracted: b.retracted.length,
            quick: rate(b.quick),
            extra: b.extra === null ? `${b.extra_tests} 次` : `${b.extra_tests} 次，${rate(b.extra)}`,
            loss: lossText(b.loss),
          }
        : {
            index: nth(b.index),
            starts: "—",
            evaluations: b.evaluations,
            retracted: "—",
            quick: "—",
            extra: "—",
            loss: "—",
          };
      return anyFailed ? { status, ...row } : row;
    }),
  };
  const precise: TableBlock = {
    kind: "TABLE",
    title: "候选：精测与排序",
    columns: [
      { key: "index", label: "候选" },
      { key: "precise", label: "精测胜率" },
      { key: "exact", label: "求解读数" },
      { key: "violations", label: "违反约束" },
      { key: "loss", label: "精测损失" },
      { key: "hit", label: "命中" },
      { key: "rank", label: "名次" },
      { key: "chosen", label: "选中" },
    ],
    rows: record.builds.map((b) => preciseRow(record, b, chosen, rankOf)),
  };
  return [search, precise];
}

function preciseRow(record: MakeRecord, b: BuildRecord, chosen: Ranked, rankOf: RankOf) {
  const m = record.measurements.get(b.index);
  const ranked = rankOf.get(b.index);
  const violations = isBuilt(b)
    ? [...b.violations, ...(m === undefined ? [] : preciseViolations(m, record.admission.resolved))]
    : [];
  return {
    index: nth(b.index),
    precise:
      m === undefined
        ? "未精测"
        : m.readings !== null
          ? rate(m.readings.l2)
          : m.status === "BUDGET_EXHAUSTED"
            ? "预算用完"
            : "未找到获胜解",
    exact: m?.readings == null ? "—" : m.exact ? "齐全" : "部分未知",
    violations: !isBuilt(b) ? "—" : violations.length === 0 ? "否" : violations.join("；"),
    loss: ranked === undefined ? "未参加排序" : lossText(ranked.r.precise.loss),
    hit: ranked === undefined ? "—" : ranked.r.hit ? "是" : "否",
    rank: ranked === undefined ? "—" : ranked.name,
    chosen: b.index === chosen.build.index ? "是" : "",
  };
}

function pickSection(record: MakeRecord, chosen: Ranked, rank: number): ReportBlock {
  const a = record.admission;
  const d = a.resolved.difficulty;
  const usable = usableMeasurements(record.measurements, a.resolved);
  const [search, precise] = candidateTables(record, chosen);
  const blocks: ReportBlock[] = [
    flow(
      `${record.builds.length} 个已尝试候选的精测结果，目标产出数 ${record.requestedCount}`,
      "复核硬约束，按档位区间判命中，再按（命中优先、精测损失小优先、序号小优先）排序取前几名",
    ),
    ...(record.ranked.length > 1 ? [pickChart(record.ranked, chosen, { tier: d.tier, interval: d.interval })] : []),
    precise,
    {
      kind: "LIST",
      title: "选中理由与停止原因",
      entries: [
        `选中候选 ${nth(chosen.build.index)}（名次 ${rank + 1}）：${lossLine(chosen, a)}`,
        stopLine(record.stop),
        ...(record.ranked.length > 1
          ? []
          : [
              record.builds.length === 1
                ? "只有 1 个候选，不挑选，不出图"
                : `已尝试 ${record.builds.length} 个候选，但只有 1 个有可用精测读数，不挑选，不出图`,
            ]),
      ],
    },
    section(
      "候选计数与搜索过程",
      [
        detailsTable([
          { label: "候选上限", value: record.candidateLimit },
          { label: "已尝试候选数（含构造失败）", value: record.builds.length },
          { label: "返回精测结果的候选数（含无读数）", value: record.measurements.size },
          { label: "可用精测数（有读数且通过复核）", value: usable },
          { label: "目标产出数", value: record.requestedCount },
          { label: "最终选中数", value: record.selectedCount },
        ]),
        search,
      ],
      true,
    ),
  ];
  if (record.unreachable !== null)
    blocks.push({ kind: "LIST", title: `不可达（${record.config.unreachable.name}）`, entries: [record.unreachable] });
  return step(
    "⑥ 挑选",
    `${record.selectedCount} 个入选；本件是候选 ${nth(chosen.build.index)}，名次 ${rank + 1}，${chosen.hit ? "命中" : "未命中"}`,
    blocks,
  );
}

// ─── ⑦ 出件 ───

const sum = <T>(items: readonly T[], f: (item: T) => number) => items.reduce((n, item) => n + f(item), 0);

function configTable(record: MakeRecord) {
  const { admission, config } = record;
  const m = config.difficulty_model;
  const given = new Set(config.given);
  const origin = (path: string) => (given.has(path) ? "本次指定" : "默认");
  const component = (slot: "layout" | "search" | "unreachable", title: string) =>
    `${config[slot].name} v${config[slot].version} · ${title}（${origin(slot)}）`;
  const mix = Object.entries(config.skeleton.mix)
    .map(([op, weight]) => `${op} ${weight}`)
    .join(" : ");
  return classifiedTable(
    [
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
      { category: "任务参数", label: "机制档", value: mechLevelLine(admission) },
      { category: "任务参数", label: "候选上限", value: record.candidateLimit },
      { category: "任务参数", label: "目标产出数", value: record.requestedCount },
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
    ],
    "生效配置",
  );
}

function outputSection(record: MakeRecord, facts: LevelFacts): ReportBlock {
  const built: readonly BuiltRecord[] = record.builds.filter(isBuilt);
  const extraGames = record.config.difficulty_model.games.extra;
  const evaluations = sum(record.builds, (b) => b.evaluations);
  const quickGames = sum(built, (b) => sum(b.trace, (s) => s.games) + sum(b.retracted, (r) => r[5] ?? 0));
  const extraTests = sum(built, (b) => b.extra_tests);
  const preciseGames = sum([...record.measurements.values()], (m) => m.readings?.l2.games ?? 0);
  const nodes = sum(built, (b) => b.solver_nodes);
  const dock = (key: "replayed" | "solved" | "infeasible" | "budget") => sum(built, (b) => b.dock_checks[key]);
  return step(
    "⑦ 出件",
    `${facts.cars} 辆车、${facts.steps} 步、${facts.columns} 列，机制 ${facts.mech_total} 个；全部候选共评估 ${evaluations} 次`,
    [
      flow("选中候选与全部候选的工作量", "落成关卡件，附属性与本报告"),
      detailsTable(
        [
          { label: "车数", value: facts.cars },
          { label: "步数", value: facts.steps },
          { label: "列数", value: facts.columns },
          { label: "机制个数（双车按对计）", value: facts.mech_total },
        ],
        "成品",
      ),
      detailsTable(
        [
          { label: "评估次数", value: evaluations },
          { label: "快测局数", value: quickGames },
          { label: "加测次数", value: extraTests },
          { label: "加测局数（次数 × 每次局数）", value: extraTests * extraGames },
          { label: "精测局数", value: preciseGames },
          { label: "求解节点", value: nodes },
          {
            label: "车位余量判定（重放 / 求解 / 不可行 / 预算用完）",
            value: `${dock("replayed")} / ${dock("solved")} / ${dock("infeasible")} / ${dock("budget")}`,
          },
        ],
        "工作量（全部候选合计）",
      ),
      section("生效配置", [configTable(record)], true),
    ],
  );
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
      conclusion(chosen, record.admission, facts),
      admissionSection(record),
      baseSection(chosen, facts, candidateSeed, rank),
      mechanismSection(chosen, record.admission, facts),
      climbSection(chosen, record.admission, record.config.difficulty_model.games.extra),
      preciseSection(chosen, facts, record.admission),
      pickSection(record, chosen, rank),
      outputSection(record, facts),
    ],
  };
}
