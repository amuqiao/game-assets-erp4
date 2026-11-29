# B2-0006：关卡生成编排

- 状态：草稿（2026-11-30；已按对抗审查 M1、M2、M5、should-fix 2/7/8/10 修订）
- 日期：2026-11-30

## 结论

「出关」是一个 ORCHESTRATED 产件根 Job `bead_bus2.level_make`。根 Job 只做轻量、确定的判断（准入派生、挑选、落件）。CPU 重活放进两种叶子子 Job：`bead_bus2.level_search`（一组种子的定向生成）与 `bead_bus2.level_measure`（一个候选的精测）。**每个子 Job 同一时刻最多一个 `ctx.compute` 任务，并行只来自多个子 Job**，每波的子 Job 数是常量。按「波」推进：每波固定种子 → 便宜档命中的进精测 → 精测命中数够了就在波边界停。结果只由参数与种子决定，与线程数、调度、重试无关。命中不了档位不放宽区间，产出离档位最近的可解关卡，报告写明差在哪一条。

## 背景

- 用户：关卡生成用 Job 编排（多步），不是一步执行。主 agent 裁决 7：① 画作准入与派生 ② 生成候选（多种子并行，线程池跑定向局部搜索，候选内精确判可解）③ 度量（入围者全枚举 ≤ 20 万状态，否则便宜档并标明）④ 挑选（离档位区间中心最近，同分按种子序号）⑤ 落件（关卡件 + 见证 + 出关报告：差在哪一条）。
- 旧版慢在哪（`decompose/level-pipeline.md` §12）：同一问题解三遍（准入、生成、求解互不复用）、判不清的读数花满预算、贵的尺子在主路径、批同步并行被最慢者拖住、失败后无检查点。
- 求解调研（`solver/report.md`）：调低规格后精确求解 p50 0.25 ms、p99 3.9 ms；便宜档读数约 40 ms；定向局部搜索（交换两车，每步精确判可解，按便宜档朝档位爬，单种子 ≤ 300 次评估）休闲命中 19/26、挑战 13/25。调研没有用等待上限口径；对抗审查在上限口径下快速复测为休闲 6/10、挑战 8/10，命中率要实现后重测（[B2-0008](0008-metrics-and-tiers.md) §3）。
- ERP4 能力（核对 `packages/sdk/src/context.ts`、`jobs.ts`、`packages/jobs/src/application/runtime.ts` 与 [ADR-0014](../../../../docs/adr/0014-job-engine-core.md)、[ADR-0015](../../../../docs/adr/0015-job-tree-retry-cancel.md)）：编排上下文有 `step`、`submitChild(callKey, type, params, { required })`、`awaitChildren`、`compute`、`progress`、`seed`、`now`、`fail`；叶子上下文有 `compute`、`progress`。`ctx.seed()` 是 **Job id 的哈希**（`runtime.ts:289` `seedOf(jobId)`），同参数重新提交会得到不同种子。子 Job 按 `(parent, callKey)` 唯一，人工重试复用已成功的子 Job，复用前核对参数哈希。`deadline_ms`、`guard`、`recordCost` 不经 SDK 暴露给游戏，本设计不用。截止在受理时冻结，排队时间计入截止（ADR-0015 §6）。

## 决定

### 1. Job 类型

| 类型 | 形态 | 队列 | 说明 |
| --- | --- | --- | --- |
| `bead_bus2.level_make` | PRODUCTION · ORCHESTRATED，免费 | 编排队列（引擎默认） | 根；`child_types: [bead_bus2.level_search, bead_bus2.level_measure]`；产出 1–3 件关卡 |
| `bead_bus2.level_search` | PLAIN · LEAF，`INTERNAL` | `jobs.compute`（[B2-0012](0012-platform-gaps.md) G1） | 2 个种子，一个 compute 任务内按序号串行 |
| `bead_bus2.level_measure` | PLAIN · LEAF，`INTERNAL` | `jobs.compute` | 一个候选的精测，一个 compute 任务 |
| `bead_bus2.levels_make` | BATCH，`select: MATCHED` | `production.batch`（平台默认） | 每条一个 `bead_bus2.level_make`；**每批 ≤ 8 条**（§4） |

`bead_bus2.level_make` 参数：

| 参数 | 说明 |
| --- | --- |
| `artwork` | 画作件（`itemRef("artwork")`） |
| `position` | 关序 1–99，决定曲线行（档位、等待上限、量的区间，[B2-0008](0008-metrics-and-tiers.md)） |
| `seed` | 可选；不填取 `ctx.seed()`（Job id 哈希），实际用的种子写进属性 `seed` 与报告，凭它可复现 |
| `seed_budget` | 最多评估多少个种子，8–64，默认 32（8 的倍数） |
| `count` | 产出几件，1–3，默认 1 |
| `target_grade` | 平台保留键，可选；给了必须等于曲线行的档位，不等 → 步骤①失败 `BEAD_BUS2_TARGET_GRADE_MISMATCH`（游戏没有受理钩子，只能在执行第一步校验） |

