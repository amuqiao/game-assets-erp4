# B2-0010：生产编排

- 状态：草稿 v2（P1 已实现 Job 树、波、精测、挑选与报告；出关链路组件化（§2–§4，R47）已实现，重构前后 31 例行为对照逐例一致，[B2-0014](0014-testsets-benchmark-calibration.md) §1.1）
- 日期：2026-12-02

## 结论

出关 = ORCHESTRATED 产件根 Job `bead_bus2.level_make(artwork, spec, mechanisms?, seed?, candidates, count, config?)`：**按规格 + 种子生产**，参数里没有关序、曲线行或目标档位。出关借鉴深度学习训练的组织方式：**流程骨架固定**（准入 → 按波构造 → 精测 → 挑选 → 兜底 → 落件），**难度模型、排布、加难选择、不可达策略四个节点是按名登记的可替换组件**（接口 + 工厂函数或不可变对象 + 登记表，不用类继承），其余节点是骨架代码，**准入时冻结完整的生效配置、各组件版本与骨架版本**，子 Job 与报告只用这份冻结值。参数分两份：**规格**写「要什么关」（难度模型 + 难度区间 + 约束，[B2-0008](0008-metrics-and-specs.md) §3），**配置**写「怎么做」（组件名与参数，§4，可省略，省略即默认）。CPU 重活放在两种叶子子 Job：`bead_bus2.level_build`（一个候选的构造 + 受控加难 + 快测）与 `bead_bus2.level_measure`（一个候选的精测），都在 `jobs.compute` 队列。**一候选一子 Job**（R35），重跑粒度即候选。按波推进、波边界判停；结果只由参数、种子与代码决定。命中不了规格时按不可达策略处理，首版 `nearest` 照样产出最近的可解关，`spec_hit = false`。档位不在这里出现。

## 背景

- 用户：生产与分配解耦；按规格（指标）+ 种子生产；曲线只存在于分配，不进生产。
- v1 编排（`src/server/make/`、`src/server/search/`）的骨架已验证：波、子 Job、精测、挑选、报告、批量显式种子、`jobs.compute`；重试复用已成功子 Job、确定性与线程数无关。v2 保留骨架，换掉「关序 → 曲线行 → 档位」与生成算法。
- 平台：`target_grade` 是平台保留键，批量 `select: MATCHED` 以它为准（[ADR-0025](../../../../docs/adr/0025-production-batch-preference.md)）；`ctx.seed()` 是 Job id 哈希；子 Job 按 `(parent, callKey)` 唯一、复用前核对参数哈希（[ADR-0015](../../../../docs/adr/0015-job-tree-retry-cancel.md)）；换代码后恢复 Job 报 `JOB_BASIS_CHANGED`（[ADR-0014](../../../../docs/adr/0014-job-engine-core.md)）。
- 出关需要反复对比排布、加难选择、预算与难度尺子（配对对照）。训练框架的成熟做法是训练循环固定、模型与优化器等按名登记、配置开训前冻结并随实验记录；平台也要求「一切经注册」。

## 决定

### 1. Job 类型与执行形态（R35）

形态依据平台 ADR-0014，用语统一为四个词：**exec**（LEAF，`execute`，整段一步、可安全重跑，不能派子 Job）；**run**（ORCHESTRATED，`run`，DBOS workflow）；**step**（run 内部的检查点 `ctx.step`，不是 Job，不能单独重试）；**子 Job**（run 用 `ctx.submitChild` 提交的 exec 或 run，有自己的状态、可单独重试、在 Job 树可见，run 子 Job 可继续嵌套）。划分原则：需要单独重跑、单独看进度或要并行的环节，拆成子 Job 由 `run` 编排；纯计算、无副作用、整段重跑代价可接受的放在 LEAF。

| 类型 | 形态 | 队列 | 说明 |
| --- | --- | --- | --- |
| `bead_bus2.art_generate` | PRODUCTION · ORCHESTRATED，`paid` | 编排 | 参数 `size`、抽签（池与 `seed`）或手写画面（`title` + `subject_en`，铺满时可加 `scene_en`）、补充要求 `brief`（交给写画面模型，R61）、`colors`（P，不填由种子抽）、`transparent`（透明留空，不填按尺寸，R60）、`candidates`（生图张数 1–4，默认 1（R46），R36）；步骤 `draw` 按种子抽 4 + 4 个候选；子 Job `write`（`texts.generate`，挑一对写画面，一张画一次，R59）；步骤 `prompt` 校验并拼提示词；子 Job：每张一个可选的 `images.generate`（付费，台账只买一次）；步骤：规整、挑选、落件；`candidates = 1` 时不挑（[B2-0005](0005-artwork-data.md) §1、§3） |
| `bead_bus2.art_select` | PRODUCTION · LEAF，免费 | 默认 | 参数 `title`、`evidence`、`size`、`transparent`：凭证据重选，不新增生图 |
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
| `mechanisms` | 可选，`none`（缺省）/ `light` / `medium` / `heavy`：在规格上叠加机制机制密度（[B2-0008](0008-metrics-and-specs.md) §3）；规格本身已带机制时不能再选 |
| `candidates` | 候选上限，1–64，默认 1（R46）。每个候选一个 `level_build` 子 Job，共用目标点和生效配置，各用自己的种子 |
| `count` | 目标产出数与波末早停的命中数门槛，1–3，默认 1，且 ≤ `candidates`。合格候选不足时可少产 |
| `config` | 可选。出关配置（§4）：各组件名与参数，省略的槽位取默认 |

