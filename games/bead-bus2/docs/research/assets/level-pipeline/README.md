# 出关链路重构基线

出关链路组件化重构（R47，[B2-0010](../../../adr/0010-production-orchestration.md) §2–§4）的行为对照数据。方法见 [B2-0014](../../../adr/0014-testsets-benchmark-calibration.md) §1.1「重构基线」。

## 样本

`cases.txt` 一行一例（数据集、画作、规格、种子），全部默认配置、每例 1 个候选、产出 1 关：

- RS-09 冻结样本：testset-v3 种子 2 的 12 例（四个中大尺寸 × 三档），加 17×18 三张（红苹果、蓝色马克杯、黄色雨伞，规格 `regular`，按入门覆盖生产）。
- RS-09 开发集：初筛 4 张 × 三档 × 种子 1 的 12 例，加独立复核的 4 例（种子 2）。

## 文件

| 文件 | 内容 |
| --- | --- |
| `cases.txt` | 31 例清单 |
| `run.sh` | 逐例调用 [基准脚本](../../../../test/perf/support/run-level-config.mjs)，至多 3 个进程并行，合并成 `runs.jsonl` |
| `compare.mjs` | `extract` 取每例的「必须一致」字段；`diff` 按（数据集、画作、规格、种子）逐例逐字段比对 |
| `baseline/runs.jsonl` | 重构前（main c0c3b14 的代码）的原始行：子 Job 参数与结果摘要、计时、产件属性 |
| `baseline/must-match.jsonl` | 由 `compare.mjs extract` 从上一文件取出的必须一致字段 |
| `refactored/runs.jsonl`、`refactored/must-match.jsonl` | 重构后（分支 `level-make-components`）同一清单的原始行与必须一致字段 |
| `refactored/diff.txt` | `compare.mjs diff` 的逐例结论 |

必须一致的字段：关卡 content 的 sha256、选中候选 `picked`、精测 L1 与 L2 胜局、`hit`（`spec_hit`）、快测与加测胜局、撤回计数 `retractions`、起点结束原因 `start_ends`、`dock_proof`。

## 复跑

```sh
sh games/bead-bus2/docs/research/assets/level-pipeline/run.sh <输出目录>
node games/bead-bus2/docs/research/assets/level-pipeline/compare.mjs diff \
  games/bead-bus2/docs/research/assets/level-pipeline/baseline/runs.jsonl <输出目录>/runs.jsonl
```

## 基线结果（重构前）

31 例全部成功产件；30 例命中，雪山小屋 easy 精测 L2 95.7% 偏易（与 RS-09 冻结样本默认配置一致）。31 例 CPU 合计约 555 秒（3 进程并行，墙钟 3 分 23 秒）。

## 重构后比对

31 例必须一致字段全部相同（`31 baseline cases, 31 new cases, 0 differing`）。预期会变的字段：`spec_digest` 31 例全变（改为对生效规格求摘要）；属性 `l2_win_rate`、`l2_games` 改名为 `win_rate`、`win_games`，值逐例相等；新增 `difficulty_model = l2`、`difficulty_model_version = 1`；报告结构与措辞变化。详见 [RS-10](../../RS-10-level-pipeline-refactor.md)。
