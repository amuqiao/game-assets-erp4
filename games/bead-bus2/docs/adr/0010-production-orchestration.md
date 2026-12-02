# B2-0010：生产编排

- 状态：草稿 v2（P1 已实现 Job 树、波、精测、挑选与报告；出关链路组件化（§2–§4，R47）待实现，见文档首页「实现计划」）
- 日期：2026-12-02

## 结论

出关 = ORCHESTRATED 产件根 Job `bead_bus2.level_make(artwork, spec, seed?, candidates, count, config?)`：**按规格 + 种子生产**，参数里没有关序、曲线行或目标档位。出关借鉴深度学习训练的组织方式：**流程骨架固定**（准入 → 按波构造 → 精测 → 挑选 → 兜底 → 落件），**各节点是按名登记的可替换组件**（接口 + 工厂函数或不可变对象 + 登记表，不用类继承），**准入时冻结完整的生效配置与各组件版本**，子 Job 与报告只用这份冻结值。参数分两份：**规格**写「要什么关」（难度模型 + 档位 + 约束，[B2-0008](0008-metrics-and-specs.md) §3），**配置**写「怎么做」（各组件名与参数，§4，可省略，省略即默认）。CPU 重活放在两种叶子子 Job：`bead_bus2.level_build`（一个候选的构造 + 受控加难 + 快测）与 `bead_bus2.level_measure`（一个候选的精测），都在 `jobs.compute` 队列。**一候选一子 Job**（R35），重跑粒度即候选。按波推进、波边界判停；结果只由参数、种子与代码决定。命中不了规格时按不可达策略处理，首版 `nearest` 照样产出最近的可解关，`spec_hit = false`。档位不在这里出现。

## 背景

- 用户：生产与分配解耦；按规格（指标）+ 种子生产；曲线只存在于分配，不进生产。
- v1 编排（`src/server/make/`、`src/server/search/`）的骨架已验证：波、子 Job、精测、挑选、报告、批量显式种子、`jobs.compute`；重试复用已成功子 Job、确定性与线程数无关。v2 保留骨架，换掉「关序 → 曲线行 → 档位」与生成算法。
- 平台：`target_grade` 是平台保留键，批量 `select: MATCHED` 以它为准（[ADR-0025](../../../../docs/adr/0025-production-batch-preference.md)）；`ctx.seed()` 是 Job id 哈希；子 Job 按 `(parent, callKey)` 唯一、复用前核对参数哈希（[ADR-0015](../../../../docs/adr/0015-job-tree-retry-cancel.md)）；换代码后恢复 Job 报 `JOB_BASIS_CHANGED`（[ADR-0014](../../../../docs/adr/0014-job-engine-core.md)）。
- 出关需要反复对比排布、加难选择、预算与难度尺子（[RS-09](../research/RS-09-level-pipeline-tuning.md)）。训练框架的成熟做法是训练循环固定、模型与优化器等按名登记、配置开训前冻结并随实验记录；平台也要求「一切经注册」。

## 决定

### 1. Job 类型与执行形态（R35）

形态依据平台 ADR-0014，用语统一为四个词：**exec**（LEAF，`execute`，整段一步、可安全重跑，不能派子 Job）；**run**（ORCHESTRATED，`run`，DBOS workflow）；**step**（run 内部的检查点 `ctx.step`，不是 Job，不能单独重试）；**子 Job**（run 用 `ctx.submitChild` 提交的 exec 或 run，有自己的状态、可单独重试、在 Job 树可见，run 子 Job 可继续嵌套）。划分原则：需要单独重跑、单独看进度或要并行的环节，拆成子 Job 由 `run` 编排；纯计算、无副作用、整段重跑代价可接受的放在 LEAF。

| 类型 | 形态 | 队列 | 说明 |
| --- | --- | --- | --- |
| `bead_bus2.theme_record` | PRODUCTION · LEAF，免费 | 默认 | 一次写入（[B2-0005](0005-artwork-data.md) §1） |
| `bead_bus2.art_generate` | PRODUCTION · ORCHESTRATED，`paid` | 编排 | 参数 `theme`、`size`、`candidates`（生图张数 1–4，默认 1（R46），R36）；子 Job：每张一个可选的 `images.generate`（付费，台账只买一次）；步骤：规整、挑选、落件；`candidates = 1` 时不挑、准入不过即失败；画作只存原件（R28） |
| `bead_bus2.art_select` | PRODUCTION · LEAF，免费 | 默认 | 凭证据重选，不新增生图 |
| `bead_bus2.art_import`（P3 新增） | PRODUCTION · LEAF，免费 | 默认 | 原图 → 同一管线 → 画作件（[B2-0005](0005-artwork-data.md) §3） |
| `bead_bus2.level_make` | PRODUCTION · ORCHESTRATED，免费 | 编排 | 根；流程骨架见 §2；产出 1–3 件关卡 |
| `bead_bus2.level_build` | PLAIN · LEAF，`INTERNAL` | `jobs.compute` | 一个候选：排布 → 加难 → 快测；纯计算，崩溃整段重跑结果一致 |
| `bead_bus2.level_measure` | PLAIN · LEAF，`INTERNAL` | `jobs.compute` | 一个候选的精测 |
| `bead_bus2.levels_make` | PRODUCTION · ORCHESTRATED（BATCH），`select: ALL` | `production.batch` | 每条一个 `level_make` 子 Job；每批 ≤ 8 条；有条目失败则批量失败，重试时已成功条目不重跑 |

