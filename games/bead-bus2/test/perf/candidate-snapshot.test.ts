// 确定性快照（B2-0014 §4，辅助）：同一批样本注入固定的小上限（不读默认值），把子 Job 结果里已有的确定性计数（评估次数、
// 起点数、加测次数、撤回、策略缓存 visits / misses、车位余量判定次数）、精测是否有读数（未知个数）与出关原件哈希写进
// 文件快照，严格相等；结算核心或出关链路的输出一变就在 diff 里出现，由评审看（`-u` 重录）。秒级到几十秒，放 perf 层。
import { describe, expect, test } from "vitest";
import { gateFile, runCandidate } from "./support/candidate.ts";

const SMALL = { stop: { evaluations: 8, patience: 4 }, games: { quick: 32, extra: 64 } } as const;

const pick = (from: Record<string, unknown>, keys: readonly string[]) =>
  Object.fromEntries(keys.map((k) => [k, from[k] ?? null]));

describe("candidate outputs and counters under fixed small limits", () => {
  test.each(gateFile().samples)("$artwork", async ({ artwork }) => {
    const r = await runCandidate(artwork, SMALL);
    const build = pick(r.build.result, [
      "status",
      "start",
      "starts",
      "evaluations",
      "extra_tests",
      "hard_ends",
      "reached",
      "retractions",
      "cache",
      "dock_checks",
    ]);
    const measure = r.measure === null ? null : pick(r.measure.result, ["status", "exact"]);
    const record = {
      artwork,
      config: SMALL,
      build,
      measure,
      unknown: r.measure !== null && r.measure.result.exact === true ? 0 : 1,
      content_sha256: r.content_sha256,
    };
    await expect(`${JSON.stringify(record, null, 2)}\n`).toMatchFileSnapshot(
      `__snapshots__/candidate/${artwork.replace(/\.png$/, ".json")}`,
    );
  });
});
