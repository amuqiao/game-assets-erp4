# 出关耗时构成（RS-11 附件）

[RS-11](../../RS-11-level-pipeline-cost.md) 的脚本与原始数据。在仓库根目录运行（Node ≥ 26，直接跑 TS）。

| 路径 | 内容 |
| --- | --- |
| `scripts/profile-candidate.ts` | 默认配置下一个候选（build + measure）的计时；配 `node --cpu-prof --cpu-prof-dir=<目录>` 得 profile。与 perf 门槛用例同一路径（`test/perf/support/candidate.ts`） |
| `scripts/count-candidate.ts` | 同一路径下结算核心内部步骤的调用次数（命中、推进、重算、`opened`、`push`、`pop`） |
| `scripts/profile-summary.mjs` | profile 摘要：自身与包含时间前若干项；接受 `.cpuprofile` 或 `.cpuprofile.gz` |
| `scripts/prof.ts`、`scripts/cnt.ts` | 主 agent 调查时的原始脚本：直接调 `harden`（评估上限 40）计时 / 计数；内含主仓库绝对路径，原样保留 |
| `scripts/jobs-summary.mjs` | 开发库 Job 统计：`node scripts/jobs-summary.mjs jobs` |
| `parent-cache/` | 父局面复制缓存原型：对 3501db6 `rules/core.ts` 的补丁与运行脚本（`EXP_MODE=copy EXP_R=<颗数>`，`SHARED_DIR` 指向打过补丁的 `src/shared` 副本） |
| `profiles/build-s30x32.*`、`build-s38x42.*` | 构造阶段 profile（`prof.ts`，评估上限 40）原件（gzip）与摘要 |
| `profiles/candidate-before.*` | 默认配置候选 profile（灯塔海岸 + 夜晚篝火，优化前） |
| `jobs/*.json.gz` | 开发库 `erp4 job list` 导出（2026-11-30 至 12-02，`level_make` 129、`level_build` 352、`level_measure` 288） |
