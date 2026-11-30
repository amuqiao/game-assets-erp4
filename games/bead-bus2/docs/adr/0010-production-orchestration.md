# B2-0010：生产编排

- 状态：草稿 v2（P1 已实现，见文末「实施记录（P1）」；Job 执行形态按 R35，生图张数按 R36，不可达策略按 R19，取 N 与合并按 R28–R30、R44；P1.5 新增 `BEAD_BUS2_READINGS_UNKNOWN`，精测复核按 R41；P1.6 按 L2 胜率目标出关已实现）
- 日期：2026-11-30

## 结论

出关 = ORCHESTRATED 产件根 Job `bead_bus2.level_make(artwork, spec, seed?, candidates, count)`：**按规格 + 种子生产**，参数里不再有关序、曲线行或目标档位。根 Job 只做轻量确定的步骤（准入：读画作、由根种子抽 N 与各指标目标点（R30、R32）、算特征与车队、对照规格上限；挑选；落件），CPU 重活放在两种叶子子 Job：`bead_bus2.level_build`（一个候选的构造 + 受控加难 + 快档读数）与 `bead_bus2.level_measure`（一个候选的精测），都在 `jobs.compute` 队列，每个子 Job 同一时刻最多一个 compute 任务。**一候选一子 Job**（R35），重跑粒度即候选，Job 树里每个候选可见。按波推进、波边界判停；结果只由参数与种子决定。命中不了规格照样产出损失最小的可解关，`spec_hit = false`。档位不在这里出现。

## 背景

- 用户：生产与分配解耦；按规格（指标）+ 种子生产；曲线只存在于分配，不进生产。
- v1 编排（`src/server/make/`、`src/server/search/`）的骨架已验证：波、子 Job、精测、挑选、报告、批量显式种子、`jobs.compute`；重试复用已成功子 Job、确定性与线程数无关。v2 保留骨架，换掉「关序 → 曲线行 → 档位」与生成算法。
- 平台：`target_grade` 是平台保留键，批量 `select: MATCHED` 以它为准（[ADR-0025](../../../../docs/adr/0025-production-batch-preference.md)）；`ctx.seed()` 是 Job id 哈希；子 Job 按 `(parent, callKey)` 唯一、复用前核对参数哈希（[ADR-0015](../../../../docs/adr/0015-job-tree-retry-cancel.md)）。

## 决定

### 1. Job 类型与执行形态（R35）

形态依据平台 ADR-0014，用语统一为四个词：**exec**（LEAF，`execute`，整段一步、可安全重跑，不能派子 Job）；**run**（ORCHESTRATED，`run`，DBOS workflow）；**step**（run 内部的检查点 `ctx.step`，不是 Job，不能单独重试）；**子 Job**（run 用 `ctx.submitChild` 提交的 exec 或 run，有自己的状态、可单独重试、在 Job 树可见，run 子 Job 可继续嵌套）。划分原则：需要单独重跑、单独看进度或要并行的环节，拆成子 Job 由 `run` 编排；纯计算、无副作用、整段重跑代价可接受的放在 LEAF。

| 类型 | 形态 | 队列 | 说明 |
| --- | --- | --- | --- |
| `bead_bus2.theme_record` | PRODUCTION · LEAF，免费 | 默认 | 一次写入（[B2-0005](0005-artwork-data.md) §1） |
| `bead_bus2.art_generate` | PRODUCTION · ORCHESTRATED，`paid` | 编排 | 参数 `theme`、`size`、`candidates`（生图张数 1–4，默认 1（R46），R36）；子 Job：每张一个可选的 `images.generate`（付费，台账只买一次）；步骤：规整、挑选、落件；`candidates = 1` 时不挑、准入不过即失败；画作只存原件（R28） |
| `bead_bus2.art_select` | PRODUCTION · LEAF，免费 | 默认 | 凭证据重选，不新增生图 |
| `bead_bus2.art_import`（P3 新增） | PRODUCTION · LEAF，免费 | 默认 | 原图 → 同一管线 → 画作件（[B2-0005](0005-artwork-data.md) §3） |
| `bead_bus2.level_make` | PRODUCTION · ORCHESTRATED，免费 | 编排 | 根；步骤：① 准入（取 N、合并、抽目标点、特征、车队）设检查点 → ② 每个候选一个 `level_build` 子 Job → ③ 命中或快档靠前的候选各一个 `level_measure` 子 Job → ④ 挑选（纯函数步骤）→ ⑤ 落件；产出 1–3 件关卡 |
| `bead_bus2.level_build` | PLAIN · LEAF，`INTERNAL` | `jobs.compute` | 一个候选：排布策略 → 加难 → 快档读数；纯计算，崩溃整段重跑结果一致 |
| `bead_bus2.level_measure` | PLAIN · LEAF，`INTERNAL` | `jobs.compute` | 一个候选的精测 |
| `bead_bus2.levels_make` | PRODUCTION · ORCHESTRATED（BATCH），`select: ALL` | `production.batch` | 每条一个 `level_make` 子 Job；每批 ≤ 8 条；有条目失败则批量失败，重试时已成功条目不重跑 |