`levels_make` 参数：`entries: [{ artwork, spec, mechanisms?, seed? }]`（1–8 条）、`seed`（必填）、`candidates`、`count`；每条用默认配置。`plan` 为每条写显式种子（条目自带优先，否则批量种子流第 i 个输出），重新提交得到同样关卡。一批可以混合不同画作与规格。

### 2. 流程骨架

骨架只有一种，固定不变。骨架里有四个按名登记、由规格或配置选用的组件（§3），其余节点（操作集、硬约束的组合、停止规则、挑选规则）是骨架自己的代码，用一个「骨架版本」整体记版本。骨架本身的替换属于第 ③ 级切换（§3.3），首版不登记第二种。

```text
levels_make（可选）→ 每条画作与规格一个 level_make
level_make（run，骨架固定）
├─ step admit【冻结点】
│  ├─ 解析规格：难度模型名 + 难度区间 + 约束，按尺寸套 by_size（B2-0008 §3）
│  ├─ 解析配置：四个组件槽与参数组补成完整值（§4）
│  ├─ 从登记表取出组件，记下名与版本、骨架版本，冻结成「生效配置」
│  ├─ 数据预处理（规则固定）：取 N、合并到 N（B2-0005 §4.1）、特征、车队（B2-0007 §1）
│  └─ 抽目标点：在所选难度区间（取自难度模型）里按根种子抽（B2-0008 §5）
├─ 按波推进，每波至多 8 个候选
│  ├─ 子 Job build:<i>（level_build，exec，可并行）
│  │  ├─ 初始化   【LayoutStrategy】           构造最易基础关与获胜见证
│  │  └─ 加难循环（骨架）
│  │     ├─ 选操作 【SearchStrategy】
│  │     ├─ 操作集  骨架：O1–O4（B2-0007 §3–§4）
│  │     ├─ 约束    骨架：内部接口 Constraint，按 blind_max → dock_slack_min → mechanisms 全部求值（B2-0008 §3.1）
│  │     ├─ 评估   【DifficultyModel.快测】   快测局数 + 到达时加测
│  │     └─ 停止    骨架：停止规则，参数来自配置 stop（B2-0007 §6）
│  ├─ 挑选规则（骨架）选出本波送精测的候选
│  ├─ 子 Job measure:<i>（level_measure，exec，可并行）
│  │  └─ 【DifficultyModel.精测】 + 结构读数 + 约束所需的精测读数
│  └─ 挑选规则（骨架）波末判停：命中数 ≥ count 即停
├─ 候选用完仍不够 count：挑选规则按快测损失补测
├─ step pick      骨架：约束精测复核 → 命中（按模型的难度区间）→ 挑选规则排序
├─ step fallback 【UnreachablePolicy】 全部未命中时才调用；首版只有 nearest
└─ step emit      落件：原件 + 属性（含 win_rate、difficulty_model、difficulty_model_version）+ 报告（生效配置、各组件与骨架版本、读数）
```

| 步 | 输入 → 输出 | 失败 |
| --- | --- | --- |
| ① 准入（admit） | 画作 PNG + 规格 + 配置 → 生效规格、生效配置、N 与合并明细（R28–R30、R44）、网格、尺寸、特征（[B2-0006](0006-artwork-features.md)）、车队、目标点 | 规格不合法 → `BEAD_BUS2_SPEC_INVALID`；尺寸或颜色不符准入要求 → `BEAD_BUS2_ARTWORK_NOT_ADMITTED`，详情给出具体限制。配置的形状与取值在受理时由 Job 合同拒绝（`VALIDATION_FAILED`） |
| ② 构造与加难（build） | 网格 + 车队 + 生效规格 + 生效配置 + 目标点 + 候选子流（[B2-0007](0007-generation.md) §7 `cand:<i>`）→ 一个候选：关卡、见证、快测与加测胜率、可靠损失、约束结果与诊断 | 构造失败记 `BASE_UNBUILDABLE`，基础关的车位余量判定未知记 `READINGS_UNKNOWN`，两者均为候选级结果；抛错即子 Job 失败 |
| ② 精测（measure） | 一个候选 + 难度模型名与版本 → 精测胜率（含同族 L1）、结构读数、余量单点正证 | 见证重放不赢即抛错（上游缺陷） |
| ③ 挑选（pick） | 根据精测读数复核硬约束（[B2-0008](0008-metrics-and-specs.md) §3.1），按难度模型的难度区间判命中，再由挑选规则取前 `count` 名；只有精测有读数且复核通过的候选可挑（Q10-5）。不合格的精测不计入补测数量 | 没有可挑的候选：有违反硬约束的报 `BEAD_BUS2_CONSTRAINT_UNMET`，都只是精测没有读数的报 `BEAD_BUS2_READINGS_UNKNOWN`；`detail` 逐个候选写明原因 |
| ④ 兜底（fallback） | 全部候选都没命中 → UnreachablePolicy 决定落件或失败（§3.2） | 由策略给出 |
| ⑤ 落件（emit） | 选中候选 → 关卡件（原件 + 属性 + 报告） | 读回自检不过 → `PRODUCTION_OUTPUT_INVALID` |