- `level_make` 的单个候选失败或超时，只重跑那一个子 Job（§6）；Job 树里每个候选可见。
- `art_generate` 的生图子 Job 失败时，只重跑失败的那张，已买的不重买。

`level_make` 参数：

| 参数 | 说明 |
| --- | --- |
| `artwork` | 画作件 |
| `spec` | 规格（[B2-0008](0008-metrics-and-specs.md) §3）：预设名或内联对象，zod 严格校验；游戏用预设（[ADR-0025](../../../../docs/adr/0025-production-batch-preference.md) §4）提供标准规格，表单里选预设即填好 |
| `seed` | 可选；不填取 `ctx.seed()`；实际种子写进属性与报告 |
| `candidates` | 候选上限，1–64，默认 1（R46）。每个候选一个 `level_build` 子 Job，共用目标点和生效配置，各用自己的种子 |
| `count` | 目标产出数与波末早停的命中数门槛，1–3，默认 1，且 ≤ `candidates`。合格候选不足时可少产 |
| `config` | 可选。出关配置（§4）：各组件名与参数，省略的槽位取默认 |

`levels_make` 参数：`entries: [{ artwork, spec, seed? }]`（1–8 条）、`seed`（必填）、`candidates`、`count`；每条用默认配置。`plan` 为每条写显式种子（条目自带优先，否则批量种子流第 i 个输出），重新提交得到同样关卡。一批可以混合不同画作与规格。

### 2. 流程骨架

骨架只有一种，固定不变；节点的做法由组件决定（§3）。骨架本身的替换属于第 ③ 级切换（§3.3），首版不登记第二种。

```text
levels_make（可选）→ 每条画作与规格一个 level_make
level_make（run，骨架固定）
├─ step admit【冻结点】
│  ├─ 解析规格：难度模型名 + 档位 + 约束，按尺寸套 by_size（B2-0008 §3）
│  ├─ 解析配置：各槽位补成完整的组件名 + 参数（§4）
│  ├─ 从登记表取出各组件，记下版本，冻结成「生效配置」
│  ├─ 数据预处理（规则固定）：取 N、合并到 N（B2-0005 §4.1）、特征、车队（B2-0007 §1）
│  └─ 抽目标点：在难度模型给该档位的区间里按根种子抽（B2-0008 §5）
├─ 按波推进，每波至多 8 个候选
│  ├─ 子 Job build:<i>（level_build，exec，可并行）
│  │  ├─ 初始化   【LayoutStrategy】          构造最易基础关与获胜见证
│  │  └─ 加难循环（固定）
│  │     ├─ 选操作 【SearchStrategy】
│  │     ├─ 操作集 【OperatorSet】
│  │     ├─ 约束   【Constraint × n】        快测判定，参数来自规格
│  │     ├─ 评估   【DifficultyModel.快测】  快测局数 + 到达时加测
│  │     └─ 停止   【StopRule】
│  ├─ 【Selector】选出本波送精测的候选
│  ├─ 子 Job measure:<i>（level_measure，exec，可并行）
│  │  └─ 【DifficultyModel.精测】 + 结构读数 + 【Constraint × n】精测复核
│  └─ 【Selector】波末判停：命中数 ≥ count 即停
├─ 候选用完仍不够 count：【Selector】按快测损失补测
├─ step pick     【Selector】          命中优先 → 有精测读数 → 损失 → 序号
├─ step fallback 【UnreachablePolicy】 全部未命中时才调用；首版只有 nearest
└─ step emit     落件：原件 + 属性（含 win_rate、difficulty_model）+ 报告（生效配置、各组件版本、读数）
```

