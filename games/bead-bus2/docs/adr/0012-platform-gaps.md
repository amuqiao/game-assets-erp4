# B2-0012：ERP4 平台基建缺口

- 状态：草稿（2026-11-30）；G1、G4、G7、G8 已由平台补完，见文末「实现修订（平台基建）」；其余缺口若要补，按平台改动门槛（[ADR-0002](../../../../docs/adr/0002-docs-and-decision-flow.md) §3）另行确认
- 日期：2026-11-30

## 结论

逐项对照 bead-bus2 的需要与 ERP4 现有能力（读平台 ADR 与代码核实，不凭印象），**没有阻塞首版的缺口**。确实缺的有 9 项。主 agent 裁决（2026-11-30）：G1（CPU 队列）、G4（假供应商多色图）、G7（文档体系）、G8（脚手架改类型名）**本阶段由平台补**；G2 用脚本；G3、G5、G6 不补；G9（编排根并发）首版不补，靠批量条数与超时兜住。几项看起来像缺口、其实平台已具备，单列在 §2，避免重复建设。「费用上限守卫」不是缺口：平台「只记录不拦截」是用户裁定。

## 背景

- 用户：平台能力不够就补基建。
- 核对范围：`packages/sdk/src/`（`context.ts`、`jobs.ts`、`operators.ts`、`report.ts`、`play/`）、`packages/jobs/src/`（`module.ts` 队列与线程、`application/runtime.ts` 编排上下文、`domain/registry-check.ts`）、`modules/images/`（`interface/jobs.ts`、`domain/models.ts`、`infrastructure/openai-provider.ts`）、`modules/production/interface/game-jobs.ts`（默认队列）、`apps/web/src/pages/jobs/`、`apps/web/src/pages/items/item-detail.tsx`、`apps/cli/src/`，以及 ADR-0014、0015、0019、0023、0025–0030、0039、0040。

## 决定

### 1. 确实缺的