- **冻结点只有 admit 一处**：admit 的检查点保存生效规格与生效配置（组件名与版本、骨架版本、全部参数，含按尺寸取的默认值与内部超参数）。之后的子 Job 与挑选、兜底、报告只读这份值。
- **子 Job 只带难度模型的名与预算**：`level_build` 收 `{ name, version, quick, extra }`，`level_measure` 收 `{ name, version }`；玩家、难度区间、精测局数、ε 与 s 由子 Job 按名从登记表取。命中由根 Job 的骨架用 `model.tiers` 算，子 Job 不判命中。
- **不在运行期核对版本**：跨代码版本的恢复已由平台指纹拦下（`JOB_BASIS_CHANGED`），同一份代码里登记表与冻结值不会分叉；版本只进生效配置、报告与黄金测试（§3）。
- **同一把尺子**：build 的快测、加测与 measure 的精测按同一个模型名取到同一个模型定义，只差局数与子流（[B2-0008](0008-metrics-and-specs.md) §7）。不存在第二把尺子，也不另跑补救精测。
- 所有候选都构造失败 → 根失败 `BEAD_BUS2_BASE_UNBUILDABLE`（不可重试）；所有候选的基础关约束判定都说不清 → `BEAD_BUS2_READINGS_UNKNOWN`（不可重试）；全部候选都违反硬约束 → 根失败 `BEAD_BUS2_CONSTRAINT_UNMET`（不可重试）；有可解且合格的候选但都不命中 → 按不可达策略，`nearest` 下根成功、`spec_hit = false`。
- 错误码：本篇新增 `BEAD_BUS2_CONSTRAINT_UNMET`（根失败，不可重试），与其他出关错误码一并在 [B2-0007](0007-generation.md) §2、§6 与 [B2-0008](0008-metrics-and-specs.md) §3 所列处登记。

#### 2.1 与深度学习训练的对照

| 深度学习训练 | 出关（`level_make`） | 本链路的节点 |
| --- | --- | --- |
| 数据集 | 画作原件 | `artwork` |
| 数据预处理 | 合并到 N 色、拆车队（规则固定） | admit |
| 模型初始化 | 构造最易基础关 + 获胜见证 | LayoutStrategy |
| 优化器 | 选哪个加难操作、改多大步 | SearchStrategy + 骨架的操作集与步长 |
| 损失函数 / 训练指标 | 模拟玩家胜率离目标点多远（快测） | DifficultyModel（指南针） |
| 约束、正则 | 车位余量、盲发上限、机制合法 | 骨架内部的 Constraint |
| 验证集评估（独立数据） | 换一批子流精测 | DifficultyModel（裁判） |
| 早停 / 耐心 | 到达即停、耐心用完换起点、评估上限 | 骨架的停止规则（配置 `stop`） |
| 多次随机初始化 | 多个候选（不同子流） | `candidates` |
| 选最好的检查点 | 在候选里挑最好的一关 | 骨架的挑选规则 |
| 训练失败的兜底 | 全部未命中时的处理 | UnreachablePolicy |
| 训练配置文件 | 冻结的生效配置 | admit 检查点 |
| 实验追踪 | 报告记全部配置、版本、读数 | 报告（§5） |

训练循环固定、组件按名登记由配置选用、配置开训前冻结并记录，所以结果可复现、实验能对比。

### 3. 组件与骨架

可替换节点按平台登记表登记（[ADR-0027](../../../../docs/adr/0027-game-sdk.md) §9：表 `kind` → 项 `key`，身份 `kind/key@版本`；项的字段、版本规则、按名取出不回退默认、只登记已实现的、何时登记与退回普通函数，都以该节与 §10 为准）。实现是纯函数或不可变对象（需要缓存的，用工厂函数每次新建实例），同样的输入加种子结果一定相同。项的实现在共用代码 `src/shared`（两端都用、不得引用 SDK），表在 `src/server/registries.ts` 声明；骨架按名取出后把实现对象传给共用算法（如 `harden` 收排布与加难选择的项），共用算法不按名查表。首版只把已经有两种实现或需要换尺子的节点做成组件，共四个槽：

| 组件 | 接口（签名要点） | 登记表 | 首版已登记 | 从哪选 | 所在篇 |
| --- | --- | --- | --- | --- | --- |
| DifficultyModel 难度模型 | `{ key, version, title, player, tiers, tolerance, scale, games, quickPlan(size), createPolicy(meanSeats), createSibling(meanSeats) }` | `difficulty_model` | `l2`（v1） | 规格 `difficulty.model`；配置 `games` 覆盖快测与加测局数 | [B2-0008](0008-metrics-and-specs.md) §7 |
| LayoutStrategy 排布 | 策略模板：`apply(LayoutInput, { rng }): { columns, witness } \| { fail }` | `layout` | `peel_round_robin`（默认）、`peel_cluster`、`peel_seeded` | 配置 `layout` | [B2-0007](0007-generation.md) §2 |
| SearchStrategy 加难选择 | `select(scored, mix, rng): ScoredOperation \| null` | `search_strategy` | `priority`（默认）、`weighted` | 配置 `search` | [B2-0007](0007-generation.md) §4 |
| UnreachablePolicy 不可达策略 | 策略模板：`apply(input, {}): Emit \| Fail`（§3.2） | `unreachable_policy` | `nearest`（默认） | 配置 `unreachable` | 本篇 §3.2 |

