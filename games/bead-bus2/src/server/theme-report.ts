// 主题报告（B2-0005 §1.3，ADR-0023 §2，`ReportDocument`）：只有生成的主题有（手填登记没有可讲的过程）。报告只讲这一件
// ——同批的其他件、被过滤的条与整批用量属于 Job，不进件的报告。结论常显：这一条的校验项「要求 / 实际 / 判定」与来源一行；
// 其后两步：① 抽词（这一条抽到什么、从多大的范围）、② 写文案（模型与推理强度）。文案本身在关键属性与原件里，报告不重复。
import type { ReportBlock, ReportDocument } from "@erp4/sdk";
import { THEME_TEXT_MAX, THEME_TITLE_MAX, THEME_ZH_MAX } from "./job-schemas.ts";
import { THEME_CATEGORIES, THEME_KINDS, type ThemeCategory, type ThemeKind } from "./vocab.ts";
import type { ThemeWord } from "./vocab-data.ts";

/** 生成这一件时的条件：抽签范围、当时生效的禁令与词表版本、写文案的模型。 */
export interface ThemeBatch {
  readonly seed: number;
  readonly categories: readonly ThemeCategory[] | null;
  readonly kind: ThemeKind | null;
  /** 抽签范围内可抽的词数（已排除禁用规则下的词）。 */
  readonly pool: number;
  readonly bans: readonly string[];
  readonly version: string;
  readonly model: string;
  readonly reasoning_effort: string;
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

function conclusion(batch: ThemeBatch, draw: ThemeWord, theme: WrittenFields): ReportBlock {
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
        title: `灵感词「${draw.word}」（${THEME_CATEGORIES[draw.category]} · ${THEME_KINDS[draw.kind]}） · 合格`,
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
        ],
      },
      { kind: "LIST", entries: [`写文案的模型：${batch.model}；词表版本：${batch.version}`] },
    ],
  };
}

function drawStep(batch: ThemeBatch, draw: ThemeWord): ReportBlock {
  const scope = [
    `题材：${batch.categories === null ? `全部 ${Object.keys(THEME_CATEGORIES).length} 个` : batch.categories.map((c) => THEME_CATEGORIES[c]).join("、")}`,
    `类型：${batch.kind === null ? "单物件与场景都抽" : `只抽${THEME_KINDS[batch.kind]}`}`,
    `范围内可抽 ${batch.pool} 个词（禁用规则下的词已排除）`,
    `生效的画面禁令：${batch.bans.length === 0 ? "无" : batch.bans.join("；")}`,
  ];
  return step(
    "① 抽词",
    `${THEME_CATEGORIES[draw.category]} → ${THEME_KINDS[draw.kind]} → ${draw.word}（种子 ${batch.seed}）`,
    [{ kind: "LIST", title: "抽签范围", entries: scope }],
  );
}

/** 一件生成的主题的报告。 */
export function themeReport(batch: ThemeBatch, draw: ThemeWord, theme: WrittenFields): ReportDocument {
  return {
    blocks: [
      conclusion(batch, draw, theme),
      drawStep(batch, draw),
      step("② 写文案", `${batch.model}，推理 ${batch.reasoning_effort}，与同批一起一次写成`, []),
    ],
  };
}
