// 出关报告快照（B2-0014 §1.1）：报告与黄金输出分开，报告措辞与结构的改动只在这里体现，不触发组件版本规则。改了报告
// 先看快照差异是否符合 B2-0010 §5，再用 `vitest -u` 更新快照文件。
import { ReportDocumentSchema } from "@erp4/sdk";
import { expect, test } from "vitest";
import { remeasureReport } from "../../src/server/remeasure.ts";
import { artworkInput, reportOf, runMake } from "./support/make.ts";

test("the level report of a fixed run: acceptance, effective config, other readings and diagnostics", async () => {
  const run = await runMake(
    {
      spec: "starter",
      seed: 7,
      candidates: 2,
      config: { stop: { evaluations: 20, patience: 5 } },
    },
    artworkInput("s17x18", "猫"),
    // 配置自己带停止规则（evaluations 20）：不再加测试用的小上限。
    { smallStop: false },
  );
  await expect(`${JSON.stringify(reportOf(run.output), null, 2)}\n`).toMatchFileSnapshot(
    "./__snapshots__/level-report.snap",
  );
});

const context = {
  model: "测试量尺 v1",
  steps: 12,
  deep: false,
  itemId: "original",
  sha256: "a".repeat(64),
  seed: "101",
};
test("remeasure separates observed wins, incomplete diagnostics and trace data", () => {
  const { blocks } = ReportDocumentSchema.parse(
    remeasureReport({ ...context, counts: { wins: 257, games: 512 }, status: "SOLVED", missing: ["车位压力"] }),
  );
  expect(blocks).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: "METRIC", value: "50.2%" }),
      expect.objectContaining({ kind: "METRIC", value: "257 / 512" }),
      expect.objectContaining({ kind: "LIST", entries: expect.arrayContaining([expect.stringContaining("车位压力")]) }),
      expect.objectContaining({
        kind: "SECTION",
        collapsed: true,
        blocks: [
          expect.objectContaining({
            kind: "TABLE",
            rows: expect.arrayContaining([
              { label: "来源关卡", value: context.itemId },
              { label: "原件 SHA-256", value: context.sha256 },
              { label: "测量种子", value: context.seed },
            ]),
          }),
        ],
      }),
    ]),
  );
});
test("a remeasurement without a valid reading does not present a zero win rate", () => {
  const { blocks } = ReportDocumentSchema.parse(
    remeasureReport({ ...context, counts: undefined, status: "BUDGET_EXHAUSTED", missing: [] }),
  );
  expect(blocks).toContainEqual({ kind: "METRIC", label: "本次模型胜率", value: "待核实" });
  expect(blocks).toContainEqual({ kind: "METRIC", label: "胜局 / 总局", value: "—" });
  expect(JSON.stringify(blocks)).toContain("不可按难度自动入册");
});