骨架自己的代码（不登记、不可由配置换）：

| 节点 | 做法 | 参数 | 所在篇 |
| --- | --- | --- | --- |
| 硬约束 Constraint（内部接口） | `blind_max`、`dock_slack_min`、`mechanisms` 三个实现，按固定顺序全部求值、不短路，`UNKNOWN` 优先于 `FAIL` | 规格 `structure` | [B2-0008](0008-metrics-and-specs.md) §3.1 |
| 操作集 | O1–O4，顺序固定；配比先验 `OP_MIX`、O4 步长恒为 1 | 内部超参数 | [B2-0007](0007-generation.md) §3–§4 |
| 停止规则 | 偏难、到达、耐心、评估上限、换起点与交出 | 配置 `stop`（`evaluations`、`patience`），z 为内部超参数 | [B2-0007](0007-generation.md) §6 |
| 挑选规则 | 每波精测、补测、早停、排序（§3.1） | 无 | 本篇 §3.1 |
| 颜色合并 | 固定的 `mergeToN`（色差 × 边界惩罚） | 规格 `structure.colors` | [B2-0005](0005-artwork-data.md) §4.1 |

- **骨架节点以后要换**：先按第 ② 级把它提升为组件（写接口、建登记表、补合格测试，现行做法作为第一个实现登记），再登记第二种实现。
- **骨架版本**：组件版本按 ADR-0027 §9 的规则；骨架整体记一个版本 `SKELETON_VERSION`，规则相同：操作集（顺序、`OP_MIX`、步长）、约束的组合语义、停止规则、挑选规则任一处输出变化即 +1。难度模型另有「模型名 = 尺子身份」的规则（[B2-0008](0008-metrics-and-specs.md) §7.3）。
- **版本记在哪里**：生效配置、报告与黄金输出测试（[B2-0014](0014-testsets-benchmark-calibration.md) §1.1：期望摘要按「组件名 → 版本」存，改了输出而版本没加即失败）；子 Job 入口不核对。
- **合格测试**：每类组件一组统一的合格测试（conformance），新实现全部通过才能登记（[B2-0014](0014-testsets-benchmark-calibration.md) §1.1）。
- **新增一个实现** = 写一个实现文件 + 登记一行 + 通过该类合格测试；不改骨架、不改别的组件。需要成为默认的，按 §3.4 走。

#### 3.1 挑选规则（骨架）

- 每波精测：本波已确认到达目标点（加测 L = 0）的候选全部精测；本波一个都没到、且累计合格精测数 < `count` 时，再精测本波快测损失最小的一个。
- 波末合格精测命中数 ≥ `count` 即早停；候选用完仍不够，按快测损失从小到大补测，直到够数或无可补测候选。
- 命中由骨架按难度模型 `tiers[difficulty.tier]`（规格所选的难度区间） 判：精测胜率（未舍入）落在闭区间内。
- **可挑**（Q10-5，用户 2026-12-02「按建议」）：构造成功、构造时不违反硬约束、精测 `SOLVED`（有读数）且精测复核通过。没精测或精测没有读数（`UNSOLVABLE`、`BUDGET_EXHAUSTED`）的候选既判不了命中、也复核不了约束，一律不可挑；可挑的不足 `count` 个时只产出可挑的那些。
- 排序键 (命中, 到目标点的精测损失, 候选序号)。
- 没有可挑的候选：没有构造成功的，按构造失败的原因报（全部是基础关读数说不清报 `BEAD_BUS2_READINGS_UNKNOWN`，否则 `BEAD_BUS2_BASE_UNBUILDABLE`）；有构造成功的，全部只因精测没有读数才不可挑时报 `BEAD_BUS2_READINGS_UNKNOWN`，否则报 `BEAD_BUS2_CONSTRAINT_UNMET`，`detail` 逐个候选写违反了哪条约束或精测为什么没有读数。
- 骨架版本 2：挑选规则改为上面的「可挑」（版本 1 让精测没有读数的候选排在有读数的之后参与挑选）。重构对照的 31 例精测全部 `SOLVED`，这次改动不改变其中任何一例的结果。

#### 3.2 UnreachablePolicy（不可达策略，R19）

难度模型胜率没有事前判据（[B2-0008](0008-metrics-and-specs.md) §3），准入不判不可达；不可达只在精测后体现为「全部候选都没命中」，这时 fallback 步才调用策略。`ceiling_dock` 只进报告。

```ts
// 策略模板的项（ADR-0027 §9）：骨架经 UNREACHABLE_POLICIES.get(name).run(input, {}) 调用，每次校验交付
interface UnreachablePolicy {
  readonly key: string;                 // 'nearest'
  readonly version: number;
  readonly title: string;
  apply(input: {
    model: { name: string; title: string };
    target: number; tolerance: number; interval: readonly [number, number];
    nearest: number;                    // 排第一的候选的精测胜率（只有精测有读数的候选可挑）
  }, ctx: {}): { action: "emit"; note: string } | { action: "fail"; code: string; detail: string };
}
```

| 策略 | 做法 | 结果与报告 |
| --- | --- | --- |
| `nearest`（首版、默认） | 跑满全部候选（不截断），按挑选规则的排序落件 | 根成功，`spec_hit = false`。说明文案用难度模型的中文名称呼胜率（不写死某个玩家），展示精测偏离区间的方向或说明读数缺失 |

