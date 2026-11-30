# B2-0010：生产编排

- 状态：草稿 v2（代码未改；不可达策略按 R19；出关时取 N 并现算合并按 R28–R30 修订）
- 日期：2026-11-30

## 结论

出关 = ORCHESTRATED 产件根 Job `bead_bus2.level_make(artwork, spec, seed?, candidates, count)`：**按规格 + 种子生产**，参数里不再有关序、曲线行或目标档位。根 Job 只做轻量确定的步骤（准入：读画作、由根种子抽 N 与各指标目标点（R30、R32）、算特征与车队、对照规格上限；挑选；落件），CPU 重活放在两种叶子子 Job：`bead_bus2.level_build`（一组种子的构造 + 受控加难）与 `bead_bus2.level_measure`（一个候选的精测），都在 `jobs.compute` 队列，每个子 Job 同一时刻最多一个 compute 任务。按波推进、波边界判停；结果只由参数与种子决定。命中不了规格照样产出损失最小的可解关，`spec_hit = false`。档位不在这里出现。

## 背景

- 用户：生产与分配解耦；按规格（指标）+ 种子生产；曲线只存在于分配，不进生产。
- v1 编排（`src/server/make/`、`src/server/search/`）的骨架已验证：波、子 Job、精测、挑选、报告、批量显式种子、`jobs.compute`；重试复用已成功子 Job、确定性与线程数无关。v2 保留骨架，换掉「关序 → 曲线行 → 档位」与生成算法。
- 平台：`target_grade` 是平台保留键，批量 `select: MATCHED` 以它为准（[ADR-0025](../../../../docs/adr/0025-production-batch-preference.md)）；`ctx.seed()` 是 Job id 哈希；子 Job 按 `(parent, callKey)` 唯一、复用前核对参数哈希（[ADR-0015](../../../../docs/adr/0015-job-tree-retry-cancel.md)）。

## 决定

### 1. Job 类型

| 类型 | 形态 | 队列 | 说明 |
| --- | --- | --- | --- |
| `bead_bus2.theme_record` | PRODUCTION · LEAF，免费 | 默认 | 登记主题（[B2-0005](0005-artwork-data.md) §1） |
| `bead_bus2.art_generate` | PRODUCTION · ORCHESTRATED，`paid` | 编排 | 参数 `theme`、`size`；买 2 挑 1；画作只存原件（R28） |
| `bead_bus2.art_select` | PRODUCTION · LEAF，免费 | 默认 | 凭证据重选 |
| `bead_bus2.level_make` | PRODUCTION · ORCHESTRATED，免费 | 编排 | 根；产出 1–3 件关卡 |
| `bead_bus2.level_build` | PLAIN · LEAF，`INTERNAL` | `jobs.compute` | 2 个种子，一个 compute 任务内按序号串行 |
| `bead_bus2.level_measure` | PLAIN · LEAF，`INTERNAL` | `jobs.compute` | 一个候选的精测 |
| `bead_bus2.levels_make` | BATCH，`select: ALL` | `production.batch` | 每条一个 `level_make`；每批 ≤ 8 条 |

`level_make` 参数：

| 参数 | 说明 |
| --- | --- |
| `artwork` | 画作件 |
| `spec` | 规格对象（[B2-0008](0008-metrics-and-specs.md) §3），zod 严格校验；游戏用预设（[ADR-0025](../../../../docs/adr/0025-production-batch-preference.md) §4）提供标准规格，表单里选预设即填好 |
| `seed` | 可选；不填取 `ctx.seed()`；实际种子写进属性与报告 |
| `candidates` | 候选数 = 跑几个种子，1–64，默认 8；全部候选朝同一目标点爬（R32） |
| `count` | 1–3，默认 1，且 ≤ `candidates` |
| `on_unreachable` | 可选，覆盖规格里的策略（`nearest` / `reject` / `downgrade`） |

`levels_make` 参数：`entries: [{ artwork, spec, seed? }]`（1–8 条）、`seed`（必填）、`candidates`、`count`；`plan` 为每条写显式种子（条目自带优先，否则批量种子流第 i 个输出），重新提交得到同样关卡。一批可以混合不同画作与规格。

### 2. 步骤

