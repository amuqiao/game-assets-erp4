// 出关报告的公共格式：数字与区间的文字、两列明细表、带类别标签的配置表、各种中文名。
import type { ReportBlock } from "@erp4/sdk";
import type { MechanismKind } from "../../shared/index.ts";

export type TableBlock = Extract<ReportBlock, { kind: "TABLE" }>;
export type ChartBlock = Extract<ReportBlock, { kind: "CHART" }>;

export const round = (v: number, digits = 3) => Math.round(v * 10 ** digits) / 10 ** digits;
/** 百分比保留一位小数；需要精确值的读者看后面括号里的胜局 / 局数。 */
export const percent = (v: number) => `${round(v * 100, 1)}%`;
/** 损失值保留两位小数。 */
export const lossText = (v: number) => round(v, 2);
/** 起点与候选在数据里从 0 编号，报告里一律从 1 数（「第 1 个起点」「候选 1」）。 */
export const nth = (i: number) => i + 1;
export const interval = (v: readonly [number, number]) => (v[0] === v[1] ? `[${v[0]}]` : `[${v[0]}, ${v[1]}]`);
export const rate = (c: { wins: number; games: number }) =>
  `${percent(c.wins / c.games)}（胜 ${c.wins} / ${c.games} 局）`;
/** 与档位端点比较的验收值保留三位小数：49.99% 判偏难时不能显示成 50%。 */
export const exactPercent = (v: number) => `${round(v * 100, 3)}%`;
export const exactRate = (c: { wins: number; games: number }) =>
  `${exactPercent(c.wins / c.games)}（胜 ${c.wins} / ${c.games} 局）`;
/** 档位区间的文字，如「25–45%」。 */
export const rangeText = (v: readonly [number, number]) => `${round(v[0] * 100, 1)}–${percent(v[1])}`;

export type DetailRow = { readonly label: string; readonly value: number | string };

export const detailsTable = (rows: readonly DetailRow[], title?: string): TableBlock => ({
  kind: "TABLE",
  ...(title === undefined ? {} : { title }),
  columns: [
    { key: "label", label: "项目" },
    { key: "value", label: "值" },
  ],
  rows,
});

export const CATEGORY_TAGS = ["组件", "配置参数", "任务参数", "内部超参数"] as const;
export type Category = (typeof CATEGORY_TAGS)[number] | "本次派生";

export function classifiedTable(
  rows: readonly (DetailRow & { readonly category: Category })[],
  title: string,
): TableBlock {
  return {
    ...detailsTable(rows, title),
    columns: [
      { key: "category", label: "类别", format: "TAG", tags: CATEGORY_TAGS },
      { key: "label", label: "项目" },
      { key: "value", label: "值" },
    ],
  };
}

/** 每节开头的「输入 / 做法 / 结果」。 */
export const flow = (input: string, method: string, result: string): ReportBlock => ({
  kind: "LIST",
  entries: [`输入：${input}`, `做法：${method}`, `结果：${result}`],
});

export const MECH_TITLE: { readonly [K in MechanismKind]: string } = {
  freeze: "冰冻",
  pair: "双车",
  mystery: "神秘",
  tunnel: "隧道",
};

export const MECH_LEVEL_TITLE = {
  none: "无机制",
  light: "轻机制",
  medium: "中机制",
  heavy: "重机制",
  custom: "自定义密度",
  teach: "教学",
} as const;

/** 撤回原因，顺序同 `RETRACT_REASONS`。 */
export const RETRACT_TITLES = ["无解", "预算用完", "违反硬约束", "损失上升", "越过目标"] as const;

export const START_END_TITLE = {
  REACHED: "到达目标点",
  HARD: "偏难",
  PATIENCE: "耐心用尽",
  EVALUATIONS: "评估次数用完",
  NO_MOVE: "没有可走的操作",
  BASE_VIOLATION: "基础关违反约束",
  UNBUILT: "基础关构造失败",
  MECHANISM_SHORT: "机制摆不足",
} as const;