| # | 缺口 | 证据 | bead-bus2 为什么需要 | 补法（改哪里） | 阻塞首版 · 处理（主 agent 裁决 2026-11-30） |
| --- | --- | --- | --- | --- | --- |
| G1 | **没有 CPU 队列，游戏也不能声明队列** | 平台队列只有 `jobs.default`（`workerConcurrency: 8`）、`jobs.orchestration`、`images.generate`、`production.batch`、`items.export`、`albums.*`（`packages/jobs/src/module.ts`、各模块 `interface/`）；线程池默认 2 线程（`compute_threads`）；SDK `queue` 注释为「a queue declared by a platform module」。ADR-0015 §3 要求「CPU 队列的 `workerConcurrency` 不大于线程池线程数，避免排队时间计入超时」，目前没有队列满足 | `bead_bus2.level_search` / `bead_bus2.level_measure` 是 CPU 叶子；放在 `jobs.default` 上时 8 个子 Job 抢 2 个线程，等线程的时间计入截止 | `packages/jobs` 登记 `jobs.compute`，`workerConcurrency` 取 `compute_threads`；ADR-0015 §3 写明「游戏 CPU 叶子用 `jobs.compute`」；测试版 `bead-bus` 的 `level.make` 同样受益 | 否 · **本阶段补**（平台登记 `jobs.compute`，bead-bus2 的 search / measure 子 Job 用它） |
| G2 | 没有费用合计查询 | ADR-0040 §「搁置」：「费用合计、按类型统计（`jobs:count`）P2 搁置」 | 开发期真实生图累计 ≤ 5 USD、4 USD 告知用户（[B2-0005](0005-artwork-generation.md) §6） | 先用 CLI：`erp4 api` 列出本游戏 `bead_bus2.art_generate` 根 Job 的 `cost` 求和（约 20 行脚本，放 scratchpad，不进仓库）；遇到 `status = PENDING` 按未知停下告知用户。真要做时按 ADR-0007 加计数 / 合计操作并改 ADR-0040 | 否 · 不补，用脚本 |
| G3 | `images.generate` 不能要透明背景 | 参数只有 `{ prompt, size, quality, model? }`（`modules/images/interface/jobs.ts`），OpenAI 适配器固定 `output_format: "png"`，不传 `background` | 可省去去背景一步（[B2-0005](0005-artwork-generation.md) 备选方案 F） | ADR-0019 §1 给参数加可选 `background`（`transparent` 或 `opaque`），适配器透传；先核实当前模型是否画得出真透明（旧版实测会画棋盘格） | 否 · 不补 |
| G4 | 假供应商的图只有三种颜色 | 假供应商 `fake-flat`：白底三条横带（ADR-0019 §2、`modules/images/README.md`） | 只能过入门档（3–4 色）；休闲（4–6 色）、挑战（5–7 色）用假供应商无法端到端测画作 → 出关 | ADR-0019 §2 改假供应商：生成「多色主体 + 纯色背景」的图，颜色数由提示词决定（如读 `at most N distinct colors`），仍确定、免费 | 否 · **本阶段补**（假供应商生成多色主体 + 纯色背景的图，休闲 / 挑战档 harness 可用） |
| G5 | 游戏失败不能带结构化扩展成员 | SDK `ctx.fail(code, detail?)` 只有字符串 `detail`；扩展成员（如 `problems[]`）只能挂在平台登记的错误码上（ADR-0014 §5） | 画作准入失败、不可派生时想逐条列出差在哪 | 首版用多行 `detail` + 件报告；有第二个游戏也需要时，再在 ADR-0027 §2 允许游戏为自己的错误码登记扩展 schema | 否 · 不补（用 `detail` + 件报告） |
| G6 | 动态步骤键没有中文标题 | `steps?: [{ key, title }]` 是静态声明（ADR-0027 §2）；编排里 `ctx.compute` 的步骤名是 `compute:<task.id>`（`packages/jobs/src/application/runtime.ts`），重复调用同名 | 根 Job 里若按波命名步骤（`wave:3`）或调用 `compute`，时间线只显示键 | 本设计规避：根步骤只用固定键，波用子 Job 表达（[B2-0006](0006-level-orchestration.md)）。跟进：ADR-0027 允许按前缀声明标题（`{ key_prefix, title }`） | 否 · 不补（设计上已规避） |
| G7 | 文档体系没有「游戏内 ADR」这一类 | ADR-0002 §1「不新增上表之外的文档类别」，表里游戏只有 README；ADR-0030 写的是「先写 `games/bead-bus/docs/design.md`」 | 用户裁定「游戏模块内按主题写 ADR 式文档」，本目录即是 | ADR-0002 §1 文档清单加一行「游戏 `docs/adr/`：游戏内的原则层决定，随游戏评审，平台 ADR 优先」；ADR-0030 珠车第二步改指 `games/bead-bus2`（ADR-0002 本身改动须用户确认） | 否 · **本阶段补**（ADR-0002 补「游戏内 ADR」，ADR-0030 指向更新；用户要求在游戏模块里按 ADR 写文档，视为同意） |
| G8 | 新游戏脚手架不改 Job 类型名 | `erp4 dev new-game` 只替换 `example` 拼写（`apps/cli/src/new-game.ts`），Job 类型名 `notes.write`、`art.draw` 等原样保留；Job 类型名全 host 唯一（`packages/jobs/src/domain/registry-check.ts`：「job type … is registered twice」） | bead-bus2 骨架原样登记会与 example 撞名、装配失败 | 脚手架把 Job 类型命名空间改写为游戏 id 的 snake_case（`bead_bus2.*`）；新增游戏指南加一条 | 否 · **本阶段补，平台已完成**（`games/bead-bus2/module.ts` 已为 `bead_bus2.*`；本目录文档统一用此命名空间） |
| G9 | 编排根的并发不受限 | 编排类型默认在 `jobs.orchestration`（`workerConcurrency: 64`），没有按游戏或类型的限额（`modules/production/interface/game-jobs.ts`、`packages/jobs/src/module.ts`） | 同时提交多个批量出关时，很多 `level_make` 根同时排队等 `jobs.compute`，排队时间计入子 Job 截止（对抗审查 M2） | 按游戏 / 类型给编排根加并发上限（ADR-0015 §3） | 否 · 不补：首版靠每批 ≤ 8 条与根 60 / 子 30 分钟超时（[B2-0006](0006-level-orchestration.md) §4） |

