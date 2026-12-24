# @erp4/mod-production

游戏 Job 类型的执行侧（细节层）：产件、批量、选交、偏好排名，以及组合与普通类型的游戏代码运行；证据的绑定与读取、编排里的停止购买。规则与理由以 [ADR-0012](../../docs/adr/0012-module-map.md)、[ADR-0014](../../docs/adr/0014-job-engine-core.md)、[ADR-0015](../../docs/adr/0015-job-tree-retry-cancel.md)、[ADR-0019](../../docs/adr/0019-images-and-cost.md)、[ADR-0025](../../docs/adr/0025-production-batch-preference.md) 为准。本模块没有表、没有路由：Job 的接口归平台 `packages/jobs`（ADR-0012 §2），结果在 Job 与件上。

**建模产件**　游戏在 `model_builder.bake.delivery` 中用制作参数和成图边界生成交付信息，由生产流程随模型渲染记录登记。该步骤不建册。见 `application/model-bake.ts` 和 Pixel Bus 的 `title-job.ts`。

**同一模型的多张原图**　`model_builder.series` 声明有序操作，不允许同时指定单图烘焙或偏好排名。按源码摘要从 `ERP4_PRODUCTION_BUILDER_IMAGES` 精确选择执行环境。模型、图件和各自的烘焙记录共用一次成功事务，不接受游戏替换图像字节。外层复合任务组合成品，制作失败时整套重新建模。见 [ADR-0046](../../docs/adr/0046-blender-execution.md)。

## 入口

| 子路径 | 内容 | 谁能用 |
| --- | --- | --- |
| `@erp4/mod-production` | `ProductionService`（`gameJobTypes()`）、`PRODUCTION_ERRORS`；结果外壳 `PRODUCTION_RESULT` / `BATCH_RESULT`（平台参数 `productionParams` / `batchParams` 在 `@erp4/sdk`，引擎、host 的装配校验与 Job 夹具共用） | host、其他模块 |
| `@erp4/mod-production/module` | `productionModule`（`depends: ["jobs", "items", "images"]`；登记批量的编排队列 `production.batch`） | 只有 host |

## 游戏类型怎么登记

host 装配完成后向本模块的服务取 `gameJobTypes()`，与模块类型一起登记给引擎并冻结。游戏类型保留游戏自己的名字（如 `card_lab.card_draw`），以游戏为归属登记，不当作本模块的类型：类型的命名空间、错误码与 G3 的 `origin = GAME` 都属于游戏，本模块只提供执行（受理钩子、步骤、成功钩子）。模块类型 `<模块>.<名称>` 的装配约束因此不涉及游戏类型。

## 模型出图

平台任务 `production.render_model` 以模型 ID、名称与完整渲染参数为输入，在受理时冻结模型摘要和执行环境，成功事务保存模型持有的渲染记录。详情或 CLI 可按记录 ID 下载。渲染预设的调整不改变旧图。

游戏的 `model_render_source` 生产叶子通过 `ctx.readModelRender()` 读取受理时绑定的正式记录。平台核对模型归属、用途、摘要与原始字节，游戏沿用目标皮肤槽校验。转皮肤不启动 Blender。

建模镜像带有 `erp4.source_sha256` 标签（[构建命令](../../tooling/blender/build-image.mjs)写入）。[配置检查](interface/config-checker.ts)按镜像分组核对游戏声明的建模源码摘要，错误码 `PRODUCTION_BUILDER_IMAGE_INVALID`。受理事务只冻结参数、建模源码和已配置的完整镜像 ID，未配置时以 `VALIDATION_FAILED` 拒绝；表单预检与受理通过不表示 Docker 可用。每次执行在调用 Blender 之前核对冻结依据，再读取镜像标签。镜像不存在、缺标签或摘要不符以 `PRODUCTION_BUILDER_IMAGE_INVALID` 失败，修复部署后以原参数重新生产；Docker 不可用以可重试的 `PRODUCTION_BUILDER_UNAVAILABLE` 失败，恢复 Docker 后重试会再次检查原镜像。根、子、定时与重试共用这条路径，成功事务只核对冻结依据。启动不探测镜像，检查执行器见 [infrastructure/blender.ts](infrastructure/blender.ts) 的 `inspectImage`。镜像与故障处理见[操作手册](../../tooling/blender/README.md)。

## 参数约定

