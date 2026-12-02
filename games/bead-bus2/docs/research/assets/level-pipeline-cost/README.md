# 出关耗时构成（RS-11 附件）

[RS-11](../../RS-11-level-pipeline-cost.md) 的脚本与原始数据。在仓库根目录运行（Node ≥ 26，直接跑 TS）。

| 路径 | 内容 |
| --- | --- |
| `test/perf/support/profile-candidate.ts` | 默认配置下一个候选（build + measure）的计时；配 `node --cpu-prof --cpu-prof-dir=<目录>` 得 profile。与 perf 门槛用例同一路径（`test/perf/support/candidate.ts`） |
| `test/perf/support/count-candidate.ts` | 同一路径下结算核心内部步骤的调用次数（命中、推进、重算、`opened`、`push`、`pop`） |
| `scripts/profile-summary.mjs` | profile 摘要：自身与包含时间前若干项；接受 `.cpuprofile` 或 `.cpuprofile.gz` |
| `scripts/prof.ts`、`scripts/cnt.ts` | 主 agent 调查时的原始脚本：直接调 `harden`（评估上限 40）计时 / 计数；内含主仓库绝对路径，原样保留 |
| `scripts/ab-core.mjs` | 结算核心改前 / 改后的 CPU 交替对比：两份游戏目录轮流各跑一次默认配置单候选（新进程），按画作取最小 CPU 秒（RS-11 §6） |
| `scripts/compare-runs.mjs` | 改前 / 改后同配置出关的逐例对照：按 (画作, 规格, 种子, 参数) 配对比较产件与报告哈希，不一致退出 1 |
| `scripts/jobs-summary.mjs` | 开发库 Job 统计：`node scripts/jobs-summary.mjs jobs` |
| `parent-cache/` | 父局面复制缓存原型：对 3501db6 `rules/core.ts` 的补丁与运行脚本（`EXP_MODE=copy EXP_R=<颗数>`，`SHARED_DIR` 指向打过补丁的 `src/shared` 副本） |
| `profiles/build-s30x32.*`、`build-s38x42.*` | 构造阶段 profile（`prof.ts`，评估上限 40）原件（gzip）与摘要 |
| `profiles/candidate-before.*` | 默认配置候选 profile（灯塔海岸 + 夜晚篝火，优化前） |
| `profiles/candidate-after.*` | 同一候选 profile，结算核心常数优化后 |
| `cmp/` | 改前（3501db6 冻结副本）/ 改后的 `run-level-config.mjs` 输出（gzip）、逐例对照表 `compare.md`、10 个 perf 样本的 A/B（`ab-samples.jsonl.gz`） |
| `calibration/runs-2026-12-03.jsonl` | B2-0014 §4 门槛校准的 3 轮原始数据（`test/perf/support/calibrate.ts --out`，代码 cda8f4f，空闲机器） |
| `jobs/*.json.gz` | 开发库 `erp4 job list` 导出（2026-11-30 至 12-02，`level_make` 129、`level_build` 352、`level_measure` 288） |
