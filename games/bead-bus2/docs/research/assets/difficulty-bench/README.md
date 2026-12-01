# 难度模型基准脚本

`bench.ts` 直接调共享核心（加难、模拟玩家、精测）与服务端准入（取 N、合并、抽目标点），不经 Job 与数据库，供 [B2-0014](../../../adr/0014-testsets-benchmark-calibration.md) §3 的基准报告与 §5 第 ①–⑤ 步的校准用。单线程、确定：同参数同输出。

## 运行

在仓库根目录（Node ≥ 26，直接跑 TS）：

```sh
B=games/bead-bus2/docs/research/assets/difficulty-bench/bench.ts
T=games/bead-bus2/docs/research/assets/prompt-tuning/testset-v3

# 按目标出关（第 ⑥ 步，§3 报告）：每张画 × 每个种子一个候选，规格 regular
node $B --spec regular --seeds 1,2,3,4 --out regular.jsonl $T/*.png

# 自然分布（第 ①–② 步）：只做基础关 + 目标点 0 跑满评估上限，取轨迹终点与至多 4 个等距状态精测；--grid 加第 ③ 步的六组模型
node $B --mode natural --seeds 1,2,3,4 --grid --out natural.jsonl <开发集 PNG…>
```

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `--mode target\|natural` | `target` | 见下 |
| `--spec <预设名\|文件.json>` | `regular` | 规格预设名或内联规格 JSON 文件 |
| `--seeds 1,2,…` | `1,2,3,4` | 根种子（`level_make` 的 `seed`） |
| `--candidates N` | 1 | target 模式每个种子跑几个候选（候选 i 用子流 `cand:<i>`） |
| `--evaluations N` | 按尺寸默认 | 覆盖评估上限（其他加难超参数用代码默认，38×52 序贯 32 / 64 局） |
| `--grid` | 关 | 在精测的状态上另算 k ∈ {1, 2} × τ ∈ {0.5, 1, 2} 的 L2（512 局，精测子流） |
| `--deep` | 关 | 精测另跑深测：L3、信息代价（L3、L3ᶠ 各 32 局；38×52 每关分钟级） |
| `--out 文件` | 标准输出 | JSON 行；最后一行是汇总 |

## 输出

**target 模式**，每个候选一行：

| 字段 | 含义 |
| --- | --- |
| `target` | 由种子抽到的 L2 胜率目标点 |
| `quick`、`extra`、`reached` | 交出的关的快档 L2（g = 0..63，公共随机数）、加测 L2（g = 64..255）、加测确认到达 |
| `l2`、`l1`、`hit` | 精测 512 局（独立子流 `measure:<g>`）的 L2、L1；`hit` = 精测损失 0 |
| `harden_ms`、`ms_per_evaluation`、`measure_ms` | 加难总耗时、每次评估耗时（含 L2 与加测）、精测耗时 |
| `cache_new_share` | 策略缓存的新局面占访问比例（= 1 − 命中率，跨评估、跨起点累计） |
| `dock_replay_pass`、`dock_budget_retracts` | 车位余量单点判定里 D* 下见证重放即赢的比例、D* 求解预算用完的次数 |
| `retractions` | 撤回原因计数：无解、预算用完、约束、变差、越过目标 |
| `start_ends`、`extra_tests` | 每个起点的结束原因（到达 / 偏难 / 耐心 / 评估上限…）、加测次数 |
| 其余 | 精测的错误成本、结构读数与诊断（`fatal_share`、`trap_depth`、`dock_pressure`、`critical`、`p_greedy`…） |

汇总行：命中率、快档到达数、「快档到达但精测未命中」比例（第 1 轮显式指标，Q7-6 的门槛 30%）。

**natural 模式**，每个状态一行：`strength` 为 `base`（基础关）或 `full`（目标点 0 加难），`state` 为 `end`（轨迹最后一个被接受的状态，带整条轨迹的 `trajectory` 统计）或 `sample1..4`（按快档 p̂ 等距取的被接受状态），读数同上，`--grid` 时带 `grid`。汇总行：各尺寸 L2 的最小 / 中位 / 最大，按尺寸等权的加权分位数（17×18 不参与），以及按 §5 第 ⑤ 步切出的建议区间（`hard` = [q10, q35]、`regular` = [q45, q75]、`easy` = [q85, min(0.95, q95)]，不足 0.1 宽的向外扩到 0.1）。建议区间只是计算结果，写回预设前要按 §5 第 ④ 步做 6 关排除式检查。

## 注意

- 全量（testset-v3 13 张 × 3 规格 × 4 种子，含 38×52）是小时级，开发中只跑受影响的尺寸。
- `--deep` 在 38×52 上每关分钟级，只在每个尺寸抽 2 关上跑（A5）。
- 精测耗时含 L1、L2 各 512 局与随机胜率的全枚举（≤ 20 万状态），易关的全枚举更贵。
