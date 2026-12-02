// 默认配置下一个候选（build + measure）的 CPU profile 与计时（RS-11 §3）：与 perf 门槛用例同一路径
// （test/perf/support/candidate.ts）。在仓库根运行：
//   node --cpu-prof --cpu-prof-dir=<目录> games/bead-bus2/docs/research/assets/level-pipeline-cost/scripts/profile-candidate.ts s38x52_灯塔海岸.png
// 再用 profile-summary.mjs 看自身 / 包含时间（buildCandidate、measureCandidate 的包含时间即两段的占比）。
import { runCandidate } from "../../../../../test/perf/support/candidate.ts";

for (const artwork of process.argv.slice(2)) {
  const r = await runCandidate(artwork);
  console.log(
    JSON.stringify({
      artwork,
      ...r.usage,
      build_cpu_s: r.build.cpu_s,
      measure_cpu_s: r.measure?.cpu_s ?? null,
      evaluations: r.build.result.evaluations,
      content_sha256: r.content_sha256,
    }),
  );
}