- 产件：游戏参数 + `preference`（声明了偏好时）+ 可选 `target_grade`（该产品的档位引用）。
- 批量：游戏参数 + 入口产件的 `preference` + `target_grade`（`select: MATCHED` 时必填，否则可选）；两者原样并入每一条子参数。
- 来源角色：产件声明的每个 `inputs` 角色是同名顶层参数，单件角色一个 `itemRef(来源产品)`，多件角色一个 `itemRef` 数组，顺序即来源顺序（不另存）；装配时校验参数存在、引用的产品正确、产品必填的来源是必填参数。

## 执行

| 阶段 | 产件 | 批量 |
| --- | --- | --- |
| 受理钩子（根在防重之后、建行之前；子在锁路径之后） | 产品仍在用；参数里全部件引用（按 `x-ref`）存在、产品匹配（否则 422 `VALIDATION_FAILED` 带 `REF_NOT_FOUND` / `REF_PRODUCT_MISMATCH`）、未删（409 `ITEM_DELETED`），`lockAlive` 加 `FOR SHARE`，登记为 `job_inputs`（角色 = 顶层参数名）；生产与批量还并入随附输入：顶层单件件引用所属产品里 `propagate` 的来源角色的直接来源，按 `<参数>.<来源角色>` 登记并 `lockAlive`，摘要写进依据 `image_references`（批量取并集；已有授予的根下只能用子集，否则 `IMAGE_REFERENCE_NOT_GRANTED`），并按冻结的生图模型核对参考张数（`IMAGE_MODEL_UNSUPPORTED` 422）；并入的件须是 `image/png`（参考通道只发 PNG，否则 `IMAGE_REFERENCE_MEDIA_TYPE` 422；ADR-0042 §6，`application/attach.ts`）；声明为 `reference` 的来源角色上直接绑定的件（指定参考）同样授予，排在随附输入之前、按摘要去重，也只收 PNG（`specifiedReferences`）；有 `target_grade` 时冻结阶梯快照 `basis.grade_ladder`（批量的子沿用批量冻结的同产品快照） | `plan(params)` 算出 1–50 条，逐条并入平台参数后按入口参数解析，冻结为 `basis.batch_plan`；全部计划原料一并锁住并登记到根的 `job_inputs`（批量期间不能删除）；同样冻结 `grade_ladder` |
| 步骤 | 叶子：游戏 `execute` → 件数、媒体类型、`validate_content` 校验（不过 → `PRODUCTION_OUTPUT_INVALID`，不可重试）→ 独立小事务 `registerBlob` 并提交 → `putBlob`；编排：游戏 `run` 之后，同样的写对象放在检查点步骤 `production.store`。步骤只返回对象引用 | 按冻结计划逐条提交可选子 `entry:<序号>`（一条失败不取消其他条目），等待全部结束；有失败条目时批量失败：都可重试 → `JOB_BATCH_ENTRY_FAILED`，有不可重试的条目 → 用该条目的失败码（批量随之不可重试） |
| 成功钩子 | 偏好排名（未声明偏好时按产出顺序）→ 前 `recommend` 件推荐（默认：有偏好 1、无偏好 0）→ `createItems`（来源按参数）→ 每件经 `ImagesService.pinEvidence` 钉住报告（`IMAGES` 块）引用的证据（先件后证据；找不到 → `EVIDENCE_EXPIRED`，ADR-0018 §4）→ 按名次登记 `job_outputs`（`outputs.first` 即第 1 名） → 用冻结快照 `matchGrade` → 结果 `items[]`（按名次） | 选交按计划顺序、再按名次（`MATCHED` 只取 `matched === true`）；`lockAlive` 后已删除的件不登记，记入结果 `unavailable`；`job_outputs` 按 `selected` 的顺序登记；零命中成功、选交为空 |