- `level_make` 的单个候选失败或超时，只重跑那一个子 Job（§3）；Job 树里每个候选可见。
- `art_generate` 的生图子 Job 失败时，只重跑失败的那张，已买的不重买。

`level_make` 参数：

| 参数 | 说明 |
| --- | --- |
| `artwork` | 画作件 |
| `spec` | 规格对象（[B2-0008](0008-metrics-and-specs.md) §3），zod 严格校验；游戏用预设（[ADR-0025](../../../../docs/adr/0025-production-batch-preference.md) §4）提供标准规格，表单里选预设即填好 |
| `seed` | 可选；不填取 `ctx.seed()`；实际种子写进属性与报告 |
| `candidates` | 候选数，1–64，默认 1（R46）；每个候选一个 `level_build` 子 Job；全部候选朝同一目标点爬（R32） |
| `count` | 1–3，默认 1，且 ≤ `candidates` |
| `on_unreachable` | 可选，覆盖规格里的策略（`nearest` / `reject` / `downgrade`） |

`levels_make` 参数：`entries: [{ artwork, spec, seed? }]`（1–8 条）、`seed`（必填）、`candidates`、`count`；`plan` 为每条写显式种子（条目自带优先，否则批量种子流第 i 个输出），重新提交得到同样关卡。一批可以混合不同画作与规格。

### 2. 步骤

```text
① admit（根，毫秒级；完成后设检查点，之后的步骤失败不重算准入）
② for wave w = 0, 1, …（每波至多 8 个候选，即 8 个 level_build 子 Job；最后一波按剩余候选数）:
     submitChild("build:<i>", level_build) × 8 → awaitChildren
     本波快档命中（损失 0）的候选，加上快档损失最靠前的候选 → submitChild("measure:<i>", level_measure) → awaitChildren
     精测命中数 ≥ count，或候选用完 → 结束
   候选用完仍不够：按快档损失从小到大补测，补到 count 个有精测读数的候选
③ pick（根，纯函数）
④ 落件（items[] + 报告）
```

| 步 | 输入 → 输出 | 失败 |
| --- | --- | --- |
| ① 准入 | 画作 PNG + 规格 → 取 N：规格没写颜色区间时 N = 原件颜色数、不合并（R44）；写了才由根种子在「规格颜色区间 ∩ [尺寸下限, 画作实际颜色数]」内取（R30）→ 按 B2-0005 §4.1 合并到 N（现算，明细进报告，R28）→ 网格、预设尺寸、特征（[B2-0006](0006-artwork-features.md)）、车队（[B2-0007](0007-generation.md) §1）、规格解析结果（Smax 取默认值后的最终值；列数按尺寸固定）、上限对照与策略决定 | 规格不合法 → `BEAD_BUS2_SPEC_INVALID`；画作不是预设尺寸、颜色数不在该预设区间，或画作实际颜色数低于规格颜色区间下限（只能往下合并，R28）→ `BEAD_BUS2_ARTWORK_NOT_ADMITTED`（不可重试，`detail` 逐条：「画作 5 色，规格要求至少 6 色」）；`reject` 策略触发 → `BEAD_BUS2_SPEC_UNREACHABLE`（不可重试） |
| ② 构造与加难（build） | 网格 + 车队 + 规格 + 候选子流（[B2-0007](0007-generation.md) §7 `cand:<i>`）→ 一个候选：关卡、见证、快档与加测的 L2 胜率、可靠损失与方向、评估次数、撤回与起点结束的原因计数、策略缓存与车位余量判定统计、违反硬约束与否 | 构造失败记 `BASE_UNBUILDABLE`、基础关的车位余量判定说不清记 `READINGS_UNKNOWN`（都是候选级，不使 Job 失败；读数说不清时立即交出该候选，不再换起点空跑，[B2-0007](0007-generation.md) §6）；抛错即子 Job 失败 |
| ② 精测（measure） | 一个候选 → 精测读数（[B2-0008](0008-metrics-and-specs.md) §4） | 见证重放不赢即抛错（上游缺陷） |
| ③ 挑选 | 全部候选（剔除「违反硬约束」者：构造时违反，或精测复核 `blind_max` / `dock_slack_min` 违反或未知，R41；精测违反的不算「有精测读数」，照常补测别的候选）→ 前 `count` 名；若无合格者且全部候选都违反硬约束 → 根失败 | 排序键 (命中, 有精测读数, 到目标点的损失, 候选序号)；只有精测能命中；全部违反硬约束 → `BEAD_BUS2_CONSTRAINT_UNMET`（不可重试，`detail` 写哪条约束，如「机制数量下限 freeze ≥ 1 摆不齐」或「盲发 3 > blind_max 0」） |
| ④ 落件 | 选中候选 → 关卡件（原件 + 属性 + 报告） | 读回自检不过 → `PRODUCTION_OUTPUT_INVALID` |