| 步 | 输入 → 输出 | 失败 |
| --- | --- | --- |
| ① 准入（admit） | 画作 PNG + 规格 + 配置 → 生效规格、生效配置、N 与合并明细（R28–R30、R44）、网格、尺寸、特征（[B2-0006](0006-artwork-features.md)）、车队、目标点 | 规格不合法 → `BEAD_BUS2_SPEC_INVALID`；尺寸或颜色不符准入要求 → `BEAD_BUS2_ARTWORK_NOT_ADMITTED`，详情给出具体限制。配置的形状与取值在受理时由 Job 合同拒绝（`VALIDATION_FAILED`） |
| ② 构造与加难（build） | 网格 + 车队 + 生效规格 + 生效配置 + 目标点 + 候选子流（[B2-0007](0007-generation.md) §7 `cand:<i>`）→ 一个候选：关卡、见证、快测与加测胜率、可靠损失、约束结果与诊断 | 构造失败记 `BASE_UNBUILDABLE`，基础关的车位余量判定未知记 `READINGS_UNKNOWN`，两者均为候选级结果；组件版本与冻结值不一致或其他抛错即子 Job 失败 |
| ② 精测（measure） | 一个候选 + 生效配置 → 难度模型精测胜率与结构读数 | 见证重放不赢、组件版本不一致即抛错（上游缺陷） |
| ③ 挑选（pick） | 剔除违反硬约束或无法确认约束满足的候选（[B2-0008](0008-metrics-and-specs.md) §3.1），再由 Selector 取前 `count` 名。不合格的精测不计入补测数量 | 没有通过硬约束的候选时报 `BEAD_BUS2_CONSTRAINT_UNMET`，`detail` 写明原因 |
| ④ 兜底（fallback） | 全部候选都没命中 → UnreachablePolicy 决定落件或失败（§3.2） | 由策略给出 |
| ⑤ 落件（emit） | 选中候选 → 关卡件（原件 + 属性 + 报告） | 读回自检不过 → `PRODUCTION_OUTPUT_INVALID` |

- **冻结点只有 admit 一处**：admit 的检查点保存生效规格与生效配置（组件名、版本、全部参数，含按尺寸取的默认值与内部超参数）。之后的子 Job 参数带完整值，不带「默认」二字；挑选、兜底与报告只读这份值。
- **同一把尺子**：build 的快测、加测与 measure 的精测拿到的是同一个冻结的难度模型（同名、同版本、同玩家参数），只差局数与子流（[B2-0008](0008-metrics-and-specs.md) §7）。不存在第二把尺子，也不另跑补救精测。
- 所有候选都构造失败 → 根失败 `BEAD_BUS2_BASE_UNBUILDABLE`（不可重试）；所有候选的基础关约束判定都说不清 → `BEAD_BUS2_READINGS_UNKNOWN`（不可重试）；全部候选都违反硬约束 → 根失败 `BEAD_BUS2_CONSTRAINT_UNMET`（不可重试）；有可解且合格的候选但都不命中 → 按不可达策略，`nearest` 下根成功、`spec_hit = false`。
- 错误码：本篇新增 `BEAD_BUS2_CONSTRAINT_UNMET`（根失败，不可重试），与其他出关错误码一并在 [B2-0007](0007-generation.md) §2、§6 与 [B2-0008](0008-metrics-and-specs.md) §3 所列处登记。

#### 2.1 与深度学习训练的对照

| 深度学习训练 | 出关（`level_make`） | 本链路的节点 |
| --- | --- | --- |
| 数据集 | 画作原件 | `artwork` |
| 数据预处理 | 合并到 N 色、拆车队（规则固定） | admit |
| 模型初始化 | 构造最易基础关 + 获胜见证 | LayoutStrategy |
| 优化器 | 选哪个加难操作、改多大步 | SearchStrategy + OperatorSet |
| 损失函数 / 训练指标 | 模拟玩家胜率离目标点多远（快测） | DifficultyModel（指南针） |
| 约束、正则 | 车位余量、盲发上限、机制合法 | Constraint |
| 验证集评估（独立数据） | 换一批子流精测 | DifficultyModel（裁判） |
| 早停 / 耐心 | 到达即停、耐心用完换起点、评估上限 | StopRule |
| 多次随机初始化 | 多个候选（不同子流） | `candidates` |
| 选最好的检查点 | 在候选里挑最好的一关 | Selector |
| 训练失败的兜底 | 全部未命中时的处理 | UnreachablePolicy |
| 训练配置文件 | 冻结的生效配置 | admit 检查点 |
| 实验追踪 | 报告记全部配置、版本、读数 | 报告（§5） |

训练循环固定、组件按名登记由配置选用、配置开训前冻结并记录，所以结果可复现、实验能对比。

### 3. 组件

每个可替换节点 = 一个接口 + 一张按名登记的表。实现是纯函数或不可变对象（需要缓存的，用工厂函数每次新建实例），同样的输入加种子结果一定相同。每个实现带 `key`（登记名）、`version`（正整数）与 `title`（报告用中文名）。登记表统一形态：按名取出，名不存在明确报错，不静默回退默认。