### 2. 看起来像缺口、其实已具备（核实结果）

| 需要 | 平台现状 | 证据 |
| --- | --- | --- |
| 生图的提示词、尺寸、质量参数 | `images.generate { prompt ≤ 4000, size ∈ 1024²/1536×1024/1024×1536, quality ∈ low/medium/high }`；供应商与模型在根受理时冻结 | `modules/images/interface/jobs.ts`、`domain/models.ts`；ADR-0019 §1 |
| 费用上限守卫 | 平台有意不做：「只记录不拦截：不设预算、不按费用拒绝 Job」，用户裁定 | ADR-0019 §6、ADR-0039 §3；上限由 agent 执行（G2 只缺合计查询） |
| 编排 Job 的子任务与进度展示 | Job 详情有「Job 树」（同根全部 Job，按父子嵌套）、「过程」（每次尝试的步骤时间线，读 DBOS 步骤记录，按 `steps` 显示中文标题）、状态标签上的 `progress { done, failed, total }` | `apps/web/src/pages/jobs/job-detail.tsx`、`job-process.tsx`、`parts.tsx`；ADR-0040 J11 |
| 线程池任务加载游戏代码 | `defineComputeTask({ id, file: new URL("./task.ts", import.meta.url).href, export })`，测试版 `bead-bus` 已在用；线程数 `ERP4_JOBS_COMPUTE_THREADS`；取消与截止经 `AbortSignal` 中止线程 | `packages/sdk/src/context.ts`、`games/bead-bus/src/server/search.ts`；ADR-0015 §8 |
| 编排里提交本游戏的子 Job | `child_types` 可列本游戏或平台模块的类型；子类型可设 `visibility: INTERNAL`，不出现在新建生产表单 | `packages/sdk/src/jobs.ts` |
| 子 Job 复用与重试 | 人工重试根时复用已成功子 Job，失败子开新尝试，复用前核对参数哈希 | ADR-0015 §4 |
| 关卡件的报告展示 | 产品声明 `media.report` 用 `ReportDocument`（METRIC / TABLE / LIST / SECTION），件详情用固定组件渲染 | `packages/sdk/src/report.ts`、`apps/web/src/components/report/report-view.tsx`、`item-detail.tsx`；ADR-0023 §2 |
| 按档位判「命中」与批量只选命中 | `target_grade` + `matched`，批量 `select: MATCHED`；阶梯可运行时编辑与试算 | ADR-0023 §4、ADR-0025 §1、ADR-0015 §7 |
| 曲线分配与导出器 | SDK `curveAllocator`、曲线纯函数；导出器返回文件或问题清单，平台打 ZIP | ADR-0026 §3–§5、`packages/sdk/src/curves.ts` |
| 试玩器、预览、局域网扫码 | `erp4.play/1`、只读网关、分享令牌、局域网监听 | ADR-0029 |

### 3. 处理（主 agent 裁决，2026-11-30）

1. 本阶段由平台补：G1（`jobs.compute`，`workerConcurrency` 取线程数，改 ADR-0015 §3 并附死锁检查测试）、G4（改 ADR-0019 §2 的假供应商）、G7（改 ADR-0002 §1 与 ADR-0030）、G8（改 `dev new-game` 与新增游戏指南）。bead-bus2 按补完后的能力实现：子 Job 声明 `queue: "jobs.compute"`，休闲 / 挑战档 harness 走假供应商。
2. G2：用脚本汇总费用，不加接口。
3. G3、G5、G6、G9：不补；需要时登记到 roadmap 待议，写明触发条件（G9：同时跑多个批量出关、子 Job 出现排队超时）。