以后需要「拒绝落件」或「改按画作达得到的档位落件」时，按新增组件的流程实现、测试、登记；失败类策略届时新增对应错误码。

#### 3.3 三级切换

| 层级 | 做法 | 例子 | 何时用 | 频率 |
| --- | --- | --- | --- | --- |
| ① 调参数 | 同一个组件或骨架，配置里改数值 | 快测 64 → 32 局、耐心 15 → 20、评估上限 300 → 200 | 调优、提速 | 常用 |
| ② 换组件 | 配置里换组件名（或规格里换难度模型名）；骨架节点要换时先提升为组件 | 排布 `peel_round_robin` → `peel_cluster`；加难选择 `priority` → `weighted`；难度模型 `l2` → `l3` | 换算法、换尺子 | 偶尔 |
| ③ 换流程 | 登记一种新的出关骨架 | 不再「构造最易关 + 加难」，改为求解器反向生成 | 生成范式整体改变 | 很少 |

**能用 ① 就不用 ②，能用 ② 就不用 ③。** 骨架越稳定，排查与对比越容易。模拟玩家的参数（前瞻深度、随机程度、空车位权重）属于难度模型的定义：改它就是换尺子，走 ②（新模型名），不是 ①。第 ③ 级要先写 ADR 并经用户确认。

#### 3.4 改默认值

改任一槽位的默认组件或默认参数（含难度模型的默认局数与骨架的内部超参数），先在开发集上配对对照、再在冻结测试集上验收（[B2-0014](0014-testsets-benchmark-calibration.md) §2），写成 RS 报告，经用户确认后再改代码。只新增组件、不改默认，不需要 RS 报告。没有数据支撑、长期不用的组件删除（登记表只留有用的）。

### 4. 配置

配置是 `level_make` 的可选参数 `config`，写「怎么做」；规格写「要什么」（[B2-0008](0008-metrics-and-specs.md) §3）。二者分开：规格由产品决定、进 `spec_digest`；配置由调优决定、只进报告。

```json
{
  "layout": { "name": "peel_round_robin" },
  "search": { "name": "priority" },
  "unreachable": { "name": "nearest" },
  "stop": { "evaluations": 300, "patience": 15 },
  "games": { "quick": 64, "extra": 192 }
}
```

| 槽位 | 字段 | 默认 | 取值 |
| --- | --- | --- | --- |
| `layout` | `name`（必填） | `peel_round_robin` | `LAYOUTS` 已登记名；首版各排布无参数 |
| `search` | `name`（必填） | `priority` | `SEARCH_STRATEGIES` 已登记名 |
| `unreachable` | `name`（必填） | `nearest` | `UNREACHABLE_POLICIES` 已登记名 |
| `stop` | `evaluations`、`patience`（各自可省） | 评估上限取难度模型 `quickPlan(size)`（`l2`：300，38×52 为 200）；耐心 15 | `evaluations` 1–600，`patience` 1–100 |
| `games` | `quick`、`extra`（各自可省） | 取难度模型 `quickPlan(size)`（`l2`：64、192） | `quick` 2–256，`extra` 2–512 |

- **形状**：`config` 与每个槽位都可整体省略，省略即默认。组件槽（`layout`、`search`、`unreachable`）一旦写出，`name` 必填，没有「只写参数、隐含默认名」的写法；槽内是按 `name` 区分的严格对象（Job 合同从登记表生成）。参数组（`stop`、`games`）没有 `name`，字段各自可省。多写、写错字段或未登记的名在受理时报 `VALIDATION_FAILED`。
- **序贯快测**：是否序贯由难度模型 `quickPlan(size)` 给（`l2`：38×52 先 32 局、不显著再补到 64，其余尺寸固定局数）。配置覆盖 `quick` 后序贯规则照旧：序贯时先跑 `firstChunk = max(2, ⌊quick ÷ 2⌋)` 局。
- **不在配置里的**：难度模型的选择（规格 `difficulty.model`）、精测局数、容差 ε、尺度 s 与玩家参数（尺子的定义，[B2-0008](0008-metrics-and-specs.md) §7）；硬约束（规格 `structure`）；操作集、停止规则与挑选规则的做法（骨架）；颜色合并（固定）；`candidates`、`count`、`seed`（根 Job 参数）。
- **内部超参数**：节点预算（快测 2 万、复核 20 万）、噪声带 z = 2、配比先验、提前判负开关是骨架常量，不进配置合同，但写进生效配置与报告。单元测试在 shared 层直接给加难与精测函数注入覆盖值，不经子 Job 参数。
- **生效配置（admit 冻结）**：把规格与配置解析为完整值，例如：

```json
{
  "skeleton": {
    "version": 1,
    "mix": { "O1": 3, "O2": 2, "O3": 2, "O4": 1 },
    "z": 2,
    "budgets": { "quick_nodes": 20000, "verify_nodes": 200000 }
  },
  "difficulty_model": {
    "name": "l2", "version": 1,
    "player": { "depth": 2, "temperature": 0.5, "free_dock_weight": 1 },
    "tier": "regular", "interval": [0.5, 0.75], "tolerance": 0.05, "scale": 0.1,
    "games": { "quick": 64, "extra": 192, "precise": 512, "sequential": false }
  },
  "constraints": { "blind_max": 1, "dock_slack_min": 1, "mechanisms": null },
  "layout": { "name": "peel_round_robin", "version": 1 },
  "search": { "name": "priority", "version": 1 },
  "unreachable": { "name": "nearest", "version": 1 },
  "stop": { "evaluations": 300, "patience": 15 }
}
```

