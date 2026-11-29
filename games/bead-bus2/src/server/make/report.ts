// 出关报告（B2-0006 §5，`ReportDocument`）：目标（含画作的被遮挡颜色，出关改进）、结论（未命中时逐条差在哪）、选中候选、候选表（每个种子一行：
// 三态、评估次数、便宜档与精测读数、距离、差在哪条）、停止原因与选中理由。
import type { ReportBlock, ReportDocument } from "@erp4/sdk";
import { type CurveRowSpec, rowBeads, rowColumns, rowTitle } from "../../shared/curve.ts";
import type { Metric, TierMiss } from "../../shared/grading.ts";
import type { LevelFacts } from "../../shared/level/format.ts";
import type { Readings } from "../../shared/solver/readings.ts";
import type { Bound, Span, Tier } from "../../shared/tiers.ts";
import { type Candidate, type Measurement, type Ranked, readingsOf } from "./pick.ts";

/** 出关停在哪里。 */
export type StopReason =
  | { readonly kind: "HITS"; readonly hits: number; readonly evaluated: number }
  | { readonly kind: "SEEDS_USED_UP"; readonly evaluated: number; readonly extra: number };

export interface MakeRecord {
  readonly row: CurveRowSpec;
  readonly tier: Tier;
  readonly position: number;
  readonly seed: number;
  readonly candidates: readonly Candidate[];
  readonly measurements: ReadonlyMap<number, Measurement>;
  readonly ranked: readonly Ranked[];
  readonly stop: StopReason;
  /** 被遮挡的颜色与遮挡度（0–1，从高到低）；空表示每色都能自己剥完，车序造不出等待。 */
  readonly occluded: readonly { readonly color: string; readonly share: number }[];
}

const METRIC_TITLE: Record<Metric, string> = {
  pGreedy: "贪心玩家胜率",
  pRand: "随机玩家胜率",
  critical: "关键决策数",
};
const STATUS_TITLE = { SOLVED: "可解", UNSOLVABLE: "无解", BUDGET_EXHAUSTED: "预算用完" } as const;

const span = (s: Span) => (s.min === s.max ? `${s.min}` : `${s.min}–${s.max}`);
const bound = (b: Bound) =>
  b.min !== undefined && b.max !== undefined
    ? b.min === b.max
      ? `= ${b.min}`
      : `${b.min}–${b.max}`
    : b.min !== undefined
      ? `≥ ${b.min}`
      : `≤ ${b.max}`;
const round = (v: number, digits = 3) => Math.round(v * 10 ** digits) / 10 ** digits;
const value = (metric: Metric, v: number) => (metric === "critical" ? `${v}` : round(v).toFixed(3));

/** 「指标 = 值，区间 …，偏易 / 偏难」。 */
export const missLine = (m: TierMiss): string =>
  `${METRIC_TITLE[m.metric]} = ${value(m.metric, m.value)}，区间 ${bound(m.bound)}，${m.direction === "easy" ? "偏易" : "偏难"}`;

const readingsText = (r: Readings) =>
  `贪心 ${value("pGreedy", r.pGreedy)} / 随机 ${value("pRand", r.pRand)} / 关键 ${r.critical}`;

function measuredText(m: Measurement | undefined): string {
  if (m === undefined) return "否";
  if (m.readings === null) return "预算用完";
  return m.exact ? `全枚举（${m.states} 状态）` : "便宜档 1024 局";
}

/** 「o 100%、u 45%」；没有被遮挡的颜色时说明车序造不出等待。 */
const occludedText = (occluded: MakeRecord["occluded"]): string =>
  occluded.length === 0
    ? "无（每色都能自己剥完，车序造不出等待）"
    : occluded.map((o) => `${o.color} ${Math.round(o.share * 100)}%`).join("、");

function targetSection(row: CurveRowSpec, tier: Tier, occluded: MakeRecord["occluded"]): ReportBlock {
  return {
    kind: "SECTION",
    title: "目标",
    blocks: [
      { kind: "METRIC", label: "曲线行", value: rowTitle(row) },
      { kind: "METRIC", label: "档位", value: tier.title },
      { kind: "METRIC", label: "等待上限", value: tier.waitCapacity },
      { kind: "METRIC", label: "被遮挡的颜色（够不到出口的珠子占比）", value: occludedText(occluded) },
      {
        kind: "TABLE",
        title: "量的区间",
        columns: [
          { key: "name", label: "量" },
          { key: "range", label: "区间" },
        ],
        rows: [
          { name: "车数", range: span(row.cars) },
          { name: "颜色数", range: span(row.colors) },
          { name: "列数", range: span(rowColumns(row)) },
          { name: "座位", range: span(tier.seats) },
          { name: "珠子数", range: span(rowBeads(row)) },
        ],
      },
      {
        kind: "TABLE",
        title: "判档指标",
        columns: [
          { key: "name", label: "指标" },
          { key: "range", label: "区间" },
        ],
        rows: (["pGreedy", "pRand", "critical"] as const).map((m) => ({
          name: METRIC_TITLE[m],
          range: bound(tier[m]),
        })),
      },
    ],
  };
}

