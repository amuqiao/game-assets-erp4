// 出关报告里的图（B2-0010 §5）：每张图一句结论，数据全部来自已有读数；数由平台直接标在图上（ADR-0023 §2），
// 同一组数据不再另出表。schema 约束见 `@erp4/sdk` 的 ReportBlockSchema。
// 起点与候选在图里一律从 1 数（`nth`）。
import { paletteColor, VISIBLE_ROWS } from "../../shared/index.ts";
import type { Admission } from "./admit.ts";
import type { BuildRecord, BuiltRecord, MeasuredRecord, Measurement, Ranked } from "./pick.ts";
import {
  type ChartBlock,
  lossText,
  MECH_TITLE,
  nth,
  percent,
  RETRACT_TITLES,
  rangeText,
  round,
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

/** 颜色在图里的名字：中文名（键），与画作报告一致。 */
export const colorName = (key: string) => `${paletteColor(key).title}（${key}）`;

/** 一个机制的参数：冰冻窗口、隧道长度或双车同伴。 */
export function mechanismParam(i: Mechanisms["items"][number]): string | null {
  if (i.window !== null) return `冰冻窗口 ${i.window}`;
  if (i.length !== null) return `隧道长度 ${i.length}`;
  if (i.mate !== null) return `同伴车 ${i.mate.car}（第 ${nth(i.mate.col)} 列第 ${nth(i.mate.pos)} 辆）`;
  return null;
}

// ─── ① 准入 ───

/** 被遮挡的颜色：每色够不到出口的珠子占比，完全被遮挡的高亮；车数在悬停。没有被遮挡的颜色时不出图。 */
export function occlusionChart(a: Admission): ChartBlock | null {
  const o = a.features.occluded;
  if (o.length === 0) return null;
  const point = (c: (typeof o)[number]) => ({ x: colorName(c.color), y: c.share, note: `${c.cars} 辆车` });
  const full = o.filter((c) => c.share >= 1);
  const partial = o.filter((c) => c.share < 1);
  const cars = o.reduce((n, c) => n + c.cars, 0);
  return {
    kind: "CHART",
    title: "被遮挡的颜色",
    summary: `${o.length} 色被遮挡（遮挡度 = 够不到出口的珠子占比；其中 ${full.length} 色完全被遮挡），共 ${cars} 辆车；其余颜色都能自己剥完`,
    x: { title: "颜色", scale: "CATEGORY", categories: o.map((c) => colorName(c.color)) },
    y: { title: "遮挡度", scale: "PERCENT" },
    series: [
      ...(partial.length === 0 ? [] : [{ name: "部分被遮挡", mark: "BAR" as const, points: partial.map(point) }]),
      ...(full.length === 0
        ? []
        : [{ name: "完全被遮挡", mark: "BAR" as const, emphasis: "HIGHLIGHT" as const, points: full.map(point) }]),
    ],
  };
}

/** 合并到 N：每并掉一色后的逐格保真分（第 0 次是原件，100%）；并掉哪色、色差与改色格数在悬停。没合并时不出图。 */
export function mergeChart(a: Admission): ChartBlock | null {
  if (a.merges.length === 0) return null;
  const last = a.merges[a.merges.length - 1] as Admission["merges"][number];
  return {
    kind: "CHART",
    title: "合并颜色后的保真分（逐格）",
    summary: `合并 ${a.merges.length} 次：${a.sourceColors} → ${last.colors} 色，逐格保真分降到 ${percent(last.fidelity)}`,
    x: { title: "合并次数", scale: "NUMBER", min: 0, max: a.merges.length },
    y: { title: "保真分（逐格）", scale: "PERCENT" },
    series: [
      {
        name: "保真分",
        mark: "LINE",
        points: [
          { x: 0, y: 1, note: `原件 ${a.sourceColors} 色` },
          ...a.merges.map((m, i) => ({
            x: i + 1,
            y: m.fidelity,
            note: `${colorName(m.from)} 并入 ${colorName(m.into)}，色差 ${round(m.deltaE, 2)}${m.reason === "distinct" ? "（< 同图最小色差）" : ""}，改色 ${m.changedCells} 格，剩 ${m.colors} 色`,
          })),
        ],
      },
    ],
  };
}

// ─── ③ 摆机制 ───

/** 四种机制各分到几个、摆上几个（双车按对计）。 */
export function mechanismCountChart(m: Mechanisms): ChartBlock {
  const kinds = m.kinds.map((k) => MECH_TITLE[k.kind]);
  const placed = m.kinds.reduce((n, k) => n + k.placed, 0);
  return {
    kind: "CHART",
    title: "各机制分到与摆上的个数（双车按对计）",
    summary: `抽到 ${m.drawn} 个名额，摆上 ${placed} 个${placed < m.drawn ? `，${m.drawn - placed} 个摆不下` : ""}`,
    x: { title: "机制", scale: "CATEGORY", categories: kinds },
    y: { title: "个数", scale: "NUMBER", min: 0 },
    series: [
      {
        name: "分到",
        mark: "BAR",
        emphasis: "MUTED",
        points: m.kinds.map((k) => ({ x: MECH_TITLE[k.kind], y: k.wanted })),
      },
      { name: "摆上", mark: "BAR", points: m.kinds.map((k) => ({ x: MECH_TITLE[k.kind], y: k.placed })) },
    ],
  };
}

/** ③ 摆机制：每个机制在开局车队里的位置（列 × 离队首第几辆），按种类分序列；双车两辆都画。 */
export function placementChart(m: Mechanisms, columns: number): ChartBlock {
  const column = (c: number) => `第 ${nth(c)} 列`;
  const series: Series[] = [];
  for (const kind of Object.keys(MECH_TITLE) as (keyof typeof MECH_TITLE)[]) {
    const points: Point[] = [];
    for (const i of m.items.filter((item) => item.kind === kind)) {
      const param = mechanismParam(i);
      points.push({ x: column(i.col), y: nth(i.pos), note: `载车 ${i.car}${param === null ? "" : `，${param}`}` });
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
    { name: "L2（命中依据）", value: ratio(r.l2) },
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

// ─── ④ 加难 ───

/** 各起点的底稿快测胜率，按结局分色，交出的起点高亮；没跑快测的起点不画、写进结论句。只有 1 个起点时不出图（结果行已写）。 */
export function startsChart(build: BuiltRecord, t: Tier): ChartBlock | null {
  if (build.start_details.length < 2) return null;
  const name = (i: number) => `起点 ${nth(i)}`;
  const details = build.start_details.map((d, i) => ({ ...d, i }));
  const drawn = details.filter((d) => d.wins !== null && d.games !== null);
  const point = (d: (typeof drawn)[number]) => ({
    x: name(d.i),
    y: (d.wins as number) / (d.games as number),
    note: `结局：${START_END_TITLE[d.end]}，胜 ${d.wins} / ${d.games} 局`,
  });
  const ends = [...new Set(drawn.filter((d) => d.i !== build.start).map((d) => d.end))];
  const delivered = drawn.filter((d) => d.i === build.start);
  const missing = details.length - drawn.length;
  return {
    kind: "CHART",
    title: "各起点的底稿快测胜率与结局",
    summary: `共 ${details.length} 个起点，交出第 ${nth(build.start)} 个（${START_END_TITLE[build.start_details[build.start]?.end ?? "UNBUILT"]}）${missing === 0 ? "" : `；${missing} 个起点没跑快测，不画`}`,
    x: { title: "起点", scale: "CATEGORY", categories: details.map((d) => name(d.i)) },
    y: { title: "底稿快测胜率", scale: "PERCENT" },
    series: [
      ...ends.map((end) => ({
        name: START_END_TITLE[end],
        mark: "BAR" as const,
        points: drawn.filter((d) => d.i !== build.start && d.end === end).map(point),
      })),
      ...(delivered.length === 0
        ? []
        : [
            {
              name: `交出（${START_END_TITLE[(delivered[0] as (typeof drawn)[number]).end]}）`,
              mark: "BAR" as const,
              emphasis: "HIGHLIGHT" as const,
              points: delivered.map(point),
            },
          ]),
    ],
    bands: [{ axis: "Y", ...tierBand(t) }],
  };
}

/** 撤回的步按原因计数；没有撤回时不出图。 */
export function retractChart(build: BuiltRecord): ChartBlock | null {
  const t = build.retractions;
  const counts = [t.unsolvable, t.budget_exhausted, t.constraint, t.loss_up, t.crossed];
  const total = counts.reduce((n, c) => n + c, 0);
  if (total === 0) return null;
  const top = counts.indexOf(Math.max(...counts));
  return {
    kind: "CHART",
    title: "撤回的原因",
    summary: `撤回 ${total} 步，最多的是「${RETRACT_TITLES[top]}」${counts[top]} 步`,
    x: { title: "原因", scale: "CATEGORY", categories: [...RETRACT_TITLES] },
    y: { title: "步数", scale: "NUMBER", min: 0 },
    series: [
      { name: "步数", mark: "BAR", points: RETRACT_TITLES.map((title, i) => ({ x: title, y: counts[i] ?? 0 })) },
    ],
  };
}

// ─── ⑥ 挑选 ───

/**
 * 有精测读数的候选的精测胜率，叠难度区间带：本件高亮，违反约束或没参加排序的置灰；快测胜率、损失、名次与违反项在
 * 悬停。少于 2 个可画的候选时不出图（不挑选，结论句已写明）。
 */
export function candidatesChart(
  builds: readonly BuildRecord[],
  measurements: ReadonlyMap<number, Measurement>,
  ranked: readonly Ranked[],
  chosen: Ranked,
  violationsOf: (b: BuiltRecord, m: Measurement) => readonly string[],
  t: Tier,
): ChartBlock | null {
  const rankOf = new Map(ranked.map((r, i) => [r.build.index, { r, name: i + 1 }]));
  const rows = builds.flatMap((b) => {
    const m = measurements.get(b.index);
    if (b.status !== "BUILT" || m === undefined || m.readings === null) return [];
    return [{ b, m, readings: m.readings, rank: rankOf.get(b.index), violations: violationsOf(b, m) }];
  });
  if (rows.length < 2) return null;
  const name = (index: number) => `候选 ${nth(index)}`;
  const point = (row: (typeof rows)[number]) => ({
    x: name(row.b.index),
    y: ratio(row.readings.l2),
    note: [
      `快测 ${percent(ratio(row.b.quick))}`,
      row.rank === undefined
        ? "未参加排序"
        : `精测损失 ${lossText(row.rank.r.precise.loss)}，名次 ${row.rank.name}，${row.rank.r.hit ? "命中" : "未命中"}`,
      ...(row.violations.length === 0 ? [] : [`违反：${row.violations.join("；")}`]),
    ].join("\n"),
  });
  const mine = rows.filter((r) => r.b.index === chosen.build.index);
  const out = rows.filter((r) => r.b.index !== chosen.build.index && (r.rank === undefined || r.violations.length > 0));
  const rest = rows.filter((r) => r.b.index !== chosen.build.index && !out.includes(r));
  return {
    kind: "CHART",
    title: "候选的精测胜率",
    summary: `${rows.length} 个候选有精测读数，${rows.filter((r) => r.rank?.r.hit === true).length} 个命中难度区间；本件是${name(chosen.build.index)}`,
    x: { title: "候选", scale: "CATEGORY", categories: rows.map((r) => name(r.b.index)) },
    y: { title: "精测胜率", scale: "PERCENT" },
    series: [
      { name: "本件", mark: "BAR", emphasis: "HIGHLIGHT", points: mine.map(point) },
      ...(rest.length === 0 ? [] : [{ name: "其他候选", mark: "BAR" as const, points: rest.map(point) }]),
      ...(out.length === 0
        ? []
        : [{ name: "违反约束或未排序", mark: "BAR" as const, emphasis: "MUTED" as const, points: out.map(point) }]),
    ],
    bands: [{ axis: "Y", ...tierBand(t) }],
  };
}

// ─── ⑦ 出件 ───

/** 全部候选合计的对局数：快测、加测、精测各多少局。 */
export function workloadChart(games: { quick: number; extra: number; precise: number }): ChartBlock {
  const rows = [
    { x: "快测", y: games.quick },
    { x: "加测", y: games.extra },
    { x: "精测", y: games.precise },
  ];
  const total = rows.reduce((n, r) => n + r.y, 0);
  const top = rows.reduce((a, b) => (b.y > a.y ? b : a));
  return {
    kind: "CHART",
    title: "对局数（全部候选合计）",
    summary: `共 ${total} 局，${top.x}最多（${top.y} 局）`,
    x: { title: "对局", scale: "CATEGORY", categories: rows.map((r) => r.x) },
    y: { title: "局数", scale: "NUMBER", min: 0 },
    series: [{ name: "局数", mark: "BAR", points: rows }],
  };
}