- **不可达策略（R19，策略模式）**：规格目标 L2 胜率没有事前判据（[B2-0008](0008-metrics-and-specs.md) §3），准入不判不可达；不可达只在精测后体现为「全部候选都没命中」，按 `on_unreachable` 处理。`ceiling_dock` 只进报告。

  | 策略 | 做法 | 结果与报告 |
  | --- | --- | --- |
  | `nearest`（默认，首版） | 跑满全部候选（不截断），按损失挑最近的候选精测后落件 | 根成功，`spec_hit = false`；报告「目标」块写「L2 胜率目标点 t，最近候选精测 p̂，偏易 / 偏难」 |
  | `reject`（预留） | 全部候选未命中时不落件 | 根失败 `BEAD_BUS2_SPEC_UNREACHABLE`，`detail`：「L2 胜率目标点 t，最近候选 p̂；请换画作或换规格」 |
  | `downgrade`（预留） | 生效规格 = 把目标点移到最近候选的精测值所在的预设区间 | `spec_hit` 按生效规格判；属性 `spec_downgraded = true`；报告列出原规格与生效规格 |

  - 代码形态：`src/server/make/unreachable.ts` 里一个策略接口 `decide({ 目标点, 容差, 区间, 最近候选的精测 p̂ }) → { action: "emit", note } | { action: "fail", code, detail }`，三种实现按名登记，只在挑选后「全部候选都没命中」时调用；新增策略只加一个实现，不改编排步骤。首版只实现并测试 `nearest`，另两种先登记为「未实现」，选中即 `BEAD_BUS2_SPEC_INVALID`（明确报错，不静默回退）。
- 所有候选都构造失败 → 根失败 `BEAD_BUS2_BASE_UNBUILDABLE`（不可重试）；所有候选的基础关约束判定都说不清 → `BEAD_BUS2_READINGS_UNKNOWN`（不可重试）；全部候选都违反硬约束 → 根失败 `BEAD_BUS2_CONSTRAINT_UNMET`（不可重试）；有可解且合格的候选但都不命中 → 根成功、`spec_hit = false`。
- 错误码：本篇新增 `BEAD_BUS2_CONSTRAINT_UNMET`（根失败，不可重试），与其他出关错误码一并在 [B2-0007](0007-generation.md) §2、§6 与 [B2-0008](0008-metrics-and-specs.md) §3 所列处登记。

### 3. 重试、取消与失败

沿用 v1：子 Job 抛错或超时 → 根 `JOB_CHILD_FAILED`（`detail` 为 callKey），人工重试只重跑失败的那个候选子 Job，复用已成功子 Job，结果与一次跑完相同（R35）；根截止 `JOB_TIMEOUT` 可续跑；取消只能取消根；改了游戏代码 `JOB_BASIS_CHANGED`。不声明自动重试（计算确定）。子 Job 参数带齐网格、车队与规格，不读来源件。

### 4. 预算与超时（暂定）