`bead_bus2.levels_make` 参数：`entries: [{ artwork, position, seed? }]`（1–8 条）、`seed`（必填整数）、`seed_budget`、`count`。纯函数 `plan` 为每条写出**显式** `seed`（条目自带的优先，否则 `SplitMix64(批量 seed)` 的第 i 个输出）和 `target_grade`（由 `position` 的曲线行推出），因此 `select: MATCHED` 有冻结的目标档位，批量重新提交也得到同样的关卡。

### 2. 步骤

```text
① admit（根步骤，毫秒级）
② for wave w = 0, 1, …（每波 4 个 search 子 Job × 2 个种子 = 8 个种子）:
     submitChild("search:<b>", level_search, {...}) × 4 → awaitChildren
     本波便宜档命中者 → submitChild("measure:<i>", level_measure, {...}) → awaitChildren
     精测命中数 ≥ count，或种子用完 → 结束循环
   种子用完、精测命中仍不够 count：按便宜档距离从近到远补测未精测的可解候选，补到 count 个精测候选为止
③ pick（根步骤，纯函数）
④ 落件（根的返回值：items[] + 报告）
```

| 步 | 输入 | 输出 | 确定性 | 失败 |
| --- | --- | --- | --- | --- |
| ① 准入派生 | 画作件 PNG、`position`、`target_grade` | 网格（行字符串 + 调色板）、曲线行与档位、等待上限、列数集合、可行车数集合 `T*` 及每个 `T` 的车队 | 纯函数 | 画作对该行不合格或不可派生 → `BEAD_BUS2_ARTWORK_NOT_ADMITTED`；`target_grade` 与行不符 → `BEAD_BUS2_TARGET_GRADE_MISMATCH`（都不可重试，`detail` 逐条） |
| ② 生成（search） | 网格、行、`T*`、2 个种子及全局序号 | 每个种子一个候选：列数、车数、各列车队、三态、见证、便宜档读数（含三态）、离档位距离、评估次数、`level_seed` | 种子流 `s_i = SplitMix64(base)` 第 i 个输出；子 Job 内按序号串行 | 抛错即子 Job 失败 |
| ② 精测（measure） | 一个候选的关卡 | 全枚举读数，或便宜档读数（1 024 局，标 `exact: false`）；`minDocks`（逐 D 三态） | 纯函数；蒙特卡洛用候选种子派生的随机流 | 同上 |
| ③ 挑选 | 全部候选与精测读数 | 前 `count` 名 | 排序键 (命中, 离区间中心的归一距离, 种子序号)；**只有精测候选能命中**，未精测的一律记未命中、按便宜档距离排 | — |
| ④ 落件 | 选中的候选 | 关卡件（原件 + 属性 + 报告） | 原件字节由内容决定 | 落件前用读取器自检，不过 → 平台 `PRODUCTION_OUTPUT_INVALID` |

步骤①的派生（替代旧版「每个车数各搜一次获胜顺序」的准入）：

1. 每色珠子数 `b(c)`；曲线行的座位硬区间 `[lo, hi]`（`hi ≤ 12`）、车数区间 `[Tmin, Tmax]`。
2. 可行车数 `T*` = `[max(Tmin, Σ⌈b/hi⌉), min(Tmax, Σ⌊b/lo⌋)]`，且每色 `⌈b/hi⌉ ≤ ⌊b/lo⌋`（一色本身要拆得开，如 8–12 座时 13 颗拆不开）；为空即不可派生。实现为 `feasibleCars`（`src/shared/derive.ts`，与画作准入共用；实现修订，2B）。
3. 给定 `T`：先给每色 `⌈b/hi⌉` 辆，余下的车按理想份额 `b·T/B` 的最大余数分配，且不超过 `⌊b/lo⌋`；每色座位均分、相差 ≤ 1。
4. 只做组合计算，不搜索：可解性在每个候选里精确判定。

步骤②每个种子做的事（`src/server/search/climb.ts`）：

1. 由种子在行的列数区间里取列数（挑战档 3 或 4，**4 列仅当所取车数 ≤ 30**），在 `T*` 里取车数；按派生出车队，洗牌后轮流发进各列（列长相差 ≤ 1）。`level_seed` = 同一种子流的下一个 64 位输出（十进制字符串）。
2. 定向局部搜索：随机交换两辆车 → 在等待上限下精确求解（[B2-0007](0007-solver.md)）→ 可解的算便宜档读数 → 离档位距离不增即接受；距离为 0（便宜档命中）或评估满 300 次即停。
3. 精确求解或便宜档任一返回 `BUDGET_EXHAUSTED`（M5）：这次交换不接受，计入候选的「预算用完」次数，进报告；该候选不进入入围。
4. 交换只换位置、不改车队，守恒式自动成立。