## 理由

- 只列「确实缺」：每项都附代码或 ADR 证据；凭印象列出的需求（进度展示、线程池加载、报告展示、提示词参数）核实后平台都已具备，不应重复建设。
- 规避优先于扩平台：能在游戏内用现有能力解决的（G5、G6、G8）先规避，等第二个游戏也需要时再抽象，符合「规则别过严」「只解决被提出的问题」（AGENTS §7、§8）。

## 备选方案与放弃理由

| 方案 | 放弃理由 |
| --- | --- |
| 平台加预算拦截守住 5 USD | 推翻用户裁定（ADR-0019 §6、ADR-0039 §3）；开发期上限由 agent 执行即可 |
| 让游戏自己声明队列 | 队列的并发与死锁检查是平台职责（ADR-0015 §3）；一个平台 CPU 队列覆盖所有游戏 |
| 出关的 CPU 计算全放根 Job 的 `compute`，绕开 G1 | 根在编排队列（并发 64），同样违背「CPU 队列不超过线程数」，且失去子 Job 的可见与复用 |

## 后果与风险

- G1 落地前若先写出关代码，子 Job 暂放默认队列，等线程的时间会计入截止；G1 落地后改声明即可。
- 平台改动（G1、G4、G7、G8）不在本游戏文档内落地，由平台侧按门槛实施；本文只给补法与游戏侧的用法。

## 与平台 ADR 的关系

涉及 [ADR-0002](../../../../docs/adr/0002-docs-and-decision-flow.md)（G7）、[ADR-0007](../../../../docs/adr/0007-list-query-count.md) 与 [ADR-0040](../../../../docs/adr/0040-api-inventory.md)（G2）、[ADR-0014](../../../../docs/adr/0014-job-engine-core.md) 与 [ADR-0027](../../../../docs/adr/0027-game-sdk.md)（G5、G6）、[ADR-0015](../../../../docs/adr/0015-job-tree-retry-cancel.md)（G1）、[ADR-0019](../../../../docs/adr/0019-images-and-cost.md)（G3、G4）、[ADR-0030](../../../../docs/adr/0030-first-games.md) 与 [ADR-0038](../../../../docs/adr/0038-local-run-cli-seeds.md)（G7、G8）。

## 实现修订（平台基建，2026-11-30）

四项本阶段补的缺口均已完成（合入 5f57325），平台 ADR 注明「agent 裁决，B2」：

| # | 提交 | 补成什么 | 平台文档 |
| --- | --- | --- | --- |
| G1 | 1a67cf9 | `jobs` 登记 `jobs.compute`，并发取 `compute_threads`，装配拒绝编排类型；SDK 新增封闭枚举 `GAME_QUEUES`（目前只有 `jobs.compute`），游戏 Job 的 `queue` 只能取它，host 装配第一段校验。比补法多了一步：SDK `queue` 从「平台模块声明的队列」收紧为枚举 | ADR-0014、ADR-0015 §3、ADR-0026、ADR-0027 §2 |
| G4 | 688023f | 假供应商新增模型 `fake-multi`：白底居中椭圆，按扇形等分 N 色，N 读提示词里第一处「N colors」（夹到 1–12，没写取哈希 3–8），同输入同字节；`fake-flat` 不变、仍是默认；不加 `images.generate` 参数 | ADR-0019 §2、`modules/images/README.md` |
| G7 | 1c0b779 | ADR-0002 §1 文档清单加「游戏内 ADR」；`docs/README.md` 索引加一行；ADR-0030 珠车第二步指向 bead-bus2 | ADR-0002 §1、ADR-0030 |
| G8 | 8a305aa、843b2b3 | `erp4 dev new-game` 把模板声明的 Job 类型按整词改到 `<游戏 id 的 snake>.<原命名空间>_<原名>`；不复制类型检查的增量缓存 | ADR-0038 §2、ADR-0027 §6、`docs/guides/new-game.md` |

G9 仍未补，已登记 roadmap §5 待议（触发条件：批量出关的并发需求）。