| 项 | 值 |
| --- | --- |
| 每关候选数 `candidates` | 默认 1（R46），上限 64（R35：每个候选一个 `level_build` 子 Job） |
| 每波 | 8 个候选（即 8 个 `level_build` 子 Job；常量，与线程数无关地在波边界判停） |
| 每候选评估次数 | ≤ 300（[B2-0007](0007-generation.md) §6） |
| 每批条数 | ≤ 8 |
| 超时 | 根 60 分钟；每个 `level_build`、`level_measure` 子 Job 各 30 分钟（大尺寸以基准修订） |

超时公式：单个子 Job 超时 ≥ 单候选最坏 CPU（不再乘以波次）；根超时 ≥ 批量条数 × 单关最坏 CPU ÷ 线程数。大尺寸的单次评估成本未知，基准后重算。
子 Job 数增多（每关 8–64 个 `level_build` 子 Job）：受理开销若大于单候选计算量，需基准后重新定粒度（一候选一子 Job 的前提，记入风险）。

### 5. 报告（`ReportDocument`）

| 块 | 内容 |
| --- | --- |
| 目标 | 规格（名、摘要、结构约束、目标区间）；本次由种子抽到的 N 与各指标目标点（R30、R32）；画作预设尺寸、原件颜色数与合并明细、车队摘要；特征与上限估计（被遮挡颜色、`ceiling_dock`）；不可达时的策略、原因与生效规格 |
| 结论 | 命中 / 未命中；未命中逐条「指标 = 值，目标点 t（区间 […]），偏易 / 偏难」 |
| 选中候选 | 量、全部指标、读数是否精确、排布策略（R33）、base_blind 与 blind_steps、机制摆放、候选子流种子 |
| 加难轨迹 | 选中候选每次被接受的操作：序号、操作、对象、步长、损失变化（训练曲线的文字版） |
| 候选表 | 每个候选一行（与 Job 树中的一个 `level_build` 子 Job 一一对应）：起点数、评估次数、撤回次数（无解 / 预算用完 / 约束）、快档损失、是否违反硬约束、是否精测、精测损失 |
| 停止原因 | 「精测命中 N 个」或「候选用完（评估 K 个），补测 M 个」 |

### 6. 队列与线程池

build、measure 声明 `queue: "jobs.compute"`；每个子 Job 同一时刻最多一个 `ctx.compute` 任务（v1 M1）；并行只来自同一波的多个子 Job。

## 理由

- 参数只剩画作、规格与种子：生产对可度量的目标负责，档位与关序都不是生产的事；同一批关卡可以被不同的阶梯与曲线反复使用。
- 骨架沿用 v1：波、子 Job、精测与确定性已在真实进程上验证，换掉的只是「目标从哪来」与「怎么生成」。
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

## 后果与风险

- 规格是内联对象，Job 参数区会显示一段 JSON；预设让常用规格一键选中。
- 大尺寸超时与吞吐未经测，按基准修订。
- 编排根并发不受限（[B2-0015](0015-platform-gaps.md) G9）：靠每批 ≤ 8 条与超时兜住。一候选一子 Job 后子 Job 数增多，G9 的必要性上升（见 [B2-0015](0015-platform-gaps.md)）。
- 子 Job 受理开销：一候选一子 Job 的前提是受理开销小于单候选计算量；基准前未验证，若不成立需重新定粒度。

## 待讨论

| # | 问题 | 推荐 | 依据 |
| --- | --- | --- | --- |
| Q10-1 | 规格以内联对象传入、游戏提供规格预设 | 采用 | 灵活且可追溯（属性存摘要） |
| Q10-2 | 批量是否支持按档位过滤 | 首版 `select: ALL`；需要时再加可选 `target_grade` 只作过滤 | 档位产出后判定，过滤不改变生产 |
| Q10-3 | 一候选一子 Job（R35）的受理开销是否小于单候选计算量 | 基准前按此设计；若不成立，基准后重新定粒度 | 粒度是否合适只能测 |

## 实施记录（P1）

代码：`src/server/make/`（`admit.ts` 准入、`unreachable.ts` 不可达策略、`children.ts` 两种子 Job 的执行体、`pick.ts` 精测选择与挑选、`report.ts` 报告、`run.ts` 编排根），Job 合同在 `src/server/job-schemas.ts`，声明在 `module.ts`。

