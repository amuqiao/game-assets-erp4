// 画作报告（B2-0005 §4，`ReportDocument`）：预设与颜色区间；每张候选一节——背景或取景、各切法与一致率、选用切法、
// 合并明细（每轮的一对、ΔE、接触率、代价、改动格数、保真分）、点缀色清单、准入逐条；最后写选中哪张及理由。
import { type ProducedFile, REPORT_MEDIA_TYPE, type ReportBlock, type ReportDocument } from "@erp4/sdk";
import { paletteColor } from "../../shared/palette.ts";
import type { Assessment } from "./pipeline.ts";
import { type ArtSize, artSizeTitle } from "./sizes.ts";

export interface CandidateReport {
  /** 候选名，如「候选 1」。 */
  readonly name: string;
  /** 证据 id。 */
  readonly evidence_id: string;
  readonly assessment: Assessment;
}

const percent = (v: number) => Math.round(v * 1000) / 10;
const round2 = (v: number) => Math.round(v * 100) / 100;
const colorName = (key: string) => `${paletteColor(key).title}（${key}）`;
const shiftText = ([dx, dy]: readonly [number, number]) =>
  dx === 0 && dy === 0 ? "不平移" : `横 ${dx > 0 ? "+" : ""}${dx}/3 格、纵 ${dy > 0 ? "+" : ""}${dy}/3 格`;

function candidateSection({ name, evidence_id, assessment: a }: CandidateReport): ReportBlock {
  const blocks: ReportBlock[] = [{ kind: "METRIC", label: "证据", value: evidence_id }];
  if (a.background !== null) {
    blocks.push({ kind: "METRIC", label: "四边主导色", value: a.background.hex ?? "透明" });
    blocks.push({ kind: "METRIC", label: "边缘同色比例", value: percent(a.background.purity), unit: "%" });
  }
  if (a.composition === "SUBJECT" && a.background !== null)
    blocks.push({
      kind: "LIST",
      title: "不参与映射的近背景调色板色",
      entries: a.excluded.length === 0 ? ["无"] : a.excluded.map(colorName),
    });
  if (a.subject_share !== null)
    blocks.push({ kind: "METRIC", label: "主体占比", value: percent(a.subject_share), unit: "%" });
  if (a.frame !== null)
    blocks.push({
      kind: "METRIC",
      label: a.composition === "SUBJECT" ? "取景（主体包围盒扩到预设宽高比）" : "取景（中心最大裁切框）",
      value: `${round2(a.frame.w)}×${round2(a.frame.h)} 像素，左上 (${round2(a.frame.x)}, ${round2(a.frame.y)})`,
    });
  if (a.cuts.length > 0)
    blocks.push({
      kind: "TABLE",
      title: "切法",
      columns: [
        { key: "shift", label: "亚格平移" },
        { key: "agreement", label: "像素一致率（%）" },
        { key: "beads", label: "珠子数" },
        { key: "colors", label: "颜色数" },
      ],
      rows: a.cuts.map((c) => ({
        shift: shiftText(c.shift),
        agreement: percent(c.agreement),
        beads: c.beads,
        colors: c.colors,
      })),
    });
  if (a.chosen !== null) {
    blocks.push({ kind: "METRIC", label: "选用切法", value: shiftText(a.chosen.shift) });
    blocks.push({ kind: "METRIC", label: "量化后颜色数", value: a.chosen.quantized_colors });
    blocks.push({ kind: "METRIC", label: "保真分（规整后像素一致率）", value: percent(a.chosen.fidelity), unit: "%" });
    blocks.push({
      kind: "TABLE",
      title: "颜色合并（色差 × 边界惩罚）",
      columns: [
        { key: "pair", label: "一对" },
        { key: "from", label: "并掉" },
        { key: "into", label: "并入" },
        { key: "delta", label: "色差" },
        { key: "r", label: "接触率" },
        { key: "cost", label: "代价" },
        { key: "changed", label: "改动格数" },
        { key: "colors", label: "合并后颜色数" },
        { key: "fidelity", label: "逐格保真（%）" },
      ],
      rows: a.chosen.merges.map((m) => ({
        pair: m.pair.map(colorName).join(" / "),
        from: colorName(m.from),
        into: colorName(m.into),
        delta: round2(m.deltaE),
        r: round2(m.r),
        cost: round2(m.cost),
        changed: m.changedCells,
        colors: m.colors,
        fidelity: percent(m.fidelity),
      })),
    });
    blocks.push({
      kind: "LIST",
      title: "点缀色（珠子数少于 Smax）",
      entries:
        a.chosen.accents.length === 0 ? ["无"] : a.chosen.accents.map((c) => `${colorName(c.key)} ${c.beads} 颗`),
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
export function artworkReport(size: ArtSize, candidates: readonly CandidateReport[], chosen: number): ReportDocument {
  const pick = candidates[chosen] as CandidateReport;
  const picked = pick.assessment.chosen;
  if (picked === null) throw new Error(`artworkReport: ${pick.name} has no grid`);
  const colors = new Set(picked.grid.rows.join("").replaceAll(".", "")).size;
  return {
    blocks: [
      { kind: "METRIC", label: "预设尺寸", value: artSizeTitle(size) },
      { kind: "METRIC", label: "提示词颜色数", value: size.colors.max },
      ...candidates.map(candidateSection),
      {
        kind: "LIST",
        title: "选择",
        entries: [
          `选中${pick.name}：准入通过的候选里按「颜色数多 → 保真分高 → 序号小」排第一（${colors} 色，保真分 ${percent(picked.fidelity)}%）`,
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
