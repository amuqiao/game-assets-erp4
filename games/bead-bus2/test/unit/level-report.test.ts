// 出关报告快照（B2-0014 §1.1）：报告与黄金输出分开，报告措辞与结构的改动只在这里体现，不触发组件版本规则。改了报告
// 先看快照差异是否符合 B2-0010 §5，再用 `vitest -u` 更新快照文件。
import { expect, test } from "vitest";
import { artworkInput, childPlayer, reportOf, runMake } from "./support/make.ts";

test("the level report of a fixed run: acceptance, effective config, other readings and diagnostics", async () => {
  const run = await runMake(
    {
      spec: "easy",
      seed: 7,
      candidates: 2,
      config: { search: { name: "weighted" }, stop: { evaluations: 20, patience: 5 } },
    },
    artworkInput("s17x18", "猫"),
    // The children run with the frozen config as submitted (no test override of the stop rule).
    { children: childPlayer({}) },
  );
  await expect(`${JSON.stringify(reportOf(run.output), null, 2)}\n`).toMatchFileSnapshot(
    "./__snapshots__/level-report.snap",
  );
});