```text
① admit（根，毫秒级）
② for wave w = 0, 1, …（每波至多 4 个 build 子 Job × 2 个种子 = 8 个种子；最后一波按剩余候选数）:
     submitChild("build:<b>", level_build) × 4 → awaitChildren
     本波快档命中者 → submitChild("measure:<i>", level_measure) → awaitChildren
     精测命中数 ≥ count，或候选用完 → 结束
   候选用完仍不够：按快档损失从小到大补测，补到 count 个有精测读数的候选
③ pick（根，纯函数）
④ 落件（items[] + 报告）
```

| 步 | 输入 → 输出 | 失败 |
| --- | --- | --- |
| ① 准入 | 画作 PNG + 规格 → 由根种子取 N（规格颜色区间 ∩ [尺寸下限, 画作实际颜色数]，R30）→ 按 B2-0005 §4.1 合并到 N（现算，明细进报告，R28）→ 网格、预设尺寸、特征（[B2-0006](0006-artwork-features.md)）、车队（[B2-0007](0007-generation.md) §1）、规格解析结果（Smax 取默认值后的最终值；列数按尺寸固定）、上限对照与策略决定 | 规格不合法 → `BEAD_BUS2_SPEC_INVALID`；画作不是预设尺寸、颜色数不在该预设区间，或画作实际颜色数低于规格颜色区间下限（只能往下合并，R28）→ `BEAD_BUS2_ARTWORK_NOT_ADMITTED`（不可重试，`detail` 逐条：「画作 5 色，规格要求至少 6 色」）；`reject` 策略触发 → `BEAD_BUS2_SPEC_UNREACHABLE`（不可重试） |
| ② 构造与加难（build） | 网格 + 车队 + 规格 + 2 个种子 → 每个种子一个候选：关卡、见证、快档读数、损失、评估次数、撤回次数与原因计数 | 构造失败记 `BASE_UNBUILDABLE`（候选级，不使 Job 失败）；抛错即子 Job 失败 |
| ② 精测（measure） | 一个候选 → 精测读数（[B2-0008](0008-metrics-and-specs.md) §4） | 见证重放不赢即抛错（上游缺陷） |
| ③ 挑选 | 全部候选 → 前 `count` 名 | 排序键 (命中, 有精测读数, 到目标点的损失, 种子序号)；只有精测能命中 |
| ④ 落件 | 选中候选 → 关卡件（原件 + 属性 + 报告） | 读回自检不过 → `PRODUCTION_OUTPUT_INVALID` |

- **不可达策略（R19，策略模式）**：准入判定「车位压力目标下限 > `ceiling_dock`」（[B2-0006](0006-artwork-features.md) §4）后，按 `on_unreachable` 选策略；未触发时三者都照常生产。

  | 策略 | 做法 | 结果与报告 |
  | --- | --- | --- |
  | `nearest`（默认，首版） | 只跑第一波（8 个种子），不补波，按损失挑最近的候选精测后落件 | 根成功，`spec_hit = false`；报告「目标」块写「画作预估上限 X < 规格 Y，按 nearest 只跑一波」 |
  | `reject`（预留） | 不进入生成 | 根失败 `BEAD_BUS2_SPEC_UNREACHABLE`，`detail`：「画作车位压力上限约 X，规格要求 ≥ Y；请换画作或换规格」 |
  | `downgrade`（预留） | 生效规格 = 原规格把车位压力目标改为 `[X, X]`，按生效规格正常生产 | `spec_hit` 按生效规格判；属性 `spec_downgraded = true`；报告列出原规格与生效规格 |

  - 代码形态：`src/server/make/unreachable.ts` 里一个策略接口 `decide(spec, features) → { action: "generate" | "fail", effectiveSpec, waves }`，三种实现按名登记；新增策略只加一个实现，不改编排步骤。首版只实现并测试 `nearest`，另两种先登记为「未实现」，选中即 `BEAD_BUS2_SPEC_INVALID`（明确报错，不静默回退）。
- 所有种子都构造失败 → 根失败 `BEAD_BUS2_BASE_UNBUILDABLE`（不可重试）；有可解候选但都不命中 → 根成功、`spec_hit = false`。

### 3. 重试、取消与失败