- **复现**：同画作 + 同规格 + 同生效配置 + 同种子 + 同代码 → 逐字节相同的关卡与报告；线程数与调度不影响结果。
- **报告**：生效配置在报告 ⑦ 出件节（§5）。

### 5. 报告（`ReportDocument`）

报告讲清「这一关是怎么一步步做出来的」（用户 2026-12-03：「报告的价值不在于高低吧，应该把出关链路描述清楚，顺着出关链路来吧」；「按建议」）。最前面一节是结论，其余各节按出关链路的顺序排，一节对应一步。报告的结论常显，①–⑦ 是顶层收起的节、`summary` 写这一步的结果（ADR-0023 §2，用户 2026-12-04「按建议」）——在件详情里每步一行、原地展开，在报告整页里全部展开；每一步先「输入、做法」，再直接标注的图；**能用图讲清楚的只给图，不再附同数据的表和文字**（用户 2026-12-04「能用 echarts 讲清楚的,就省略表格和文字」「按建议」），验收判定、逐步明细、生效配置这类查值内容才用表；查值明细（全部准入参数、底稿参数、逐步明细、其他读数、候选计数与搜索过程、其他工作量、生效配置）在步里再收起。同一组数据尽量不重复（图和表二选一，图看趋势与对比、表查值；结论里有的、属性里有的不在步里重复；用户 2026-12-04：不做硬性要求）。界面不出现内部 id（组件登记名、模型版本号），只在收起的生效配置里写。某一步没有发生时写明原因（如「本规格不放机制」「只有 1 个候选，不挑选」），不省略该节。图只放在能帮助理解该步的位置（平台 `CHART` 块，[ADR-0023](../../../../docs/adr/0023-products-attributes-grades.md) §2），每张图带一句结论。起点与候选在数据里从 0 编号，报告的文字、表与图一律从 1 数（「第 1 个起点」「候选 1」），列与队中位置同样从 1 数；百分比保留一位小数并在括号里写胜局 / 局数；结论的验收行在一位小数会与难度区间端点混淆时（如 49.96% 判偏难却显示成 50%）才多保留几位，直到能分清；损失值保留两位小数。

| 节 | 内容 | 图 |
| --- | --- | --- |
| 结论 | 标题合并规格、机制密度与结论（如「hard · 重机制 · 命中」）；「要求、成品精测、判定」表：难度一行写难度模型的中文名、难度区间与区间值，用未舍入的精测比例比较闭区间，偏易或偏难按区间边界判断；已启用的车位余量与精测、盲发上限与沿见证的盲发步数并列，未启用显示「不约束」；读数缺失显示「无法确认」。读法（快测 / 加测 / 精测各多少局、各管什么）放在 ④，那里第一次用到这些词 | —（只有一个点的子弹图与验收表重复，不画） |
| ① 准入 | 输入与做法；收起一层：全部准入参数与画作特征（规格摘要、种子、候选上限、目标产出数、取 N 的区间、Smax、车队辆数与列数和座位范围、剥层层数、依赖环数、`ceiling_dock` 估计）与保真分口径。规格、机制密度、尺寸在关键属性条里，不重复 | 有被遮挡的颜色时柱图：每色遮挡度，完全被遮挡的高亮，车数在悬停；有合并时折线：每并掉一色后的逐格保真分（第 0 次 100%），并掉哪色、色差与改色格数在悬停 |
| ② 底稿 | 输入与做法；一句底稿性质（必然有解、沿见证盲发几步）；收起一层：候选与排序名次、候选子流种子、排布。起点数、交出哪个、交出起点的快测胜率在结果行，各起点在 ④ 的图 | — |
| ③ 摆机制 | 机制密度 → 名额区间 → 抽到的名额（输入与做法）；有摆不上的机制时逐条写原因。无机制规格写「本规格不放机制」 | 分组柱图：四种机制各分到（灰）与摆上的个数；落位散点：横轴列（`CATEGORY`），纵轴离队首第几辆，按机制种类分序列（双车两辆都画，点旁直接标机制名，载车与参数——冰冻窗口、隧道长度、双车同伴——在悬停），标注线标开局可见的前两排；结论写可见排里有几辆 |
| ④ 加难 | 读法一行（快测 / 加测 / 精测各多少局、各管什么，难度模型是什么样的玩家）；见证来源一行（修补重放几步、求解器给出几步）；逐步明细（收起，含撤回的步与原因）。评估、接受、撤回、加测次数在结果行 | 折线：横轴评估序号、纵轴胜率；目标区间带；接受的步连线（换起点处 `y = null` 断开，每段末点悬停写该起点的结局），起点不超过 8 个时每个起点的开始各一条竖线（标「起点 n」，交出的标「交出：起点 n」），更多时只标交出的起点；加测结果单独一个点序列（决定交不交出看加测）；撤回且有快测读数的步按原因分 `MUTED` 序列；点数 ≤ 评估次数 ≤ 600（`stop.evaluations` 上限），在 2000 以内。柱图：各起点的底稿快测胜率，按结局分色、交出的高亮，叠难度区间带（没跑快测的起点不画，结论写明）。有撤回时柱图：撤回按原因计数 |
| ⑤ 精测 | 精测局数；「其他读数」（收起）只放图与结论里没有的：每步失误率、错误成本（致命率、陷阱深度）、结构（关键步数、决策点数）、深测项（未深测时写明）、车位余量的单点证明（结论里无法给出最少车位时）；胜率与车位余量见图与结论，规模见属性 | 柱状：不同水平玩家的胜率，从弱到强（随机 → 可见贪心 → L1 → L2，深测时加 L3），柱顶标值，L2 柱名注明「档位依据」，叠 L2 的难度区间带；未知读数不画、在结论写明 |
| ⑥ 挑选 | 输入与做法；没有精测读数的候选逐个写原因；选中理由、停止原因与不可达策略说明（只有 1 个候选时写「不挑选」）；收起一层：候选计数（上限、已尝试、返回精测、可用、目标产出、选中）与「搜索过程」窄表（构造结果只在有失败时出列、起点数、评估、撤回合计、快测与加测） | 有 2 个以上候选有精测读数时柱图：各候选的精测胜率，叠难度区间带，本件高亮、违反约束或未参加排序的置灰；快测胜率、精测损失、名次与是否命中在悬停 |
| ⑦ 出件 | 输入与做法；收起一层：其他工作量（评估次数、加测次数、求解节点、车位余量判定）与生效配置（「类别｜项目｜值」区分组件、任务参数、内部超参数与本次派生，类别列用彩色标签，区分「本次指定」与「默认」）。成品的车数、步数等见属性与本节标题 | 柱图：全部候选合计的快测、加测、精测局数 |