| 组件 | 接口（签名要点） | 登记表 | 首版已登记 | 参数从哪来 | 所在篇 |
| --- | --- | --- | --- | --- | --- |
| DifficultyModel 难度模型 | `{ key, version, title, player, tiers, tolerance, scale, games, createPolicy(meanSeats): PlayerPolicy }` | `DIFFICULTY_MODELS` | `l2-v1` | 选哪个：规格 `difficulty.model`；快测与加测局数：配置 `games` | [B2-0008](0008-metrics-and-specs.md) §7 |
| Constraint 硬约束 | `{ key, version, enabled(spec), quick(ctx): Verdict, precise(ctx): Verdict }`，`Verdict = PASS \| FAIL \| UNKNOWN` | `CONSTRAINTS` | `blind_max`、`dock_slack_min`、`mechanisms`（P2 生效） | 规格 `structure` | [B2-0008](0008-metrics-and-specs.md) §3.1 |
| LayoutStrategy 排布 | `build(LayoutInput): { columns, witness } \| { fail }` | `LAYOUTS` | `peel_round_robin`（默认）、`peel_cluster`、`peel_seeded` | 配置 `layout` | [B2-0007](0007-generation.md) §2 |
| SearchStrategy 加难选择 | `select(scored: ScoredOperation[], rng): ScoredOperation \| null` | `SEARCH_STRATEGIES` | `priority`（默认）、`weighted` | 配置 `search` | [B2-0007](0007-generation.md) §4 |
| OperatorSet 加难操作集 | `{ key, version, ops: Operator[], effects, mix }`；`Operator.candidates(arr, ctx, k): Move[]` | `OPERATOR_SETS` | `structural`（O1–O4，默认） | 配置 `operators` | [B2-0007](0007-generation.md) §3–§4 |
| StopRule 停止规则 | `judge(state: StartState): StopDecision` | `STOP_RULES` | `reach_target`（默认） | 配置 `stop` | [B2-0007](0007-generation.md) §6 |
| Selector 挑选 | `measureWave`、`topUp`、`stopEarly`、`rank`（§3.1） | `SELECTORS` | `hit_then_loss`（默认） | 配置 `selector` | 本篇 §3.1 |
| UnreachablePolicy 不可达策略 | `decide(input): Emit \| Fail`（§3.2） | `UNREACHABLE_POLICIES` | `nearest`（默认） | 配置 `unreachable` | 本篇 §3.2 |
| 颜色合并（不做组件） | 固定的 `mergeToN`（色差 × 边界惩罚） | — | — | 规格 `structure.colors` | [B2-0005](0005-artwork-data.md) §4.1 |

- **只登记已实现的**：登记表里只有能跑、通过合格测试的实现；没有「预留」「未实现」条目。
- **版本规则（统一）**：`version` 从 1 起。同样的输入与种子可能给出不同输出（含随机数消耗顺序、判定口径、默认参数）即 +1；只改性能、不改任何输出的不加。难度模型另有「尺子身份」规则（[B2-0008](0008-metrics-and-specs.md) §7.3）。默认组件有黄金输出测试兜住「改了输出却没加版本」（[B2-0014](0014-testsets-benchmark-calibration.md) §1.1）。
- **版本核对**：子 Job 参数里每个组件带 `{ name, version, …参数 }`；子 Job 按名从登记表取出实现，版本不等即抛错（上游缺陷，根得 `JOB_CHILD_FAILED`）。跨代码版本恢复先被平台指纹拦下（`JOB_BASIS_CHANGED`）；版本核对挡的是「同一份代码里冻结值与登记表不一致」，不会悄悄换语义。
- **合格测试**：每类组件一组统一的合格测试（conformance），新实现全部通过才能登记（[B2-0014](0014-testsets-benchmark-calibration.md) §1.1）。
- **新增一个实现** = 写一个实现文件 + 登记一行 + 通过该类合格测试；不改骨架、不改别的组件。需要成为默认的，按 §3.4 走。

#### 3.1 Selector（挑选）

```ts
interface Selector {
  readonly key: string;                 // 'hit_then_loss'
  readonly version: number;
  /** 本波送精测的候选序号。 */
  measureWave(wave: readonly BuildOutcome[], usableMeasured: number, count: number): number[];
  /** 候选用完仍不够 count 时补测的序号。 */
  topUp(all: readonly BuildOutcome[], measured: ReadonlySet<number>, usableMeasured: number, count: number): number[];
  /** 波末是否早停。 */
  stopEarly(hits: number, count: number): boolean;
  /** 只给通过硬约束的候选排序，取前 count 名。 */
  rank(eligible: readonly CandidateOutcome[]): CandidateOutcome[];
}
```

`hit_then_loss`（首版、默认）：

- 每波精测：本波已确认到达目标点（加测 L = 0）的候选全部精测；本波一个都没到、且累计合格精测数 < `count` 时，再精测本波快测损失最小的一个。
- 波末合格精测命中数 ≥ `count` 即早停；候选用完仍不够，按快测损失从小到大补测，直到够数或无可补测候选。
- 排序键 (命中, 有精测读数, 到目标点的损失, 候选序号)：命中 = 精测胜率落在难度模型该档位的闭区间内；损失有精测读数时用精测，否则用快测交出的可靠损失（加测过用加测）。
- 硬约束的剔除在 Selector 之前完成（Constraint 的精测复核），Selector 只排合格候选。

#### 3.2 UnreachablePolicy（不可达策略，R19）