命中判定（should-fix 7）：入围候选必须精测。全枚举可行时用精确读数；不可行时用便宜档 1 024 局复核，复核后才算命中。精测里任何读数为预算用完的，不算命中。

### 3. 重试、取消与失败语义

| 情形 | 结局 | 恢复 |
| --- | --- | --- |
| 画作对该行不合格、不可派生，或 `target_grade` 与行不符 | 根失败，不可重试（见步骤①） | 换画作、关序或目标档位 |
| 种子用完、没有任何可解候选 | 根失败，`BEAD_BUS2_NO_SOLVABLE_LEVEL`，不可重试；`detail` 写评估数与三态计数 | 换种子或画作 |
| 种子用完、有可解候选但都不命中 | **根成功**，产出离档位最近的候选，报告写明差在哪条；`tier_hit = false`；给了 `target_grade` 时平台判 `matched = false`，批量 `select: MATCHED` 不选它 | — |
| 子 Job 抛错或超时 | 必需子失败 → 根失败 `JOB_CHILD_FAILED`，`detail` 为失败子的 callKey（should-fix 8） | 人工重试根：已成功的子 Job 复用，失败的子开新尝试；结果与一次跑完相同 |
| 根自身截止 | 根失败 `JOB_TIMEOUT`（可人工重试，已成功的子 Job 复用，续跑而不是重算） | 人工重试 |
| 取消 | 只能取消根，递归到子树；线程池任务经取消信号中止 | — |
| 改了游戏代码 | 在途 Job `JOB_BASIS_CHANGED`，不可人工重试 | 以原参数重新生产 |

- 超时只让 Job 失败，不改变结果：计算确定，人工重试从已成功的子 Job 续跑。
- 不声明自动重试：CPU 计算确定，失败要么是缺陷要么是超时。
- 子 Job 参数带齐所需数据（网格约 1–2 KB），不读来源件；参数哈希稳定，复用核对（ADR-0015 §4 `JOB_CHILD_MISMATCH`）保护确定性。

### 4. 预算、上限与超时

| 项 | 值 | 说明 |
| --- | --- | --- |
| 每关种子数 | 默认 32，上限 64 | 参数 `seed_budget` |
| 每波 | 4 个 search 子 Job × 2 个种子 | 常量；最多 4 路并行，与线程数无关地在波边界判停 |
| 每种子评估次数 | ≤ 300 | 调研命中关 p50 8–13 次 |
| 求解与便宜档的节点预算 | 每次 20 万节点，胜负判定与 `pGreedy` 共用（M5） | 调研精确求解最多 3 416 节点；用尽记 `BUDGET_EXHAUSTED` |
| 蒙特卡洛局数 | 爬山 64；入围复核与终读数 1 024 | 实现以实测为准 |
| 全枚举状态上限 | 20 万 | 超过即用便宜档，属性标 `readings_exact = false` |
| 批量条数 | 每批 ≤ 8 | 首版靠条数控制总负载（编排根并发不受限，[B2-0012](0012-platform-gaps.md) G9） |
| 超时 | 根 60 分钟；search、measure 子 Job 各 30 分钟 | 见下 |

超时按批量吞吐定（M2）：排队时间计入截止，所以

- 子 Job 超时 ≥ 批量条数 × 每波最坏 CPU ÷ 线程数：每种子最坏约 300 × 40 ms = 12 s，每波 8 个种子约 96 s；8 条 × 96 s ÷ 4 线程 ≈ 3.2 分钟，取 30 分钟留出线程少、机器忙的余量。
- 根超时 ≥ 批量条数 × 单关最坏 CPU ÷ 线程数：单关最坏 64 个种子约 13 分钟 CPU（含精测）；8 条 ÷ 4 线程 ≈ 26 分钟，取 60 分钟。
- 线程数默认 2（`ERP4_JOBS_COMPUTE_THREADS`）时上面的估计翻倍，仍在超时内；超时只失败、可续跑。

### 5. 报告（`ReportDocument`）

| 块 | 内容 |
| --- | --- |
| 目标 | 曲线行、档位、等待上限、量的区间、三个判档指标的区间（[B2-0008](0008-metrics-and-tiers.md)） |
| 结论 | 命中 / 未命中；未命中时逐条列出「指标 = 值，区间 = […]，偏易 / 偏难」，只列不满足的 |
| 选中候选 | 列数、车数、颜色数、座位最大值与均值、指标、读数是否精确、状态数、种子 |
| 候选表 | 每个种子一行：序号、列数、车数、三态、评估次数、预算用完次数、便宜档读数、是否精测、精测读数、距离 |
| 停止原因 | 「精测命中 N 个，达到产出数」或「种子用完（评估 K 个），补测 M 个」 |

