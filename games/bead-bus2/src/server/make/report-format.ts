// 出关报告的公共格式：数字与区间的文字、两列明细表、带类别标签的配置表、各种中文名。
import type { ReportBlock } from "@erp4/sdk";
import { type MechanismKind, SIZE_PRESETS } from "../../shared/index.ts";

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
/** 与难度区间端点比较的验收值保留三位小数：49.99% 判偏难时不能显示成 50%。 */
/**
 * 与难度区间端点比较的百分比：默认一位小数；舍入后会与端点混淆时（如 49.96% 在 50% 下沿外却显示成 50%）多保留几位，
 * 直到能分清（B2-0010 §5）。
 */
export function boundaryPercent(v: number, bounds: readonly [number, number]): string {
  for (let digits = 1; digits < 6; digits++) {
    const shown = round(v * 100, digits) / 100;
    const confused = bounds.some((b) => shown === b && v !== b);
    if (!confused) return `${round(v * 100, digits)}%`;
  }
  return `${round(v * 100, 6)}%`;
}

export const boundaryRate = (c: { wins: number; games: number }, bounds: readonly [number, number]) =>
  `${boundaryPercent(c.wins / c.games, bounds)}（胜 ${c.wins} / ${c.games} 局）`;
/** 难度区间的文字，如「25–45%」。 */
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

/** 每步展开后的开头「输入 / 做法」；这一步的结果写在节标题后的 summary（收起时也看得到）。 */
export const flow = (input: string, method: string): ReportBlock => ({
  kind: "LIST",
  entries: [`输入：${input}`, `做法：${method}`],
});

export const MECH_TITLE: { readonly [K in MechanismKind]: string } = {
  freeze: "冰冻",
  pair: "双车",
  mystery: "神秘",
  tunnel: "隧道",
};

/**
 * 难度模型里胜率区间的中文名（B2-0008 §3）。它是规格要求的胜率区间，不是档位（档位是产品阶梯，B2-0007），报告里写
 * 「难度区间「常规」」，不写「regular 档」。
 */
const DIFFICULTY_TIER_TITLE: { readonly [tier: string]: string } = {
  starter: "入门",
  easy: "轻松",
  regular: "常规",
  hard: "难",
  tutorial: "教学",
};

export function tierTitle(tier: string): string {
  const title = DIFFICULTY_TIER_TITLE[tier];
  if (title === undefined) throw new RangeError(`unknown difficulty tier ${tier}`);
  return title;
}

/** 尺寸键的显示（「24×28」）。 */
export function sizeTitle(key: string): string {
  const preset = SIZE_PRESETS.find((p) => p.key === key);
  if (preset === undefined) throw new RangeError(`unknown size ${key}`);
  return `${preset.width}×${preset.height}`;
}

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