沿用 v1：子 Job 抛错或超时 → 根 `JOB_CHILD_FAILED`（`detail` 为 callKey），人工重试复用已成功子 Job、结果与一次跑完相同；根截止 `JOB_TIMEOUT` 可续跑；取消只能取消根；改了游戏代码 `JOB_BASIS_CHANGED`。不声明自动重试（计算确定）。子 Job 参数带齐网格、车队与规格，不读来源件。

### 4. 预算与超时（暂定）

| 项 | 值 |
| --- | --- |
| 每关种子数 | 默认 32，上限 64 |
| 每波 | 4 个 build × 2 个种子（常量，与线程数无关地在波边界判停） |
| 每种子评估次数 | ≤ 300（[B2-0007](0007-generation.md) §6） |
| 每批条数 | ≤ 8 |
| 超时 | 根 60 分钟；build、measure 各 30 分钟（大尺寸以基准修订） |

超时公式沿用 v1：子 Job 超时 ≥ 批量条数 × 每波最坏 CPU ÷ 线程数；根超时 ≥ 批量条数 × 单关最坏 CPU ÷ 线程数。大尺寸的单次评估成本未知，基准后重算。

### 5. 报告（`ReportDocument`）

| 块 | 内容 |
| --- | --- |
| 目标 | 规格（名、摘要、结构约束、目标区间）；本次由种子抽到的 N 与各指标目标点（R30、R32）；画作预设尺寸、原件颜色数与合并明细、车队摘要；特征与上限估计（被遮挡颜色、`ceiling_dock`）；不可达时的策略、原因与生效规格 |
| 结论 | 命中 / 未命中；未命中逐条「指标 = 值，目标点 t（区间 […]），偏易 / 偏难」 |
| 选中候选 | 量、全部指标、读数是否精确、排布策略（R33）与被迫盲发数、机制摆放、种子 |
| 加难轨迹 | 选中候选每次被接受的操作：序号、操作、对象、步长、损失变化（训练曲线的文字版） |
| 候选表 | 每个种子一行：起点数、评估次数、撤回次数（无解 / 预算用完 / 约束）、快档损失、是否精测、精测损失 |
| 停止原因 | 「精测命中 N 个」或「候选用完（评估 K 个），补测 M 个」 |

### 6. 队列与线程池

build、measure 声明 `queue: "jobs.compute"`；每个子 Job 同一时刻最多一个 `ctx.compute` 任务（v1 M1）；并行只来自同一波的多个子 Job。

## 理由

- 参数只剩画作、规格与种子：生产对可度量的目标负责，档位与关序都不是生产的事；同一批关卡可以被不同的阶梯与曲线反复使用。
- 骨架沿用 v1：波、子 Job、精测与确定性已在真实进程上验证，换掉的只是「目标从哪来」与「怎么生成」。
- 批量 `select: ALL`：生产不朝档位优化，用 `target_grade` 过滤只会把未命中档位的关丢掉；档位交给阶梯判、分配时再挑。

## 备选与放弃理由

| 方案 | 放弃理由 |
| --- | --- |
| 保留 `position` / 曲线行参数（v1） | 用户否定：曲线不进生产 |
| 用 `target_grade` + `select: MATCHED` 过滤批量 | 档位是产出后判定的；生产不朝它优化，过滤只浪费已算出的关（如需，可作为可选过滤，见 Q10-2） |
| 规格只用键名、内容写死在代码 | 调规格要改代码；内联对象 + 预设兼顾灵活与标准化 |
| 每个种子一个子 Job | 受理开销大于计算本身（v1 结论） |

## 后果与风险

- 规格是内联对象，Job 参数区会显示一段 JSON；预设让常用规格一键选中。
- 大尺寸超时与吞吐未经测，按基准修订。
- 编排根并发不受限（[B2-0015](0015-platform-gaps.md) G9）：靠每批 ≤ 8 条与超时兜住。

## 待讨论

| # | 问题 | 推荐 | 依据 |
| --- | --- | --- | --- |
| Q10-1 | 规格以内联对象传入、游戏提供规格预设 | 采用 | 灵活且可追溯（属性存摘要） |
| Q10-2 | 批量是否支持按档位过滤 | 首版 `select: ALL`；需要时再加可选 `target_grade` 只作过滤 | 档位产出后判定，过滤不改变生产 |
