// 主题报告（B2-0005 §1.3，ADR-0023 §2，`ReportDocument`）：只有生成的主题有（手填登记没有可讲的过程）。结论常显——这一条
// 的校验项「要求 / 实际 / 判定」与来源一行；其后两步：① 抽词（这一条抽到什么、从多大的范围、同批抽了哪些）、② 写文案
// （模型、用量、同批留下几条，过滤掉的逐条原因）。每步默认收起、标题后跟一行结果；文案本身在关键属性与原件里，报告不重复。
import type { ReportBlock, ReportDocument } from "@erp4/sdk";
import { THEME_TEXT_MAX, THEME_TITLE_MAX, THEME_ZH_MAX } from "./job-schemas.ts";
import { THEME_CATEGORIES, THEME_KINDS, type ThemeCategory, type ThemeKind } from "./vocab.ts";
import type { ThemeWord } from "./vocab-data.ts";

/** 同批被过滤掉的一条：序号（从 0 数）、模型写的名称与原因。 */
export interface DroppedTheme {
  readonly index: number;
  readonly title: string;
  readonly reasons: readonly string[];
}

/** 一批生成的经过：抽签范围、抽到的组合、当时生效的禁令与词表版本、写文案的那次调用与过滤掉的条。 */
export interface ThemeBatch {
  readonly seed: number;
  readonly categories: readonly ThemeCategory[] | null;
  readonly kind: ThemeKind | null;
  /** 抽签范围内可抽的词数（已排除禁用规则下的词）。 */
  readonly pool: number;
  readonly draws: readonly ThemeWord[];
  readonly bans: readonly string[];
  readonly version: string;
  readonly model: string;
  readonly reasoning_effort: string;
  readonly usage: { readonly input_tokens: number; readonly output_tokens: number } | null;
  readonly dropped: readonly DroppedTheme[];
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

function conclusion(batch: ThemeBatch, index: number, theme: WrittenFields): ReportBlock {
  const draw = batch.draws[index] as ThemeWord;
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
        title: `灵感词「${draw.word}」（${pair(draw)}） · 合格`,
        columns: [
          { key: "metric", label: "验收项" },
          { key: "requirement", label: "要求" },
          { key: "actual", label: "实际" },
          { key: "verdict", label: "判定" },
        ],
        rows: [
          check("名称", `1–${THEME_TITLE_MAX} 字，不夹英文字母`, `${theme.title.length} 字`),
          check("中文描述", `1–${THEME_ZH_MAX} 字，不夹英文字母`, `${theme.subject_zh.length} 字`),
          check("英文描述", `1–${THEME_TEXT_MAX} 个英文字符`, `${theme.subject_en.length} 个`),
          check("同批不重复", "名称与英文描述都不与同批前面的相同", "无重复"),
        ],
      },
      { kind: "LIST", entries: [`写文案的模型：${batch.model}；词表版本：${batch.version}`] },
    ],
  };
}

function drawStep(batch: ThemeBatch, index: number): ReportBlock {
  const draw = batch.draws[index] as ThemeWord;
  const n = batch.draws.length;
  const dropped = new Set(batch.dropped.map((d) => d.index));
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
          { key: "note", label: "" },
        ],
        rows: batch.draws.map((d, i) => ({
          order: i + 1,
          pair: pair(d),
          word: d.word,
          note: i === index ? "本条" : dropped.has(i) ? "已过滤" : "",
        })),
      },
    ],
  );
}

function writeStep(batch: ThemeBatch): ReportBlock {
  const n = batch.draws.length;
  const usage =
    batch.usage === null ? "" : `，输入 ${batch.usage.input_tokens} / 输出 ${batch.usage.output_tokens} token`;
  return step(
    "② 写文案",
    `${batch.model}，推理 ${batch.reasoning_effort}，整批一次调用${usage}；${n} 条留 ${n - batch.dropped.length} 条`,
    batch.dropped.length === 0
      ? []
      : [
          {
            kind: "LIST",
            title: "过滤掉的条",
            entries: batch.dropped.map(
              (d) =>
                `第 ${d.index + 1} 条（${(batch.draws[d.index] as ThemeWord).word}）「${d.title}」：${d.reasons.join("；")}`,
            ),
          },
        ],
  );
}

/** 一条生成的主题的报告；`index` 是它在同批里的序号（从 0 数）。 */
export function themeReport(batch: ThemeBatch, index: number, theme: WrittenFields): ReportDocument {
  if (batch.draws[index] === undefined) throw new Error(`themeReport: no draw at ${index}`);
  return { blocks: [conclusion(batch, index, theme), drawStep(batch, index), writeStep(batch)] };
}
