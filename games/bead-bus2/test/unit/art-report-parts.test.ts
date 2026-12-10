// 出画报告的部件（ADR-0023 §2）：结论的「要求、实测、判定」与逐项表跟评估结果一致；步骤编号只给顶层收起的步骤。
import type { ReportBlock } from "@erp4/sdk";
import { describe, expect, test } from "vitest";
import { evaluate } from "../../src/server/art/evaluate.ts";
import { numberSteps, pictureMetricsTable, pictureRow, step } from "../../src/server/art/report-parts.ts";
import { artSizeByKey } from "../../src/server/art/sizes.ts";
import { calmBackdropGrid } from "./chains/pixel-openai/render.ts";

const picture = evaluate(calmBackdropGrid(38, 52), artSizeByKey("s38x52"), null).picture;

describe("report parts", () => {
  test("the picture row says hit or not as the evaluation does, and names every metric out of its interval", () => {
    const row = pictureRow(picture);
    expect(row.verdict).toBe(picture.hit ? "命中" : "未命中");
    const outside = picture.resolved.model.keys.filter((k) => (picture.gaps[k] ?? 0) > 0);
    expect(row.measured.includes("越界")).toBe(outside.length > 0);
  });

  test("the metric table has one row per evaluated metric, out of interval exactly where the gap is positive", () => {
    const table = pictureMetricsTable(picture);
    if (table.kind !== "TABLE") throw new Error("expected a table");
    expect(table.rows).toHaveLength(picture.resolved.model.keys.length);
    picture.resolved.model.keys.forEach((k, i) => {
      const verdict = String(table.rows[i]?.verdict);
      if (picture.values[k] === null) expect(verdict).toBe("不计");
      else expect(verdict.startsWith("越界")).toBe((picture.gaps[k] ?? 0) > 0);
    });
    // 报告里不出现英文键（ADR-0023 §2）。
    expect(table.rows.map((r) => String(r.metric))).not.toContainEqual(expect.stringMatching(/^[a-z_0-9]+$/));
  });

  test("only top-level collapsed steps are numbered, in order; the effective config is not", () => {
    const blocks: ReportBlock[] = [
      { kind: "TABLE", title: "结论", columns: [], rows: [] },
      step("抽卡", "a", []),
      { kind: "SECTION", title: "常显", blocks: [] },
      step("评估", "b", []),
      step("生效配置", "c", []),
    ];
    expect(numberSteps(blocks).map((b) => ("title" in b ? b.title : ""))).toEqual([
      "结论",
      "① 抽卡",
      "常显",
      "② 评估",
      "生效配置",
    ]);
  });
});
