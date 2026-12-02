// 默认配置下一个候选里结算核心各内部步骤的调用次数（RS-11 §3）：缓存命中（同占用直接恢复）、推进（占用是缓存的子集）、
// 重算（全图 BFS），以及 opened / push 的次数。在仓库根运行：
//   node games/bead-bus2/docs/research/assets/level-pipeline-cost/scripts/count-candidate.ts s30x32_夜晚篝火.png
import { RuleCore } from "../../../../../src/shared/rules/core.ts";
import { runCandidate } from "../../../../../test/perf/support/candidate.ts";

// biome-ignore lint/suspicious/noExplicitAny: 计数探针改写原型上的私有方法。
const proto = RuleCore.prototype as any;
const counts: Record<string, number> = {};
for (const name of ["dispatchInto", "prepare", "restore", "advanceCache", "spreadFrontier", "opened", "push", "pop"]) {
  const original = proto[name];
  counts[name] = 0;
  proto[name] = function (this: unknown, ...args: unknown[]) {
    counts[name] = (counts[name] as number) + 1;
    return original.apply(this, args);
  };
}
for (const artwork of process.argv.slice(2)) {
  for (const k of Object.keys(counts)) counts[k] = 0;
  const r = await runCandidate(artwork);
  console.log(JSON.stringify({ artwork, cpu_s: r.usage.cpu_s, ...counts }));
}
