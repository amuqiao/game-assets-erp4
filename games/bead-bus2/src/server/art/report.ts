// 画作报告（B2-0005 §5，`ReportDocument`）：每张候选一节——背景主导色与纯色比例、被排除的近背景调色板色、主体占比、
// 各长边的珠子数与颜色数、合并了哪些颜色（谁并入谁、色差）、准入逐条；最后写选中哪张及理由。
import { type ProducedFile, REPORT_MEDIA_TYPE, type ReportBlock, type ReportDocument } from "@erp4/sdk";
import { type CurveRowSpec, rowBeads, rowTitle } from "../../shared/curve.ts";
import { paletteColor } from "../../shared/palette.ts";
import type { Assessment } from "./pipeline.ts";

export interface CandidateReport {
  /** 候选名，如「候选 1」。 */
  readonly name: string;
  /** 证据 id。 */
  readonly evidence_id: string;
  readonly assessment: Assessment;
}

const percent = (v: number) => Math.round(v * 1000) / 10;
const colorName = (key: string) => `${paletteColor(key).title}（${key}）`;
const REASON = { FEW_BEADS: "少于最少座位", TOO_MANY_COLORS: "超过颜色上限" } as const;

function candidateSection({ name, evidence_id, assessment: a }: CandidateReport): ReportBlock {
  const blocks: ReportBlock[] = [{ kind: "METRIC", label: "证据", value: evidence_id }];
  if (a.background !== null) {
    blocks.push({ kind: "METRIC", label: "背景主导色", value: a.background.hex ?? "透明" });
    blocks.push({ kind: "METRIC", label: "边缘纯色比例", value: percent(a.background.purity), unit: "%" });
    blocks.push({
      kind: "LIST",
      title: "不参与映射的近背景调色板色",
      entries: a.excluded.length === 0 ? ["无"] : a.excluded.map(colorName),
    });
  }
  if (a.subject_share !== null)
    blocks.push({ kind: "METRIC", label: "主体占比", value: percent(a.subject_share), unit: "%" });
  if (a.sizes.length > 0)
    blocks.push({
      kind: "TABLE",
      title: "各长边",
      columns: [
        { key: "side", label: "长边" },
        { key: "size", label: "网格" },
        { key: "beads", label: "珠子数" },
        { key: "colors", label: "颜色数" },
        { key: "in_range", label: "珠子数在区间" },
      ],
      rows: a.sizes.map((s) => ({
        side: s.side,
        size: `${s.width}×${s.height}`,
        beads: s.beads ?? "切不出",
        colors: s.colors ?? "—",
        in_range: s.in_range ? "是" : "否",
      })),
    });
  if (a.chosen !== null) {
    blocks.push({ kind: "METRIC", label: "选用长边", value: a.chosen.side, unit: "格" });
    blocks.push({ kind: "METRIC", label: "保真分（像素一致率）", value: percent(a.chosen.agreement), unit: "%" });
    blocks.push({
      kind: "TABLE",
      title: "颜色合并",
      columns: [
        { key: "from", label: "并掉" },
        { key: "into", label: "并入" },
        { key: "beads", label: "珠子数" },
        { key: "delta", label: "色差" },
        { key: "reason", label: "原因" },
      ],
      rows: a.chosen.merges.map((m) => ({
        from: colorName(m.from),
        into: colorName(m.into),
        beads: m.beads,
        delta: m.delta,
        reason: REASON[m.reason],
      })),
    });
  }
  if (a.checks.length > 0)
    blocks.push({
      kind: "TABLE",
      title: "准入",
      columns: [
        { key: "title", label: "条件" },
        { key: "expected", label: "要求" },
        { key: "actual", label: "实际" },
        { key: "ok", label: "结果" },
      ],
      rows: a.checks.map((c) => ({
        title: c.title,
        expected: c.expected,
        actual: c.actual,
        ok: c.ok ? "通过" : "不通过",
      })),
    });
  blocks.push({
    kind: "LIST",
    title: "结论",
    entries: a.problems.length === 0 ? ["准入通过"] : a.problems.map((p) => `不准入：${p}`),
  });
  return { kind: "SECTION", title: name, blocks };
}

/** 整份报告；`chosen` 是选中候选的下标。 */
export function artworkReport(
  row: CurveRowSpec,
  candidates: readonly CandidateReport[],
  chosen: number,
): ReportDocument {
  const beads = rowBeads(row);
  const pick = candidates[chosen] as CandidateReport;
  const pickBeads = (pick.assessment.chosen?.grid.rows.join("").replaceAll(".", "") ?? "").length;
  return {
    blocks: [
      { kind: "METRIC", label: "目标曲线行", value: rowTitle(row) },
      { kind: "METRIC", label: "珠子区间", value: `${beads.min}–${beads.max}` },
      ...candidates.map(candidateSection),
      {
        kind: "LIST",
        title: "选择",
        entries: [
          `选中${pick.name}：准入通过的候选里珠子数 ${pickBeads} 离区间中心 ${(beads.min + beads.max) / 2} 最近（同距取序号小的）`,
        ],
      },
    ],
  };
}

export const reportFile = (report: ReportDocument): ProducedFile => ({
  bytes: new TextEncoder().encode(JSON.stringify(report)),
  media_type: REPORT_MEDIA_TYPE,
});

/** 都不准入时的失败详情：逐张写明差在哪条。 */
export const rejectionDetail = (candidates: readonly CandidateReport[]): string =>
  candidates.map((c) => `${c.name}（${c.evidence_id}）：${c.assessment.problems.join("；")}`).join("\n");