- 证据（ADR-0019 §5）：每个游戏类型（产件、批量、组合、普通）的受理钩子把参数里的 `x-ref EVIDENCE` 交 `ImagesService.lockEvidence` 加 `FOR SHARE`（与清理互斥；先锁件再锁证据），不存在或已过期 → 422 `VALIDATION_FAILED`（`REF_NOT_FOUND`），登记为 `job_inputs(ref_kind = EVIDENCE)`；`ctx.readEvidence` 经 `ImagesService.readEvidence`，证据已清理 → `EVIDENCE_EXPIRED`（不可重试，每个游戏类型都允许）；`ctx.readAudioEvidence` 经 `AudioService.readEvidence`，同样的过期口径（`AudioPort` 含 `readEvidence`）。
- 停止购买（ADR-0019 实施说明）：编排上下文记下每个子的类型；等待返回付费子（`images.generate` 或本游戏 `paid` 的类型）以 `COST_UNKNOWN` / `IMAGE_PURCHASE_HALTED` 失败后，再提交付费子即以 `IMAGE_PURCHASE_HALTED` 结束（编排类型都允许这个码）。
- 二进制加工：纯计算叶子在 `ctx.compute` 中完成。需要先买图或声音的编排产件可以返回 `async (compute) => ProductionOutput`。先读证据并完成所有子任务，再在这个函数里调用传入的线程池计算。函数随 `production.store` 执行，返回给 DBOS 的只有存储引用。回调可重跑，不能购买、派子任务或依赖已转移的缓冲区。工作线程用 SDK 的 `GameFailure` 保留声明过的业务错误码。
- 队列：游戏可声明 `queue: "jobs.compute"`（CPU 叶子）或 `"jobs.compute_orchestration"`（编排大量计算子 Job 的编排，如 pixel-bus 的 `level_make`；ADR-0015 §3）。游戏返回的失败码不得是引擎专用码（`ENGINE_ONLY_CODES`），批量失败经 `AppFailure` 带 `retryable`；不声明时叶子默认 `jobs.default`，编排产件、组合默认 `jobs.orchestration`，直接等待默认编排子任务的复合任务与批量默认走 `production.batch`（条目可能自己编排，批量不能与条目共用一个编排队列，ADR-0015 §3 / M4 实施偏差）。
- 人工重试批量：成功条目由引擎复用，失败条目开新尝试（子的受理钩子重新检查并锁原料）。
- `readInput` / `readOptionalInput`：随附角色 `<参数>.<来源角色>` 按参数里那件的来源（按位置）解析；其他按角色取参数里的件 id，短读事务读件的属性与原件引用，事务外读字节并按摘要校验；件已不存在、原件已不在或摘要不符 → `JOB_INPUT_MISSING`（不可重试）。

## 测试

- `test/unit`：参数里的引用、排名与推荐、选交与 `unavailable`、来源绑定与位置；游戏声明转成引擎类型（种类、队列、钩子、平台参数、计划校验、组合运行游戏代码）；`readEvidence` 经 images 服务；停止购买（花费不明与熔断之后不再提交，拒绝与坏图之后照常）。
- `apps/server/test/integration/example-art.test.ts`：根受理的 `IMAGE_PROVIDER_NOT_SET`（含 `validate_only`）、三层树（冻结继承、每张图只记一次、合计只取根）、凭证据重选免费且绑定证据、可选子失败父继续、`COST_UNKNOWN` 使祖先 PENDING 且熔断拦下批量的后续条目、编排停止购买、证据清理后人工重试 `EVIDENCE_EXPIRED`。
- `apps/server/test/integration/image-references.test.ts`：随附输入并入与加锁、依据授予与证据记参考、批量授予并集、不收参考的模型根受理即 422（含 `validate_only`）。
- `apps/server/test/integration/production.test.ts`（装配好的 host，PostgreSQL + MinIO）：叶子产件、接续自身、多件来源、编排产件、组合、批量 `MATCHED` 与零命中、失败条目与重试复用、计划原料的持有者、受理与删件竞态、防重、`validate_only` 一致、原件缺失、取消与操作记录、J1 按引用反查、G4 / G9。
- `apps/server/test/integration/production-crash.test.ts`：worker 在结果事务提交前被杀，恢复后不重复建件、写过的原件都在台账里。

## 查一条生产方式经历了什么

从游戏的 `production_methods` 找公开入口和批量入口，按 `type` 定位 `jobs` 中的声明。入口、执行单元和产物分开计数。一个入口可能同时生产几种产品，也可能委托内部任务完成。

| 想知道什么 | 登记位置 | 单次运行的核对依据 |
| --- | --- | --- |
| 哪些规格可选 | 游戏参数的枚举、工艺约束 | Job 参数和引用原料 |
| 一次处理 | 叶子任务的 execute | 任务状态、起止时间、产物与报告 |
| 有检查点的工序 | 编排的 steps 和 ctx.step | J11 按尝试记录的步骤 |
| 分支与汇合 | run 的提交和等待逻辑 | J1 同根任务中按 parent_job_id 取直接子任务，call_key 区分多次调用 |
| 批量与候选 | entry_type、plan 或复合编排 | 进度、子任务结果、选取报告 |
| 成品与来源 | 产品来源角色、产出声明 | 件详情、报告、原料引用和已保留的生成证据 |

排查从 J2 的任务详情开始。并发任务按依赖阅读，不能把创建时间当顺序。子任务成功与整套成功分别判定。可重试的任务逐次检查 J11，同一个子任务可能被后续尝试复用。报告里的算法读数不能证明对应函数有独立耗时或检查点。
