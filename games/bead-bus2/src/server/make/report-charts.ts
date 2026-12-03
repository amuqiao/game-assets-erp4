// 出关报告里的图（B2-0010 §5）：每张图一句结论，数据全部来自已有读数；schema 约束见 `@erp4/sdk` 的 ReportBlockSchema。
// 起点与候选在图里一律从 1 数（`nth`）。
import { VISIBLE_ROWS } from "../../shared/index.ts";
import type { BuiltRecord, MeasuredRecord, Ranked } from "./pick.ts";
import {
  type ChartBlock,
  exactPercent,
  MECH_TITLE,
  nth,
  percent,
  RETRACT_TITLES,
  rangeText,
  START_END_TITLE,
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
  name: `${t.tier} 区间 ${rangeText(t.interval)}`,
});

const ratio = (c: { wins: number; games: number }) => c.wins / c.games;

/** 结论：子弹图，档位区间带 + 精测胜率点。 */
export function bulletChart(t: Tier, value: number): ChartBlock {
  const [lo, hi] = t.interval;
  const where =
    value < lo
      ? `低于 ${t.tier} 区间 ${rangeText(t.interval)}（偏难）`
      : value > hi
        ? `高于 ${t.tier} 区间 ${rangeText(t.interval)}（偏易）`
        : `落在 ${t.tier} 区间 ${rangeText(t.interval)} 内`;
  return {
    kind: "CHART",
    title: "精测胜率与档位区间",
    summary: `精测 ${exactPercent(value)}，${where}`,
    x: { title: "精测胜率", scale: "PERCENT" },
    y: { title: "档位", scale: "CATEGORY", categories: [t.tier] },
    series: [{ name: "精测胜率", mark: "POINT", points: [{ x: value, y: t.tier }] }],
    bands: [{ axis: "X", ...tierBand(t) }],
  };
}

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
 * 是加测）；撤回的步按原因分序列。竖线只标交出的起点从哪一步开始（起点数可远超标注线上限 50）。
 */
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
    ...(first
      ? { rules: [{ axis: "X" as const, at: first.evaluation, name: `交出的第 ${nth(build.start)} 个起点` }] }
      : {}),
  };
}

/** ⑤ 精测：同一关给不同水平的玩家模型玩的胜率，从弱到强；未知的读数不画、在结论里写明。 */
export function ladderChart(m: MeasuredRecord, t: Tier): ChartBlock {
  const r = m.readings;
  const rungs: { name: string; value: number | null }[] = [
    { name: "随机", value: r.p_rand },
    { name: "可见贪心", value: r.p_greedy },
    { name: "L1（前瞻 1 步）", value: ratio(r.l1) },
    { name: "L2（前瞻 2 步）", value: ratio(r.l2) },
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
    bands: [{ axis: "Y", ...tierBand(t), name: `L2 的 ${t.tier} 区间 ${rangeText(t.interval)}` }],
  };
}

/** ⑥ 挑选：各候选的精测胜率（按名次），选中者高亮；快档胜率作浅色对照，看快测估得准不准。 */
export function pickChart(ranked: readonly Ranked[], chosen: Ranked, t: Tier): ChartBlock {
  const name = (r: Ranked) => `候选 ${nth(r.build.index)}`;
  const precise = (r: Ranked) => ({ x: ratio(r.measurement.readings.l2), y: name(r) });
  const hits = ranked.filter((r) => r.hit).length;
  return {
    kind: "CHART",
    title: "各候选的精测胜率",
    summary: `${ranked.length} 个候选有精测读数，${hits} 个命中区间；选中${name(chosen)}（精测 ${percent(precise(chosen).x)}）`,
    x: { title: "胜率", scale: "PERCENT" },
    y: { title: "候选（按名次）", scale: "CATEGORY", categories: ranked.map(name) },
    series: [
      {
        name: "快档胜率",
        mark: "POINT",
        emphasis: "MUTED",
        points: ranked.map((r) => ({ x: ratio(r.build.quick), y: name(r) })),
      },
      {
        name: "精测胜率（未选中）",
        mark: "POINT",
        points: ranked.filter((r) => r.build.index !== chosen.build.index).map(precise),
      },
      { name: "精测胜率（选中）", mark: "POINT", emphasis: "HIGHLIGHT", points: [precise(chosen)] },
    ],
    bands: [{ axis: "X", ...tierBand(t) }],
  };
}