- **不写耗时**：报告必须可复现（同输入同代码逐字节相同，§4），耗时随机器负载变化，写进报告就破坏复现；用时看 Job 详情（各步骤与子 Job 的开始、结束时间）。报告写确定的工作量（评估次数、局数、求解节点），说明「为什么慢」。
- **补传的数据**：子 Job 结果补上撤回的步（紧凑记录：评估序号、操作、原因、有快测读数时的胜局数）、各起点结局、机制摆放明细（分到、摆上、摆不上的原因、载车与参数）与求解节点数；都是确定值，只影响珠车 2。体积：每候选撤回记录 ≤ 600 条，64 个候选合计在数百 KB 内；补一条测试断言 600 次评估的子 Job 结果体积上限。
- 被硬约束排除的候选在 ⑥ 的候选表或失败 Job 详情中查看。属性只登记难度模型（`difficulty_model`、`difficulty_model_version`）与排布（`layout`），其余只在报告。

### 6. 重试、取消与失败

沿用 v1：子 Job 抛错或超时 → 根 `JOB_CHILD_FAILED`（`detail` 为 callKey），人工重试只重跑失败的那个候选子 Job，复用已成功子 Job，结果与一次跑完相同（R35）；根截止 `JOB_TIMEOUT` 可续跑；取消只能取消根；改了游戏代码 `JOB_BASIS_CHANGED`。不声明自动重试（计算确定）。子 Job 参数带齐网格、车队、生效规格与生效配置，不读来源件。

### 7. 预算与超时

| 项 | 值 |
| --- | --- |
| 每关候选数 `candidates` | 默认 1（R46），上限 64（R35：每个候选一个 `level_build` 子 Job） |
| 每波 | 8 个候选（即 8 个 `level_build` 子 Job；常量，与线程数无关地在波边界判停） |
| 每候选评估次数 | 配置 `stop.evaluations`，默认 38×52 200 次，其余尺寸 300 次（[B2-0007](0007-generation.md) §6） |
| 每批条数 | ≤ 8 |
| 超时 | 根 60 分钟；`level_build` 30 分钟；`level_measure` 30 分钟（深测） |

超时公式：单个子 Job 超时 ≥ 单候选最坏 CPU × 余量（不再乘以波次）；根超时 ≥ 批量条数 × 单关最坏 CPU ÷ 线程数。超时只防挂死，不是耗时目标（耗时门槛见 [B2-0014](0014-testsets-benchmark-calibration.md) §4）。

