# RS-10：出关链路组件化重构的行为对照

2026-12-02。出关链路组件化重构（R47，[B2-0010](../adr/0010-production-orchestration.md) §2–§4、[B2-0008](../adr/0008-metrics-and-specs.md) §7）要求默认行为不变。本篇记录重构前后的逐例比对。方法与字段见 [B2-0014](../adr/0014-testsets-benchmark-calibration.md) §1.1「重构基线」。

## 结论

默认配置下 31 例的「必须一致」字段全部相同，重构没有改变出关行为。变化只出现在预期会变的地方：规格摘要、难度属性名、新增的难度模型属性与报告。

## 方法

- 样本：RS-09 冻结样本 15 例（testset-v3 种子 2 的 12 例与 17×18 三例）、RS-09 开发集 16 例，清单见 [cases.txt](assets/level-pipeline/cases.txt)。每例 1 个候选、产出 1 关、默认配置。
- 基线：动代码前在 main c0c3b14 的代码上运行，原始行在 [baseline/runs.jsonl](assets/level-pipeline/baseline/runs.jsonl)。
- 重构后：分支 `level-make-components` 完成第 2–8 步后用同一清单与同一脚本运行，原始行在 [refactored/runs.jsonl](assets/level-pipeline/refactored/runs.jsonl)。
- 比对：[compare.mjs](assets/level-pipeline/compare.mjs) `diff`，按（数据集、画作、规格、种子）对齐，逐字段比较。逐例结果在 [refactored/diff.txt](assets/level-pipeline/refactored/diff.txt)。
- 单元层另有黄金输出测试（`test/unit/pipeline-golden.test.ts`）：`harden()` 84 格分支矩阵、`preciseReadings` 6 例、`admitLevel` 48 例、离线 `level_make`（9 候选跨两波、产出 2 件），期望录自重构前的代码，重构每一步都不变。

## 比对结果

| 类别 | 字段 | 结果 |
| --- | --- | --- |
| 必须一致 | 关卡 content sha256、选中候选、精测 L1 与 L2 胜局、`spec_hit`、快测与加测胜局、撤回计数、`start_ends`、`dock_proof`，以及根状态与失败码 | 31 / 31 例相同 |
| 预期会变 | `spec_digest` | 31 / 31 例改变：改为对生效规格（按尺寸解析，含难度模型名、版本、档位区间与 ε）求摘要 |
| 预期会变 | 属性名 | `l2_win_rate` → `win_rate`、`l2_games` → `win_games`，31 例的值与重构前逐例相等；新增 `difficulty_model = l2`、`difficulty_model_version = 1` |
| 预期会变 | 报告 | 31 例报告字节都变：「生成方式」改列生效配置，验收行写明难度模型、版本与档位，新增兜底步说明文案用模型中文名 |

其余属性的值逐例相同。命中情况与基线一致：30 例命中，雪山小屋 easy 精测 95.7% 偏易。

CPU 合计重构前约 550 秒、重构后约 633 秒。后一次运行时同机还在跑单元测试，计时不可比，也不属于比对字段。

## 局限

- 只比对默认配置。非默认组件（`peel_cluster`、`peel_seeded`、`weighted`）与快测局数覆盖由单元层黄金输出覆盖，没有在真实画作上逐例复跑。
- 31 例都只有 1 个候选，多候选的波次与补测由离线 `level_make` 黄金输出覆盖。
