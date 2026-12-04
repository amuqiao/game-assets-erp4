// 主题报告（B2-0005 §1.3，ADR-0023 §2，`ReportDocument`）：只有生成的主题有（手填登记没有可讲的过程）。结论常显——这一条
// 的校验项「要求 / 实际 / 判定」与来源一行；其后两步：① 抽词（这一条抽到什么、从多大的范围、同批抽了哪些）、② 写文案
// （模型、轮数、用量与不合格的原因）。文案本身在关键属性与原件里，报告不重复。每步默认收起、标题后跟一行结果；报告里不出现英文键。
import type { ReportBlock, ReportDocument } from "@erp4/sdk";
import { THEME_TEXT_MAX, THEME_TITLE_MAX, THEME_ZH_MAX } from "./job-schemas.ts";
import type { ChartBlock } from "./make/report-format.ts";
import { THEME_CATEGORIES, THEME_KINDS, type ThemeCategory, type ThemeKind } from "./vocab.ts";
import type { ThemeWord } from "./vocab-data.ts";

/** 写主题的一轮：模型（输出不可用时为 null）、用量与不合格原因（合格为空）。 */
export interface ThemeRound {
  readonly key: string;
  readonly model: string | null;
  readonly reasoning_effort: string;
  readonly usage: {
    readonly input_tokens: number;
    readonly cached_input_tokens: number;
    readonly output_tokens: number;
    readonly reasoning_tokens: number;
  } | null;
  readonly reasons: readonly string[];
}

/** 一批生成的经过：抽签范围、抽到的组合、当时生效的禁令与词表版本、写文案的各轮。 */
export interface ThemeBatch {
  readonly seed: number;
  readonly categories: readonly ThemeCategory[] | null;
  readonly kind: ThemeKind | null;
  /** 抽签范围内可抽的词数（已排除禁用规则下的词）。 */
  readonly pool: number;
  readonly draws: readonly ThemeWord[];
  readonly bans: readonly string[];
  readonly version: string;
  readonly rounds: readonly ThemeRound[];
}

export interface WrittenFields {
  readonly title: string;
  readonly subject_zh: string;
  readonly subject_en: string;
}

const step = (title: string, summary: string, blocks: readonly ReportBlock[]): ReportBlock => ({
  kind: "SECTION",
  title,
  summary,
  collapsed: true,
  blocks,
});

const pair = (w: ThemeWord) => `${THEME_CATEGORIES[w.category]} · ${THEME_KINDS[w.kind]}`;
const roundTitle = (r: ThemeRound) => `第 ${r.key.split("_")[1]} 轮`;
const passed = (batch: ThemeBatch) => batch.rounds.at(-1) as ThemeRound;

function conclusion(batch: ThemeBatch, index: number, theme: WrittenFields): ReportBlock {
  const draw = batch.draws[index] as ThemeWord;
  const rounds = batch.rounds.length;
  const check = (metric: string, requirement: string, actual: string) => ({
    metric,
    requirement,
    actual,
    verdict: "通过",
  });
  return {
    kind: "SECTION",
    title: "结论",
    blocks: [
      {
        kind: "TABLE",
        title: `灵感词「${draw.word}」（${pair(draw)}） · ${rounds === 1 ? "第 1 轮合格" : `修正后第 ${rounds} 轮合格`}`,
        columns: [
          { key: "metric", label: "验收项" },
          { key: "requirement", label: "要求" },
          { key: "actual", label: "实际" },
          { key: "verdict", label: "判定" },
        ],
        rows: [
          check("名称", `1–${THEME_TITLE_MAX} 字`, `${theme.title.length} 字`),
          check("中文描述", `1–${THEME_ZH_MAX} 字`, `${theme.subject_zh.length} 字`),
          check("英文描述", `1–${THEME_TEXT_MAX} 个英文字符`, `${theme.subject_en.length} 个`),
          check("同批不重复", "名称与英文描述都不与同批其他条相同", "无重复"),
        ],
      },
      { kind: "LIST", entries: [`写文案的模型：${passed(batch).model ?? "—"}；词表版本：${batch.version}`] },
    ],
  };
}

