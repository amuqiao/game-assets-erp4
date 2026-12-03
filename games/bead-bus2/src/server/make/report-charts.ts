// 出关报告里的图（B2-0010 §5）：每张图一句结论，数据全部来自已有读数；数由平台直接标在图上（ADR-0023 §2），
// 同一组数据不再另出表。schema 约束见 `@erp4/sdk` 的 ReportBlockSchema。
// 起点与候选在图里一律从 1 数（`nth`）。
import { VISIBLE_ROWS } from "../../shared/index.ts";
import type { BuiltRecord, MeasuredRecord } from "./pick.ts";
import {
  type ChartBlock,
  MECH_TITLE,
  nth,
  percent,
  RETRACT_TITLES,
  rangeText,
  START_END_TITLE,
  tierTitle,
} from "./report-format.ts";

interface Tier {
  readonly tier: string;
  readonly interval: readonly [number, number];
}

type Series = ChartBlock["series"][number];
type Point = { x: number | string; y: number | string | null; note?: string };

const tierBand = (t: Tier) => ({
  from: t.interval[0],
  to: t.interval[1],
  name: `难度区间「${tierTitle(t.tier)}」${rangeText(t.interval)}`,
});

const ratio = (c: { wins: number; games: number }) => c.wins / c.games;

type Mechanisms = NonNullable<BuiltRecord["mechanisms"]>;

/** ③ 摆机制：每个机制在开局车队里的位置（列 × 离队首第几辆），按种类分序列；双车两辆都画。 */
export function placementChart(m: Mechanisms, columns: number): ChartBlock {
  const column = (c: number) => `第 ${nth(c)} 列`;
  const series: Series[] = [];
  for (const kind of Object.keys(MECH_TITLE) as (keyof typeof MECH_TITLE)[]) {
    const points: Point[] = [];
    for (const i of m.items.filter((item) => item.kind === kind)) {
      points.push({ x: column(i.col), y: nth(i.pos), note: `载车 ${i.car}` });
      if (i.mate !== null)
        points.push({ x: column(i.mate.col), y: nth(i.mate.pos), note: `载车 ${i.mate.car}（同伴）` });
    }
    if (points.length > 0) series.push({ name: MECH_TITLE[kind], mark: "POINT", points });
  }
  const depths = m.items.flatMap((i) => [i.pos, ...(i.mate === null ? [] : [i.mate.pos])]);
  const visible = depths.filter((p) => p < VISIBLE_ROWS).length;
  return {
    kind: "CHART",
    title: "机制在开局车队里的位置",
    summary: `${depths.length} 辆机制车，离队首第 ${nth(Math.min(...depths))}–${nth(Math.max(...depths))} 辆；${visible} 辆在开局可见的前 ${VISIBLE_ROWS} 排`,
    x: { title: "列", scale: "CATEGORY", categories: Array.from({ length: columns }, (_, c) => column(c)) },
    y: { title: "离队首第几辆（1 = 队首）", scale: "NUMBER", min: 1 },
    series,
    rules: [{ axis: "Y", at: VISIBLE_ROWS + 0.5, name: `开局可见前 ${VISIBLE_ROWS} 排` }],
  };
}

/**
 * ④ 加难：选中候选的快测胜率随评估变化。换起点处断开，每段末点注明该起点的结局；加测结果单独成点（决定交不交出的
 * 是加测）；撤回的步按原因分序列。起点不超过 `START_RULES` 个时每个起点的开始各一条竖线，更多时只标交出的起点
 * （起点数可远超标注线上限 50，线太密也读不出）。
 */
export const START_RULES = 8;