难度模型胜率没有事前判据（[B2-0008](0008-metrics-and-specs.md) §3），准入不判不可达；不可达只在精测后体现为「全部候选都没命中」，这时 fallback 步才调用策略。`ceiling_dock` 只进报告。

```ts
interface UnreachablePolicy {
  readonly key: string;                 // 'nearest'
  readonly version: number;
  decide(input: {
    target: number; tolerance: number; interval: readonly [number, number];
    nearest: number | null;             // 排第一的候选的精测胜率，没有精测读数为 null
  }): { action: "emit"; note: string } | { action: "fail"; code: string; detail: string };
}
```

| 策略 | 做法 | 结果与报告 |
| --- | --- | --- |
| `nearest`（首版、默认） | 跑满全部候选（不截断），按 Selector 的排序落件 | 根成功，`spec_hit = false`。报告展示精测偏离区间的方向或说明读数缺失，并在诊断中记录选用 `nearest` 的原因 |

以后需要「拒绝落件」或「改按画作达得到的档位落件」时，按新增组件的流程实现、测试、登记；失败类策略届时新增对应错误码。

#### 3.3 三级切换

| 层级 | 做法 | 例子 | 何时用 | 频率 |
| --- | --- | --- | --- | --- |
| ① 调参数 | 同一个组件，配置里改数值 | 快测 64 → 32 局、耐心 15 → 20、评估上限 300 → 200 | 调优、提速 | 常用 |
| ② 换组件 | 配置里换组件名（或规格里换难度模型名），组件是登记好的另一套实现 | 排布 `peel_round_robin` → `peel_cluster`；加难选择 `priority` → `weighted`；难度模型 `l2-v1` → `l2-v2` | 换算法、换尺子 | 偶尔 |
| ③ 换流程 | 登记一种新的出关骨架 | 不再「构造最易关 + 加难」，改为求解器反向生成 | 生成范式整体改变 | 很少 |

**能用 ① 就不用 ②，能用 ② 就不用 ③。** 骨架越稳定，排查与对比越容易。模拟玩家的参数（前瞻深度、随机程度、空车位权重）属于难度模型的定义：改它就是换尺子，走 ②（新模型名），不是 ①。第 ③ 级要先写 ADR 并经用户确认。

#### 3.4 改默认值

改任一槽位的默认组件或默认参数（含难度模型的默认局数），先在开发集上配对对照、再在冻结测试集上验收（[B2-0014](0014-testsets-benchmark-calibration.md) §2），写成 RS 报告，经用户确认后再改代码。只新增组件、不改默认，不需要 RS 报告。没有数据支撑、长期不用的组件删除（登记表只留有用的）。

### 4. 配置

配置是 `level_make` 的可选参数 `config`，写「怎么做」；规格写「要什么」（[B2-0008](0008-metrics-and-specs.md) §3）。二者分开：规格由产品决定、进属性摘要；配置由调优决定、只进报告。

```json
{
  "layout": { "name": "peel_round_robin" },
  "search": { "name": "priority" },
  "operators": { "name": "structural" },
  "stop": { "name": "reach_target", "evaluations": 300, "patience": 15 },
  "games": { "quick": 64, "extra": 192 },
  "selector": { "name": "hit_then_loss" },
  "unreachable": { "name": "nearest" }
}
```

| 槽位 | 字段 | 默认 | 取值 |
| --- | --- | --- | --- |
| `layout` | `name` | `peel_round_robin` | `LAYOUTS` 已登记名；首版各排布无参数 |
| `search` | `name` | `priority` | `SEARCH_STRATEGIES` 已登记名 |
| `operators` | `name` | `structural` | `OPERATOR_SETS` 已登记名 |
| `stop` | `name`、`evaluations`、`patience` | `reach_target`；每候选评估 300（38×52 为 200）；耐心 15 | `evaluations` 1–600，`patience` 1–100 |
| `games` | `quick`、`extra` | 取自规格所选难度模型（`l2-v1`：64、192） | `quick` 2–256，`extra` 2–512 |
| `selector` | `name` | `hit_then_loss` | `SELECTORS` 已登记名 |
| `unreachable` | `name` | `nearest` | `UNREACHABLE_POLICIES` 已登记名 |

- **形状**：`config` 及每个槽位都可省略，省略即默认；槽位内是 `{ name, …该组件的参数 }`，按 `name` 区分的严格对象（Job 合同从登记表生成），多写、写错字段或未登记的名在受理时报 `VALIDATION_FAILED`。只写参数不写 `name` 时，参数作用在默认组件上。
- **不在配置里的**：难度模型的选择（规格 `difficulty.model`）、精测局数、容差 ε 与玩家参数（尺子的定义，[B2-0008](0008-metrics-and-specs.md) §7）；硬约束（规格 `structure`）；颜色合并（固定）；`candidates`、`count`、`seed`（根 Job 参数）。
- **内部超参数**：节点预算（快测 2 万、复核 20 万）、噪声带 z = 2、序贯局数（38×52 开）、提前判负开关是代码常量，不进配置合同，但写进生效配置与报告。单元测试可直接向子 Job 注入小值。
- **生效配置（admit 冻结）**：把规格与配置解析为完整值，每个组件带 `name`、`version` 与全部参数，例如：