### 6. 队列与线程池

- search、measure 声明 `queue: "jobs.compute"`（`workerConcurrency` = 线程数，平台本阶段补，G1）。G1 落地前暂用引擎默认队列。
- **每个子 Job 同一时刻最多一个 `ctx.compute` 任务**（M1）：search 的 2 个种子在同一个任务里按序号串行，不在子 Job 内 `Promise.all` 多个任务；否则一个队列名额占多个线程，`workerConcurrency ≤ 线程数` 的保证失效。
- 并行只来自同一波的多个子 Job；线程数从 1 调到 8 只改变快慢。

### 7. 实现要点

- 同一画作出多关时（不同 `position` 或种子），曲线分配可能把同一画作的几关排得很近；首版不在出关侧处理，分配后人工留意，需要时在分配算子里加「同来源画作间隔」（登记 roadmap 待议）。
- 子 Job 结果只放候选摘要与关卡数据（每候选约 1–2 KB），检查点与 `jobs.result` 各存一份，可以接受。
- 根步骤只用固定键 `admit`、`pick` 并在 `steps` 里声明中文标题；子 Job 键 `search:<b>`、`measure:<i>` 由工作台的 callKey 规则显示。

## 理由

- **子 Job 而不是根里的 `compute`**：子 Job 在 Job 树里有自己的参数、结果、耗时与失败原因，能单独重试与复用；根在编排队列上，CPU 计算会绕开「CPU 队列不超过线程数」的约束。代价是每关多十几行 Job 记录。
- **一个子 Job 一个任务**：队列并发与线程数对齐的前提；波大小固定满足 ADR-0028 §2「按固定批次边界判停」。
- **度量与生成分开**：全枚举只给入围者做，生成只用便宜档；旧版「每个候选都跑贵尺子」是 47 分钟的主因之一。
- **不命中照样产出**：用户在旧版裁定「规格是否必须满足……应该作为配置项……现在区间算暂定」（`log.md` 11-08）；未命中关卡正是校准样本，`target_grade` + `matched` 与 `select: MATCHED` 能把它们分开。主 agent 已采纳。
- **批量 plan 写显式种子**：`ctx.seed()` 是 Job id 哈希，不写显式种子则批量重新提交结果不同。

## 备选方案与放弃理由

| 方案 | 放弃理由 |
| --- | --- |
| 一个叶子 Job 跑完（测试版 `level.make`） | 用户要求多步编排；失败后从头重算，过程不可见 |
| 根 Job 里用 `ctx.step` + `ctx.compute` 完成全部计算 | 不能单独重试与复用，CPU 计算占编排队列名额 |
| 子 Job 内并发多个 compute 任务 | 一个队列名额占多个线程，破坏 `workerConcurrency ≤ 线程数`（M1） |
| 每个种子一个子 Job | 受理与等待开销大于计算本身（命中种子 p50 0.14–0.47 s） |
| 便宜档命中即当命中 | 64 局蒙特卡洛只够指方向；未精测的读数不可信（should-fix 7） |
| 达标率不够时自动放宽区间 | 主 agent 裁决：不放宽区间 |
| 沿用旧版「强度」旋钮 | 只能挪动难度分布中心，挑战档达标率封顶 10–15%（`decompose/params-metrics.md` §6 #9） |

## 后果与风险

- 命中率未在等待上限口径下系统测过；不命中时报告会写明，按需加大 `seed_budget` 或调整档位草案。
- 编排根并发不受限（G9）：同时提交多个批量会让很多根同时等 `jobs.compute`，靠每批 ≤ 8 条与 60/30 分钟超时兜住。
- 子 Job 参数带网格，Job 详情的参数区会显示一段行字符串。

## 与平台 ADR 的关系

- 编排、子 Job、复用、取消、超时按 [ADR-0014](../../../../docs/adr/0014-job-engine-core.md)、[ADR-0015](../../../../docs/adr/0015-job-tree-retry-cancel.md)；确定性按 [ADR-0028](../../../../docs/adr/0028-shared-rules-determinism.md) §2。
- 产件、保留参数键、批量选交按 [ADR-0025](../../../../docs/adr/0025-production-batch-preference.md)；批量三层树与 example `arts.draw` 同构，放 `production.batch`。
- 需要平台补的：`jobs.compute`（G1，本阶段补）；编排根并发限制（G9，首版不补）。