export function climbChart(build: BuiltRecord, t: Tier, extraGames: number): ChartBlock {
  const accepted: Point[] = [];
  const trace = build.trace;
  trace.forEach((s, i) => {
    const prev = trace[i - 1];
    if (prev !== undefined && s.start !== prev.start) accepted.push({ x: s.evaluation, y: null });
    const next = trace[i + 1];
    const end = build.start_details[s.start]?.end;
    const last = (next === undefined || next.start !== s.start) && end !== undefined;
    accepted.push({
      x: s.evaluation,
      y: ratio(s),
      ...(last ? { note: `第 ${nth(s.start)} 个起点的结局：${START_END_TITLE[end]}` } : {}),
    });
  });
  const extra: Point[] = trace
    .filter((s) => s.extra !== null)
    .map((s) => ({ x: s.evaluation, y: s.extra, note: `第 ${nth(s.start)} 个起点` }));
  const retracted = RETRACT_TITLES.map((title, reason) => ({
    name: `撤回：${title}`,
    mark: "POINT" as const,
    emphasis: "MUTED" as const,
    points: build.retracted
      .filter(([, , , r, wins, games]) => r === reason && wins !== null && games !== null)
      .map(([evaluation, start, op, , wins, games]) => ({
        x: evaluation,
        y: (wins as number) / (games as number),
        note: `第 ${nth(start)} 个起点的 ${op}`,
      })),
  })).filter((s) => s.points.length > 0);
  const mine = trace.filter((s) => s.start === build.start);
  const first = mine[0];
  const last = mine[mine.length - 1];
  const path = first && last ? `交出的起点快测胜率从 ${percent(ratio(first))} 走到 ${percent(ratio(last))}，` : "";
  const withReading = retracted.reduce((n, s) => n + s.points.length, 0);
  return {
    kind: "CHART",
    title: "加难过程的快测胜率",
    summary: `${path}接受 ${trace.length} 步、加测 ${extra.length} 次，撤回 ${build.retracted.length} 步（其中 ${withReading} 步有快测读数）`,
    x: { title: "评估序号", scale: "NUMBER" },
    y: { title: "胜率", scale: "PERCENT" },
    series: [
      { name: "接受的步（快测）", mark: "LINE", points: accepted },
      ...(extra.length === 0 ? [] : [{ name: `加测（${extraGames} 局）`, mark: "POINT" as const, points: extra }]),
      ...retracted,
    ],
    bands: [{ axis: "Y", ...tierBand(t) }],
    ...startRules(build),
  };
}

/** 起点分界：每个起点第一次评估处一条竖线；交出的起点标「交出」。 */
function startRules(build: BuiltRecord): { rules?: NonNullable<ChartBlock["rules"]> } {
  const firsts = new Map<number, number>();
  for (const s of build.trace) if (!firsts.has(s.start)) firsts.set(s.start, s.evaluation);
  const name = (start: number) => (start === build.start ? `交出：起点 ${nth(start)}` : `起点 ${nth(start)}`);
  const shown = firsts.size <= START_RULES ? [...firsts] : [...firsts].filter(([start]) => start === build.start);
  return shown.length === 0
    ? {}
    : { rules: shown.map(([start, at]) => ({ axis: "X" as const, at, name: name(start) })) };
}

/** ⑤ 精测：同一关给不同水平的玩家模型玩的胜率，从弱到强；未知的读数不画、在结论里写明。 */
export function ladderChart(m: MeasuredRecord, t: Tier): ChartBlock {
  const r = m.readings;
  const rungs: { name: string; value: number | null }[] = [
    { name: "随机", value: r.p_rand },
    { name: "可见贪心", value: r.p_greedy },
    { name: "L1（前瞻 1 步）", value: ratio(r.l1) },
    { name: "L2（档位依据）", value: ratio(r.l2) },
    ...(m.deep === null ? [] : [{ name: "L3（深测）", value: ratio(m.deep.l3) }]),
  ];
  const known = rungs.filter((g): g is { name: string; value: number } => g.value !== null);
  const unknown = rungs.filter((g) => g.value === null).map((g) => g.name);
  return {
    kind: "CHART",
    title: "不同水平玩家的胜率",
    summary: `${known.map((g) => `${g.name} ${percent(g.value)}`).join("，")}${unknown.length === 0 ? "" : `；${unknown.join("、")}未知`}`,
    x: { title: "玩家模型（从弱到强）", scale: "CATEGORY", categories: known.map((g) => g.name) },
    y: { title: "胜率", scale: "PERCENT" },
    series: [{ name: "胜率", mark: "BAR", points: known.map((g) => ({ x: g.name, y: g.value })) }],
    bands: [{ axis: "Y", ...tierBand(t), name: `L2 的难度区间「${tierTitle(t.tier)}」${rangeText(t.interval)}` }],
  };
}