- `level_build`：30 分钟。超时只防挂死，不能先于「需要调优」的界线截断正常计算：用户裁定现阶段不设耗时上限，单关超过 30 分钟才考虑调优（[R52](../README.md#裁定记录)），所以候选超时取同一个 30 分钟。实测远在其内：B2-0014 §4 校准（2026-12-03，空闲机器，结算核心优化后）按尺寸最大单候选 CPU 17×18 0.2 s、24×28 2.5 s、30×32 7.8 s、38×42 14.1 s、38×52 39.4 s；冻结样本最慢一关 55.5 s；开发库 `level_build` 运行最长 143 s（墙钟、有排队争抢）。
- `level_measure`：默认精测单候选 ≤ 30 s（M8 实测），但深测（L3、L3ᶠ，[B2-0008](0008-metrics-and-specs.md) §4.1）在 38×52 估计 3–30 分钟，按深测保留 30 分钟。
- 根 60 分钟：64 候选 × 162 s ÷ 线程数（默认 `compute_threads` 2 时约 86 分钟）——默认 1 候选时远在其内；候选数调到几十个时按此式加线程或分批，根截止 `JOB_TIMEOUT` 可续跑（§6）。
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
| 首版把硬约束、操作集、停止规则、挑选规则也做成登记组件 | 它们只有一种实现，登记表、版本与合格测试的成本大于收益；需要第二种时按第 ② 级提升 |

## 后果与风险

- 规格是内联对象，Job 参数区会显示一段 JSON；预设让常用规格一键选中。配置同样是 JSON，表单按登记表生成各槽位的选项。
- 每个组件与骨架各多一个版本号，组件另有一组合格测试；改输出忘记加版本由黄金输出测试兜住。
- 吞吐（批量时子 Job 排队）属 Job 链路，开发库实测排队主导出关耗时，由 M7 处理。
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

代码：`src/server/make/`（`admit.ts` 准入、`config.ts` 生效配置、`unreachable.ts` 不可达策略、`children.ts` 两种子 Job 的执行体、`pick.ts` 精测选择与挑选、`report.ts` 报告、`run.ts` 编排根），Job 合同在 `src/server/job-schemas.ts`，声明在 `module.ts`。登记表：`src/shared/registry.ts`（统一形态与 `SKELETON_VERSION`）、`src/shared/difficulty/`（`DIFFICULTY_MODELS`）、`src/shared/layouts/registry.ts`（`LAYOUTS`）、`src/shared/harden/search.ts`（`SEARCH_STRATEGIES`）、`src/server/make/unreachable.ts`（`UNREACHABLE_POLICIES`）；骨架的硬约束在 `src/shared/harden/constraints.ts`。

- **Job 树**：`level_make`（run）→ step `admit` → 子 Job `build:<i>`（`level_build`，exec，INTERNAL，`jobs.compute`，必需）× 候选数，按波提交 → 子 Job `measure:<i>`（`level_measure`，同上）→ step `pick` → step `fallback` → step `emit`（落件：读回自检、属性、报告；step 结果可 JSON，字节在 step 外转换）。`levels_make`（BATCH）每条一个 `level_make`。
- **每波并发**：每波至多 8 个 `level_build`（`WAVE_SIZE = 8`；最后一波按剩余候选数），一波全部提交后一起等；同一波的子 Job 在 `jobs.compute` 上按线程池并行，每个子 Job 只跑一个 `ctx.compute` 任务。波边界判停，结果与线程数无关。
- **候选失败与重试**：构造失败（`BASE_UNBUILDABLE`、`READINGS_UNKNOWN`）是候选级结果，子 Job 照常成功、进候选表；子 Job 抛错或超时 → 引擎以 `JOB_CHILD_FAILED` 结束本次尝试（`detail` 为调用键）。人工重试时根 Job 从 `admit` 检查点重放，按调用键 `build:<i>` / `measure:<i>` 复用已成功的子 Job（参数只由画作、规格、配置与根种子决定，哈希一致），只重跑失败的那个；不声明自动重试（计算确定）。
- **子 Job 参数**：`level_build` 带候选序号、预设尺寸、生效规格、生效配置（难度模型只有 `{ name, version, quick, extra }`）、目标点、合并后网格、车队、候选子流种子（`STREAMS.candidate(root, i)`，十进制字符串）；`level_measure` 带网格、各列、见证、候选子流种子、规格要求的余量阈值、难度模型 `{ name, version }`，以及可选的 `deep`（默认关；开时另算 L3 与 L3ᶠ，出关不用）。`level_build` 的结果只留被接受的加难步（每步带快测胜局数、局数、之后的可靠损失与加测胜率）与按原因的撤回计数。
- **种子**：根种子 = 参数 `seed` 或 `ctx.seed()`（32 位），写进属性 `seed` 与报告；关卡原件的 `level_seed` 取该候选的子流种子。
- **失败码**：规格不合法（含难度模型未登记、档位不在模型里、机制密度或权重越界、规格已带机制又叠加 `mechanisms`）→ `BEAD_BUS2_SPEC_INVALID`；画作不是预设尺寸、原件颜色数不在预设区间、或取 N 的交集为空 → `BEAD_BUS2_ARTWORK_NOT_ADMITTED`；全部候选构造失败 → `BEAD_BUS2_BASE_UNBUILDABLE`（`detail` 逐个候选写原因；候选结果码含机制摆不足的 `MECHANISM_SHORT` 与冰冻教学遇到车队没有单车颜色的 `TEACH_INFEASIBLE`，不另设错误码）；全部候选都是「基础关约束判定说不清」（`READINGS_UNKNOWN`）→ `BEAD_BUS2_READINGS_UNKNOWN`（`detail` 逐个候选写哪条约束、在哪个车位数 D*、用完多少节点预算；同参数重试结果相同，故不可重试）；两种混在一起仍报 `BEAD_BUS2_BASE_UNBUILDABLE`；构造成功的候选全部违反硬约束 → `BEAD_BUS2_CONSTRAINT_UNMET`；读回自检不过 → `PRODUCTION_OUTPUT_INVALID`。都不可重试。
- **落件约定**：精测读数可选，未知时缺省。模拟类属性只在精测 `SOLVED` 时写。关卡标题长度上限为 80。`spec` 接受预设名或内联对象，形状错误在受理时拒绝，语义错误在 `admit` 报 `BEAD_BUS2_SPEC_INVALID`。关卡报告的 `ceiling_dock` 按合并到 N 后的网格和规格 Smax 估计，画作属性的 `ceiling_dock` 按画作原件和预设默认 Smax 估计。