- **Job 树**：`level_make`（run）→ step `admit` → 子 Job `build:<i>`（`level_build`，exec，INTERNAL，`jobs.compute`，必需）× 候选数，按波提交 → 子 Job `measure:<i>`（`level_measure`，同上）→ step `pick` → step `emit`（落件：读回自检、属性、报告；step 结果可 JSON，字节在 step 外转换）。`levels_make`（BATCH）每条一个 `level_make`。
- **每波并发**：每波至多 8 个 `level_build`（`WAVE_SIZE = 8`；最后一波按剩余候选数），一波全部提交后一起等；同一波的子 Job 在 `jobs.compute` 上按线程池并行，每个子 Job 只跑一个 `ctx.compute` 任务。波边界判停：精测命中数 ≥ `count` 即停，结果与线程数无关。
- **每波精测**（§2 ② 的具体规则）：本波快档到达目标点（快档损失 0）且不违反硬约束的候选全部精测；本波一个都没到、且累计有精测读数的候选还不够 `count` 时，再精测本波快档损失最小的一个。候选用完仍不够 `count`：按快档损失从小到大补测到够数（或没有可补的）。
- **候选失败与重试**：构造失败（`BASE_UNBUILDABLE`、`READINGS_UNKNOWN`）是候选级结果，子 Job 照常成功、进候选表；子 Job 抛错或超时 → 引擎以 `JOB_CHILD_FAILED` 结束本次尝试（`detail` 为调用键）。人工重试时根 Job 从 `admit` 检查点重放，按调用键 `build:<i>` / `measure:<i>` 复用已成功的子 Job（参数只由画作、规格与根种子决定，哈希一致），只重跑失败的那个；不声明自动重试（计算确定）。
- **子 Job 参数**：`level_build` 带候选序号、预设尺寸、生效规格对象（子 Job 自行 `resolveSpec`）、目标点、合并后网格、车队、候选子流种子（`STREAMS.candidate(root, i)`，十进制字符串），可选 `limits`（加难上限覆盖，默认用代码常量；单元测试注入小值）；`level_measure` 带网格、各列、见证、候选子流种子与可选的 `deep`（默认关；开时另算 L3 与 L3ᶠ，出关不用）。`level_build` 的结果只留被接受的加难步（每步带快档胜局数、局数、之后的可靠损失与加测胜率）与按原因的撤回计数。
- **种子**：根种子 = 参数 `seed` 或 `ctx.seed()`（32 位），写进属性 `seed` 与报告；关卡原件的 `level_seed` 取该候选的子流种子。
- **失败码**：规格不合法（含 P1 的机制数量非 0、`on_unreachable` 选 `reject` / `downgrade`）→ `BEAD_BUS2_SPEC_INVALID`；画作不是预设尺寸、原件颜色数不在预设区间、或取 N 的交集为空 → `BEAD_BUS2_ARTWORK_NOT_ADMITTED`；全部候选构造失败 → `BEAD_BUS2_BASE_UNBUILDABLE`；全部候选都是「基础关约束判定说不清」（`READINGS_UNKNOWN`）→ `BEAD_BUS2_READINGS_UNKNOWN`（P1.5 新增，`detail` 逐个候选写哪条约束、在哪个车位数 D*、用完多少节点预算；同参数重试结果相同，故不可重试）；两种混在一起仍报 `BEAD_BUS2_BASE_UNBUILDABLE`；构造成功的候选全部违反硬约束 → `BEAD_BUS2_CONSTRAINT_UNMET`；读回自检不过 → `PRODUCTION_OUTPUT_INVALID`。都不可重试。`BEAD_BUS2_SPEC_UNREACHABLE` 随 `reject` 实现时再登记。
- **实施偏差**：① 精测读数属性都可选：求解类读数未知即不写，模拟类读数（`l2_win_rate`、`l2_games`、`l1_win_rate`）只在精测 SOLVED 时写（精测求解预算用完、没有读数时不写）；② 命中 = 精测 SOLVED 且精测 L2 胜率到目标点的损失 0（求解类读数未知只影响 `readings_exact`）；③ 关卡标题长度上限 80（「画作标题·规格名·#候选序号」可超过 40）；④ 规格参数接受预设名或内联对象（`spec: "easy"` 或完整对象），内联对象的形状错误在受理时由参数校验拒绝，语义错误在 `admit` 报 `BEAD_BUS2_SPEC_INVALID`；⑤ 不可达判定用的 `ceiling_dock` 与关卡属性 `ceiling_dock` 同为「合并到 N 后的网格 + 规格 Smax」，画作属性 `ceiling_dock` 是「原件 + 预设默认 Smax」（S4），两者可以不同。