function drawStep(batch: ThemeBatch, index: number): ReportBlock {
  const draw = batch.draws[index] as ThemeWord;
  const n = batch.draws.length;
  const scope = [
    `题材：${batch.categories === null ? `全部 ${Object.keys(THEME_CATEGORIES).length} 个` : batch.categories.map((c) => THEME_CATEGORIES[c]).join("、")}`,
    `类型：${batch.kind === null ? "单物件与场景都抽" : `只抽${THEME_KINDS[batch.kind]}`}`,
    `范围内可抽 ${batch.pool} 个词（禁用规则下的词已排除）`,
    `生效的画面禁令：${batch.bans.length === 0 ? "无" : batch.bans.join("；")}`,
  ];
  return step(
    "① 抽词",
    `第 ${index + 1} / ${n} 条：${THEME_CATEGORIES[draw.category]} → ${THEME_KINDS[draw.kind]} → ${draw.word}（种子 ${batch.seed}）`,
    [
      { kind: "LIST", title: "抽签范围", entries: scope },
      {
        kind: "TABLE",
        title: `同批 ${n} 条`,
        columns: [
          { key: "order", label: "序号" },
          { key: "pair", label: "题材 · 类型" },
          { key: "word", label: "灵感词" },
          { key: "self", label: "" },
        ],
        rows: batch.draws.map((d, i) => ({
          order: i + 1,
          pair: pair(d),
          word: d.word,
          self: i === index ? "本条" : "",
        })),
      },
    ],
  );
}

/** 各轮 token 用量（分组柱）；没有用量的轮不画，一轮都没有就不出图。 */
function usageChart(rounds: readonly ThemeRound[]): ChartBlock | null {
  const used = rounds.filter((r) => r.usage !== null);
  if (used.length === 0) return null;
  const kinds = [
    ["输入", "input_tokens"],
    ["其中缓存", "cached_input_tokens"],
    ["输出", "output_tokens"],
    ["推理", "reasoning_tokens"],
  ] as const;
  const total = used.reduce((n, r) => n + (r.usage?.input_tokens ?? 0) + (r.usage?.output_tokens ?? 0), 0);
  return {
    kind: "CHART",
    title: "各轮 token 用量（整批共用）",
    summary: `${used.length} 次调用，输入加输出合计 ${total} token`,
    x: { title: "轮次", scale: "CATEGORY", categories: used.map(roundTitle) },
    y: { title: "token", scale: "NUMBER", min: 0 },
    series: kinds.map(([name, key]) => ({
      name,
      mark: "BAR",
      points: used.map((r) => ({ x: roundTitle(r), y: r.usage?.[key] ?? 0 })),
    })),
  };
}

function writeStep(batch: ThemeBatch): ReportBlock {
  const last = passed(batch);
  const bad = batch.rounds.filter((r) => r.reasons.length > 0);
  const chart = usageChart(batch.rounds);
  return step(
    "② 写文案",
    `${last.model ?? "—"}，推理 ${last.reasoning_effort}，整批一次调用${bad.length === 0 ? "，第 1 轮合格" : `，${bad.length} 轮不合格后修正`}`,
    [
      ...(chart === null ? [] : [chart]),
      ...(bad.length === 0
        ? []
        : [
            {
              kind: "LIST" as const,
              title: "不合格的轮（整批）",
              entries: bad.map((r) => `${roundTitle(r)}：${r.reasons.join("；")}`),
            },
          ]),
    ],
  );
}

/** 一条生成的主题的报告；`index` 是它在同批里的序号（从 0 数）。 */
export function themeReport(batch: ThemeBatch, index: number, theme: WrittenFields): ReportDocument {
  if (batch.draws[index] === undefined) throw new Error(`themeReport: no draw at ${index}`);
  if (batch.rounds.length === 0) throw new Error("themeReport: no write round");
  return { blocks: [conclusion(batch, index, theme), drawStep(batch, index), writeStep(batch)] };
}