```json
{
  "difficulty_model": {
    "name": "l2-v1", "version": 1,
    "player": { "depth": 2, "temperature": 0.5, "free_dock_weight": 1 },
    "tier": "regular", "interval": [0.5, 0.75], "tolerance": 0.05, "scale": 0.1,
    "games": { "quick": 64, "extra": 192, "precise": 512, "sequential": false }
  },
  "constraints": [
    { "name": "blind_max", "version": 1, "max": 1 },
    { "name": "dock_slack_min", "version": 1, "min": 1 }
  ],
  "layout": { "name": "peel_round_robin", "version": 1 },
  "search": { "name": "priority", "version": 1 },
  "operators": { "name": "structural", "version": 1, "mix": { "O1": 3, "O2": 2, "O3": 2, "O4": 1 } },
  "stop": { "name": "reach_target", "version": 1, "evaluations": 300, "patience": 15, "z": 2 },
  "selector": { "name": "hit_then_loss", "version": 1 },
  "unreachable": { "name": "nearest", "version": 1 },
  "budgets": { "quick_nodes": 20000, "verify_nodes": 200000 }
}
```

- **复现**：同画作 + 同规格 + 同生效配置 + 同种子 + 同代码 → 逐字节相同的关卡与报告；线程数与调度不影响结果。
- **报告**：「生成方式」列出生效配置的每个组件（名、中文名、版本、参数）与内部超参数，区分「本次指定」与「默认」；属性只登记难度模型（`difficulty_model`）与排布（`layout`），其余组件只在报告。

### 5. 报告（`ReportDocument`）

| 块 | 内容 |
| --- | --- |
| 规格验收 | 规格名、结论和「要求、成品精测、判定」表。难度一行写明难度模型（名与版本）、档位与区间，用未舍入的精测比例比较闭区间。偏易或偏难按区间边界判断，读数缺失显示「无法确认」。已启用的车位余量、盲发上限与对应精测并列，未启用时显示「不约束」 |
| 生成方式 | 生效配置（§4）：各组件名、版本与参数，本次搜索目标点，内部超参数 |
| 其他实测 | 其他模拟胜率、错误成本、结构与规模读数 |
| 出关诊断 | 规格摘要、种子与容差，选中候选、排序损失、快测与加测，画作特征与合并、`ceiling_dock` 估计，加难轨迹、候选表、停止原因和不可达策略说明。随机胜率与精确性标记一起展示 |

候选上限与已尝试候选数分列，已尝试包含构造失败的候选。精测结果数包含返回无读数的候选，另列有精测读数且精测复核通过的候选数。目标产出数与最终选中数分列。实际胜局和局数沿用各阶段读数，精测状态明确标注求解类读数是否齐全。

