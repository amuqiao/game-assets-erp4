// 出关报告里的四张图（B2-0010 §5）：每张图一句结论，数据全部来自已有读数；schema 约束见 `@erp4/sdk` 的 ReportBlockSchema。
import type { BuiltRecord, Ranked } from "./pick.ts";
import { type ChartBlock, MECH_TITLE, percent, RETRACT_TITLES, rangeText } from "./report-format.ts";

interface Tier {
  readonly tier: string;
  readonly interval: readonly [number, number];
}

const tierBand = (t: Tier) => ({
  from: t.interval[0],
  to: t.interval[1],
  name: `${t.tier} 区间 ${rangeText(t.interval)}`,
});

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
    summary: `精测 ${percent(value)}，${where}`,
    x: { title: "精测胜率", scale: "PERCENT" },
    y: { title: "档位", scale: "CATEGORY", categories: [t.tier] },
    series: [{ name: "精测胜率", mark: "POINT", points: [{ x: value, y: t.tier }] }],
    bands: [{ axis: "X", ...tierBand(t) }],
  };
}

/** ③ 摆机制：各机制分到与摆上的个数（分组柱状）。 */
export function mechanismChart(
  kinds: readonly { kind: keyof typeof MECH_TITLE; wanted: number; placed: number }[],
): ChartBlock {
  const short = kinds.filter((k) => k.placed < k.wanted).map((k) => MECH_TITLE[k.kind]);
  const wanted = kinds.reduce((n, k) => n + k.wanted, 0);
  const placed = kinds.reduce((n, k) => n + k.placed, 0);
  return {
    kind: "CHART",
    title: "各机制分到与摆上的个数",
    summary: `分到 ${wanted} 个、摆上 ${placed} 个，${short.length === 0 ? "全部摆上" : `${short.join("、")}没摆够`}`,
    x: { title: "机制", scale: "CATEGORY", categories: kinds.map((k) => MECH_TITLE[k.kind]) },
    y: { title: "个数（双车按对计）", scale: "NUMBER", min: 0 },
    series: [
      { name: "分到", mark: "BAR", points: kinds.map((k) => ({ x: MECH_TITLE[k.kind], y: k.wanted })) },
      { name: "摆上", mark: "BAR", points: kinds.map((k) => ({ x: MECH_TITLE[k.kind], y: k.placed })) },
    ],
  };
}

type Point = { x: number; y: number | null; note?: string };

/** ④ 加难：选中候选的快测胜率随评估变化；换起点处断开，撤回的步为灰点。 */
export function climbChart(build: BuiltRecord, t: Tier): ChartBlock {
  const accepted: Point[] = [];
  // 换起点处断开折线；竖线只标交出的起点从哪一步开始（起点数可远超标注线上限 50，逐个起点画线会让报告不合格）。
  let previous: number | null = null;
  for (const s of build.trace) {
    if (previous !== null && s.start !== previous) accepted.push({ x: s.evaluation, y: null });
    previous = s.start;
    accepted.push({ x: s.evaluation, y: s.wins / s.games });
  }
  const muted: Point[] = [];
  for (const [evaluation, start, op, reason, wins, games] of build.retracted) {
    if (wins === null || games === null) continue;
    muted.push({
      x: evaluation,
      y: wins / games,
      note: `第 ${start} 个起点的 ${op} 被撤回：${RETRACT_TITLES[reason]}`,
    });
  }
  const mine = build.trace.filter((s) => s.start === build.start);
  const first = mine[0];
  const rules = first ? [{ axis: "X" as const, at: first.evaluation, name: `交出的第 ${build.start} 个起点` }] : [];
  const last = mine[mine.length - 1];
  const retractedTotal = build.retracted.length;
  const path =
    first && last
      ? `交出的起点快测胜率从 ${percent(first.wins / first.games)} 走到 ${percent(last.wins / last.games)}，`
      : "";
  return {
    kind: "CHART",
    title: "加难过程的快测胜率",
    summary: `${path}接受 ${build.trace.length} 步，撤回 ${retractedTotal} 步（其中 ${muted.length} 步有快测读数）`,
    x: { title: "评估序号", scale: "NUMBER" },
    y: { title: "快测胜率", scale: "PERCENT" },
    series: [
      { name: "接受的步", mark: "LINE", points: accepted },
      ...(muted.length === 0
        ? []
        : [{ name: "撤回的步", mark: "POINT" as const, emphasis: "MUTED" as const, points: muted }]),
    ],
    bands: [{ axis: "Y", ...tierBand(t) }],
    ...(rules.length === 0 ? {} : { rules }),
  };
}

/** ⑥ 挑选：各候选的精测胜率（按名次），选中者高亮。 */
export function pickChart(ranked: readonly Ranked[], chosen: Ranked, t: Tier): ChartBlock {
  const name = (r: Ranked) => `候选 ${r.build.index}`;
  const point = (r: Ranked) => ({ x: r.measurement.readings.l2.wins / r.measurement.readings.l2.games, y: name(r) });
  const hits = ranked.filter((r) => r.hit).length;
  return {
    kind: "CHART",
    title: "各候选的精测胜率",
    summary: `${ranked.length} 个候选有精测读数，${hits} 个命中区间；选中${name(chosen)}（精测 ${percent(point(chosen).x)}）`,
    x: { title: "精测胜率", scale: "PERCENT" },
    y: { title: "候选（按名次）", scale: "CATEGORY", categories: ranked.map(name) },
    series: [
      { name: "未选中", mark: "POINT", points: ranked.filter((r) => r.build.index !== chosen.build.index).map(point) },
      { name: "选中", mark: "POINT", emphasis: "HIGHLIGHT", points: [point(chosen)] },
    ],
    bands: [{ axis: "X", ...tierBand(t) }],
  };
}
