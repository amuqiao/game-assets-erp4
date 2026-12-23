// 出画报告的部件（ADR-0023 §2「报告顺序」，B2-0005 §4.3）：结论是「要求、实测、判定」对照（常显）；其余按生产链路一步
// 一节（顶层收起、带一句结论，编号由 `numberSteps` 加）；内部 id（链路键、模型与登记项的版本）只在最后收起的「生效配置」里。
import type { ReportBlock } from "@erp4/sdk";
import { percent } from "../make/report-format.ts";
import { BENCHMARK_METRICS } from "./benchmark.ts";
import { PICTURE_RANGE, type PictureAssessment, type PictureKey } from "./picture/index.ts";

/** 结论的一行：项、要求、实测、判定（只记录的项判定为「—」）。 */
export interface ConclusionRow {
  readonly item: string;
  readonly requirement: string;
  readonly measured: string;
  readonly verdict: string;
}

export function conclusionTable(rows: readonly ConclusionRow[]): ReportBlock {
  return {
    kind: "TABLE",
    title: "结论",
    columns: [
      { key: "item", label: "项" },
      { key: "requirement", label: "要求" },
      { key: "measured", label: "实测" },
      { key: "verdict", label: "判定" },
    ],
    rows: rows.map((r) => ({ ...r })),
  };
}

/** 准入（B2-0005 §5）：没过的条目写进实测。 */
export const admissionRow = (problems: readonly string[]): ConclusionRow => ({
  item: "准入",
  requirement: "尺寸、颜色数、同图色差、空格、能出珠",
  measured: problems.length === 0 ? "全部通过" : problems.join("；"),
  verdict: problems.length === 0 ? "通过" : "不通过",
});

/** 比例类读数按百分比显示。 */
const RATIO_KEYS: ReadonlySet<PictureKey> = new Set(
  (Object.keys(PICTURE_RANGE) as PictureKey[]).filter((k) => PICTURE_RANGE[k][1] === 1),
);
const TITLES = new Map<string, string>([
  ...BENCHMARK_METRICS.map((m) => [m.key, m.title] as const),
  ["fidelity", "保真分"],
]);
export const metricTitle = (key: string): string => TITLES.get(key) ?? key;

const metricValue = (key: PictureKey, value: number) => (RATIO_KEYS.has(key) ? percent(value) : String(value));

/** 区间的读法：一端是值域边界就只写另一端，两端都是即「不限」。 */
function intervalText(key: PictureKey, [lo, hi]: readonly [number, number]): string {
  const [min, max] = PICTURE_RANGE[key];
  if (lo <= min && hi >= max) return "不限";
  if (lo <= min) return `≤ ${metricValue(key, hi)}`;
  if (hi >= max) return `≥ ${metricValue(key, lo)}`;
  return `${metricValue(key, lo)}–${metricValue(key, hi)}`;
}

/** 规格名：画面模型里该区间名的中文名。 */
const profileTitle = (picture: PictureAssessment) =>
  picture.resolved.model.profiles[picture.resolved.profile]?.title ?? picture.resolved.profile;

/** 越界的读数（中文名）。 */
const outsideOf = (picture: PictureAssessment) =>
  picture.resolved.model.keys.filter((k) => (picture.gaps[k] ?? 0) > 0).map(metricTitle);

/** 画面规格（B2-0006 §8）：损失 0 即命中；实测写损失与越界项。 */
export function pictureRow(picture: PictureAssessment, label = ""): ConclusionRow {
  const outside = outsideOf(picture);
  return {
    item: `画面规格「${profileTitle(picture)}」${label}`,
    requirement: "评估指标都在区间内（损失 0）",
    measured: `损失 ${picture.loss}${outside.length === 0 ? "" : `；越界：${outside.join("、")}`}`,
    verdict: picture.hit ? "命中" : "未命中",
  };
}

/** 保真分：只记录（进画面损失）。 */
export const fidelityRow = (fidelity: number | null): ConclusionRow => ({
  item: "保真分",
  requirement: "只记录",
  measured: fidelity === null ? "缺项（没有原图可比）" : percent(fidelity),
  verdict: "—",
});

/** 一张画的评估指标逐项：区间、实测、判定。 */
export function pictureMetricsTable(picture: PictureAssessment): ReportBlock {
  return {
    kind: "TABLE",
    title: `画面规格「${profileTitle(picture)}」逐项`,
    columns: [
      { key: "metric", label: "指标" },
      { key: "interval", label: "区间" },
      { key: "value", label: "实测" },
      { key: "verdict", label: "判定" },
    ],
    rows: picture.resolved.model.keys.map((key) => {
      const value = picture.values[key];
      const interval = picture.resolved.intervals[key];
      if (interval === undefined) throw new Error(`no interval for ${key}`);
      const gap = picture.gaps[key] ?? 0;
      return {
        metric: metricTitle(key),
        interval: intervalText(key, interval),
        value: value === null ? "缺项" : metricValue(key, value),
        verdict: value === null ? "不计" : gap > 0 ? `越界 ${Math.round(gap * 100) / 100}` : "区间内",
      };
    }),
  };
}

/** 多张候选的读数表：每个候选一行，列是全部评估指标。 */
export function candidateReadingsTable(
  rows: readonly { readonly label: string; readonly picture: PictureAssessment; readonly verdict: string }[],
): ReportBlock {
  const keys = rows[0]?.picture.resolved.model.keys ?? [];
  return {
    kind: "TABLE",
    title: "读数",
    columns: [
      { key: "n", label: "候选" },
      { key: "loss", label: "画面损失" },
      ...keys.map((k) => ({ key: k, label: metricTitle(k) })),
      { key: "verdict", label: "判定" },
    ],
    rows: rows.map((r) => ({
      n: r.label,
      loss: r.picture.loss,
      ...Object.fromEntries(
        keys.map((k) => {
          const v = r.picture.values[k];
          return [k, v === null ? "缺项" : metricValue(k, v)];
        }),
      ),
      verdict: r.verdict,
    })),
  };
}

/** 最后一节「生效配置」：链路、模型与登记项的身份与版本、尺寸、种子（查值用）。 */
export function configSection(
  rows: readonly { readonly label: string; readonly value: string | number }[],
): ReportBlock {
  return {
    kind: "SECTION",
    title: "生效配置",
    // 收起时也显示摘要：只写有哪些项，内部 id 只在展开后的表里（ADR-0023 §2）。
    summary: rows.map((r) => r.label).join("、"),
    collapsed: true,
    blocks: [
      {
        kind: "TABLE",
        columns: [
          { key: "label", label: "项目" },
          { key: "value", label: "值" },
        ],
        rows: rows.map((r) => ({ ...r })),
      },
    ],
  };
}

const CIRCLED = "①②③④⑤⑥⑦⑧⑨⑩⑪⑫";

/** 给顶层收起的步骤节按顺序编号（①…），「生效配置」不编号。 */
export function numberSteps(blocks: readonly ReportBlock[]): ReportBlock[] {
  let n = 0;
  return blocks.map((b) => {
    if (b.kind !== "SECTION" || b.collapsed !== true || b.title === "生效配置") return b;
    const mark = CIRCLED[n] ?? `${n + 1}.`;
    n += 1;
    return { ...b, title: `${mark} ${b.title}` };
  });
}

/** 一步：顶层收起的节，`summary` 是这一步的结论。 */
export const step = (title: string, summary: string, blocks: readonly ReportBlock[]): ReportBlock => ({
  kind: "SECTION",
  title,
  summary: summary.slice(0, 200),
  collapsed: true,
  blocks: [...blocks],
});