首屏回答成品是否满足当次要求，具体搜索损失留在诊断。被硬约束排除的候选在候选诊断或失败 Job 详情中查看。报告使用平台现有通用块，遵循 [ADR-0023](../../../../docs/adr/0023-products-attributes-grades.md#产品属性与产品报告的演进)。

验收表的标题合并规格和结论。选中候选与画作信息用「项目｜值」表，种子和摘要按原始文本显示。候选对比和加难轨迹保留逐候选或逐步的多列表格。

「生成方式」以「类别｜项目｜值」区分组件、任务参数与内部超参数。类别列用平台报告的彩色标签，派生值与实际用量用普通文字。

### 6. 重试、取消与失败

沿用 v1：子 Job 抛错或超时 → 根 `JOB_CHILD_FAILED`（`detail` 为 callKey），人工重试只重跑失败的那个候选子 Job，复用已成功子 Job，结果与一次跑完相同（R35）；根截止 `JOB_TIMEOUT` 可续跑；取消只能取消根；改了游戏代码 `JOB_BASIS_CHANGED`。不声明自动重试（计算确定）。子 Job 参数带齐网格、车队、生效规格与生效配置，不读来源件。

### 7. 预算与超时（暂定）

| 项 | 值 |
| --- | --- |
| 每关候选数 `candidates` | 默认 1（R46），上限 64（R35：每个候选一个 `level_build` 子 Job） |
| 每波 | 8 个候选（即 8 个 `level_build` 子 Job；常量，与线程数无关地在波边界判停） |
| 每候选评估次数 | 配置 `stop.evaluations`，默认 38×52 200 次，其余尺寸 300 次（[B2-0007](0007-generation.md) §6） |
| 每批条数 | ≤ 8 |
| 超时 | 根 60 分钟；每个 `level_build`、`level_measure` 子 Job 各 30 分钟（大尺寸以基准修订） |

超时公式：单个子 Job 超时 ≥ 单候选最坏 CPU（不再乘以波次）；根超时 ≥ 批量条数 × 单关最坏 CPU ÷ 线程数。大尺寸的单次评估成本未知，基准后重算。
子 Job 数增多（每关 8–64 个 `level_build` 子 Job）：受理开销若大于单候选计算量，需基准后重新定粒度（一候选一子 Job 的前提，记入风险）。

### 8. 队列与线程池

build、measure 声明 `queue: "jobs.compute"`，每个子 Job 同一时刻最多一个 `ctx.compute` 任务。单次出关内，同一批构造或精测子 Job（含补测）可以按线程数并行，根 Job 等齐当前批结果后再进入下一阶段。

## 理由

- 画作、规格和种子决定搜索输入，候选预算和目标产出数决定编排。产出的关卡可用于不同阶梯与曲线。
- 骨架沿用 v1：波、子 Job、精测与确定性已在真实进程上验证，换掉的只是「目标从哪来」与「怎么生成」。
- 骨架固定 + 组件登记 + 准入冻结：训练框架的通行做法（训练循环固定、组件按名由配置选用、配置冻结并随实验记录）。配置是一段可序列化的 JSON，能冻结进检查点、写进报告、原样复跑；项目已有的排布策略、提示词策略都是「接口 + 登记表」，平台要求一切经注册。
- 配置形态参照 [Hydra 配置组](https://hydra.cc/docs/1.3/tutorials/basic/your_first_app/config_groups/)：按名选择组件 + 字段覆盖。游戏沿用已注册的 Job、Zod 合同和静态登记表，不增加运行时依赖。
- 接口 + 工厂函数 + 登记表，不用类继承：组件是纯函数或不可变对象，没有隐藏状态，同输入同种子同输出；加新组件只写一个实现、登记一行、跑一遍合格测试。
- 难度模型同时当指南针与裁判：搜索朝什么爬、精测按什么判，必须是同一把尺子；两把尺子时搜索命中的关可能被裁判判错，补救只能整波重测，计算量翻倍而结论仍不可解释。
- 规格与配置分开：规格回答「要什么关」，变了产物含义就变（进 `spec_digest`）；配置回答「怎么做」，变了只影响命中率与耗时。混在一起时调优会改动规格摘要，同一需求的关无法放在一起比。
- 批量 `select: ALL`：生产不朝档位优化，用 `target_grade` 过滤只会把未命中档位的关丢掉；档位交给阶梯判、分配时再挑。
- 执行形态（R35）：用户原话「注意你需要区分，哪些用 job exec 做、哪些用 job dbos workflow 做，特别是出关，需要重跑的，用 job run 来做编排更清晰」。出关需要单独重跑与看进度，故 `level_make` 为 ORCHESTRATED；每个候选纯计算、整段重跑结果一致，故 `level_build`、`level_measure` 为 LEAF。一候选一子 Job 让重跑粒度 = 候选，候选表与 Job 树一一对应。

## 备选与放弃理由

| 方案 | 放弃理由 |
| --- | --- |
| 保留 `position` / 曲线行参数（v1） | 用户否定：曲线不进生产 |
| 用 `target_grade` + `select: MATCHED` 过滤批量 | 档位是产出后判定的；生产不朝它优化，过滤只浪费已算出的关（如需，可作为可选过滤，见 Q10-2） |
| 规格只用键名、内容写死在代码 | 调规格要改代码；内联对象 + 预设兼顾灵活与标准化 |
| 每 2 个种子一个子 Job | 重跑粒度是两个候选，候选表与 Job 树对不上；R35 改为一候选一子 Job |
| 整个 `level_make` 做成 LEAF | 重跑时整段从头算，看不到候选进度，出关失败难定位 |
| 搜索用的模拟玩家单独可换、判档另用固定玩家 | 两把尺子：搜索到达的关常被裁判判为未命中，要整波补测；结论难解释。换尺子应整体换难度模型 |
| 让调用者指定任意步骤顺序 | 验证、重试与结果可比都要额外合同；骨架改动属于第 ③ 级，按需登记新骨架 |
| 组件用类继承 | 容易带进隐藏状态，配置难以序列化；项目已有策略都用登记表 |

## 后果与风险

- 规格是内联对象，Job 参数区会显示一段 JSON；预设让常用规格一键选中。配置同样是 JSON，表单按登记表生成各槽位的选项。
- 每个组件多一个版本号与一组合格测试；改输出忘记加版本由黄金输出测试兜住。
- 大尺寸超时与吞吐未经测，按基准修订。
- 编排根并发不受限（[B2-0015](0015-platform-gaps.md) G9）：靠每批 ≤ 8 条与超时兜住。一候选一子 Job 后子 Job 数增多，G9 的必要性上升（见 [B2-0015](0015-platform-gaps.md)）。
- 子 Job 受理开销：一候选一子 Job 的前提是受理开销小于单候选计算量；基准前未验证，若不成立需重新定粒度。

## 待讨论

| # | 问题 | 推荐 | 依据 |
| --- | --- | --- | --- |
| Q10-1 | 规格以内联对象传入、游戏提供规格预设 | 采用 | 灵活且可追溯（属性存摘要） |
| Q10-2 | 批量是否支持按档位过滤 | 首版 `select: ALL`；需要时再加可选 `target_grade` 只作过滤 | 档位产出后判定，过滤不改变生产 |
| Q10-3 | 一候选一子 Job（R35）的受理开销是否小于单候选计算量 | 基准前按此设计；若不成立，基准后重新定粒度 | 粒度是否合适只能测 |
| Q10-4 | 批量 `levels_make` 是否也接受 `config` | 首版不接受，批量用默认配置；调优在单关上做 | 默认值改动走 §3.4，不靠批量覆盖 |

## 实施记录

代码：`src/server/make/`（`admit.ts` 准入、`config.ts` 生效配置、`unreachable.ts` 不可达策略、`children.ts` 两种子 Job 的执行体、`pick.ts` 精测选择与挑选、`report.ts` 报告、`run.ts` 编排根），Job 合同在 `src/server/job-schemas.ts`，声明在 `module.ts`。组件化重构后各登记表的位置见文档首页「实现计划」。

- **Job 树**：`level_make`（run）→ step `admit` → 子 Job `build:<i>`（`level_build`，exec，INTERNAL，`jobs.compute`，必需）× 候选数，按波提交 → 子 Job `measure:<i>`（`level_measure`，同上）→ step `pick` → step `fallback` → step `emit`（落件：读回自检、属性、报告；step 结果可 JSON，字节在 step 外转换）。`levels_make`（BATCH）每条一个 `level_make`。
- **每波并发**：每波至多 8 个 `level_build`（`WAVE_SIZE = 8`；最后一波按剩余候选数），一波全部提交后一起等；同一波的子 Job 在 `jobs.compute` 上按线程池并行，每个子 Job 只跑一个 `ctx.compute` 任务。波边界判停，结果与线程数无关。
- **候选失败与重试**：构造失败（`BASE_UNBUILDABLE`、`READINGS_UNKNOWN`）是候选级结果，子 Job 照常成功、进候选表；子 Job 抛错或超时 → 引擎以 `JOB_CHILD_FAILED` 结束本次尝试（`detail` 为调用键）。人工重试时根 Job 从 `admit` 检查点重放，按调用键 `build:<i>` / `measure:<i>` 复用已成功的子 Job（参数只由画作、规格、配置与根种子决定，哈希一致），只重跑失败的那个；不声明自动重试（计算确定）。
- **子 Job 参数**：`level_build` 带候选序号、预设尺寸、生效规格、生效配置、目标点、合并后网格、车队、候选子流种子（`STREAMS.candidate(root, i)`，十进制字符串）；`level_measure` 带网格、各列、见证、候选子流种子、生效规格里的约束、生效配置里的难度模型，以及可选的 `deep`（默认关；开时另算 L3 与 L3ᶠ，出关不用）。`level_build` 的结果只留被接受的加难步（每步带快测胜局数、局数、之后的可靠损失与加测胜率）与按原因的撤回计数。
- **种子**：根种子 = 参数 `seed` 或 `ctx.seed()`（32 位），写进属性 `seed` 与报告；关卡原件的 `level_seed` 取该候选的子流种子。
- **失败码**：规格不合法（含 P1 的机制数量非 0、难度模型未登记、档位不在模型里）→ `BEAD_BUS2_SPEC_INVALID`；画作不是预设尺寸、原件颜色数不在预设区间、或取 N 的交集为空 → `BEAD_BUS2_ARTWORK_NOT_ADMITTED`；全部候选构造失败 → `BEAD_BUS2_BASE_UNBUILDABLE`；全部候选都是「基础关约束判定说不清」（`READINGS_UNKNOWN`）→ `BEAD_BUS2_READINGS_UNKNOWN`（`detail` 逐个候选写哪条约束、在哪个车位数 D*、用完多少节点预算；同参数重试结果相同，故不可重试）；两种混在一起仍报 `BEAD_BUS2_BASE_UNBUILDABLE`；构造成功的候选全部违反硬约束 → `BEAD_BUS2_CONSTRAINT_UNMET`；读回自检不过 → `PRODUCTION_OUTPUT_INVALID`。都不可重试。
- **落件约定**：精测读数可选，未知时缺省。模拟类属性只在精测 `SOLVED` 时写。关卡标题长度上限为 80。`spec` 接受预设名或内联对象，形状错误在受理时拒绝，语义错误在 `admit` 报 `BEAD_BUS2_SPEC_INVALID`。关卡报告的 `ceiling_dock` 按合并到 N 后的网格和规格 Smax 估计，画作属性的 `ceiling_dock` 按画作原件和预设默认 Smax 估计。