function chosenSection(chosen: Ranked, facts: LevelFacts, seed: number): ReportBlock {
  const m = chosen.measurement as Measurement;
  const final = chosen.final as Readings;
  return {
    kind: "SECTION",
    title: "选中候选",
    blocks: [
      { kind: "METRIC", label: "候选序号", value: chosen.candidate.index },
      { kind: "METRIC", label: "列数", value: facts.columns },
      { kind: "METRIC", label: "车数", value: facts.cars },
      { kind: "METRIC", label: "颜色数", value: facts.colors },
      { kind: "METRIC", label: "座位最大值", value: facts.max_seats },
      { kind: "METRIC", label: "平均座位", value: facts.mean_seats },
      { kind: "METRIC", label: METRIC_TITLE.pGreedy, value: round(final.pGreedy, 4) },
      { kind: "METRIC", label: METRIC_TITLE.pRand, value: round(final.pRand, 4) },
      { kind: "METRIC", label: METRIC_TITLE.critical, value: final.critical },
      { kind: "METRIC", label: "最少车位", value: m.min_docks ?? "预算用完，未知" },
      { kind: "METRIC", label: "读数精确", value: m.exact ? "是（全枚举）" : "否（便宜档 1024 局）" },
      { kind: "METRIC", label: "可达状态数", value: m.states ?? "超过上限，未枚举" },
      { kind: "METRIC", label: "生成种子", value: seed },
      { kind: "METRIC", label: "候选种子", value: chosen.candidate.seed },
    ],
  };
}

function candidateTable(record: MakeRecord, chosenIndex: number): ReportBlock {
  const byIndex = new Map(record.ranked.map((r) => [r.candidate.index, r]));
  return {
    kind: "TABLE",
    title: "候选",
    columns: [
      { key: "index", label: "序号" },
      { key: "columns", label: "列数" },
      { key: "cars", label: "车数" },
      { key: "status", label: "求解" },
      { key: "evaluations", label: "评估次数" },
      { key: "budget", label: "预算用完次数" },
      { key: "cheap", label: "便宜档读数" },
      { key: "measured", label: "精测" },
      { key: "final", label: "精测读数" },
      { key: "distance", label: "距离" },
      { key: "misses", label: "差在哪条" },
      { key: "chosen", label: "选中" },
    ],
    rows: record.candidates.map((c) => {
      const ranked = byIndex.get(c.index);
      const m = record.measurements.get(c.index);
      return {
        index: c.index,
        columns: c.level?.columns.length ?? "—",
        cars: c.level === null ? "—" : c.level.columns.reduce((sum, column) => sum + column.length, 0),
        status: STATUS_TITLE[c.status],
        evaluations: c.evaluations,
        budget: c.budget_exhausted,
        cheap: c.readings === null ? "—" : readingsText(readingsOf(c.readings)),
        measured: measuredText(m),
        final: m?.readings == null ? "—" : readingsText(readingsOf(m.readings)),
        distance: ranked === undefined ? "—" : round(ranked.distance, 4),
        misses:
          ranked === undefined
            ? "—"
            : ranked.misses.length === 0
              ? ranked.hit
                ? "命中"
                : "便宜档在区间内，未精测"
              : ranked.misses.map(missLine).join("；"),
        chosen: c.index === chosenIndex ? "是" : "",
      };
    }),
  };
}

function stopLine(stop: StopReason): string {
  return stop.kind === "HITS"
    ? `精测命中 ${stop.hits} 个，达到产出数（评估 ${stop.evaluated} 个种子）`
    : `种子用完（评估 ${stop.evaluated} 个），补测 ${stop.extra} 个`;
}

function reasonLine(record: MakeRecord, chosen: Ranked, rank: number): string {
  const hits = record.ranked.filter((r) => r.hit).length;
  const order = rank === 0 ? "" : `（按排序第 ${rank + 1} 名）`;
  if (chosen.hit)
    return `选中第 ${chosen.candidate.index} 号候选${order}：精测命中；命中的 ${hits} 个候选按离区间中心的归一距离排（${round(chosen.center, 4)}），同距取序号小的`;
  return `选中第 ${chosen.candidate.index} 号候选${order}：没有精测命中的候选，取有精测读数的候选里离档位区间最近的（距离 ${round(chosen.distance, 4)}），同距按离区间中心、再按序号`;
}

/** 一件关卡的报告；`rank` 是它在挑选结果里的名次（从 0 起）。 */
export function levelReport(record: MakeRecord, chosen: Ranked, rank: number, facts: LevelFacts): ReportDocument {
  return {
    blocks: [
      targetSection(record.row, record.tier, record.occluded),
      {
        kind: "LIST",
        title: "结论",
        entries: chosen.hit
          ? [`命中${record.tier.title}档`]
          : [
              `未命中${record.tier.title}档`,
              ...(chosen.misses.length > 0
                ? chosen.misses.map(missLine)
                : ["三个判档指标都在区间内，但精测有读数预算用完（最少车位未知），按规则不算命中"]),
            ],
      },
      chosenSection(chosen, facts, record.seed),
      candidateTable(record, chosen.candidate.index),
      { kind: "LIST", title: "停止原因", entries: [stopLine(record.stop)] },
      { kind: "LIST", title: "选中理由", entries: [reasonLine(record, chosen, rank)] },
    ],
  };
}
