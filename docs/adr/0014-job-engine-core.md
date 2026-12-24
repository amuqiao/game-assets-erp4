# ADR-0014：Job 引擎：受理、状态与对账

- 状态：已采纳（2026-11-29，用户「按建议」）；2026-12-03 按 M7「Job 链路夯实」改写（失败分类、DBOS 队列轮询）
- 日期：2026-11-28

## 背景

Job 是系统核心（「整个 erp3 就是围绕 job 和注册机制来的」「下单就是提交生产 Job」）。ERP3 与 Kiln 都把 Job 做成 DBOS 的薄封装，状态表是查询副本、对账单向收尾，这些已被验证。需求要求：防重、执行依据在受理时冻结（「发布 job 的时候就是确定的……算法被改了,应该直接 job 异常」）、五种状态、崩溃恢复已完成步骤不重做、提交前检查。父子、批量、重试、取消见 ADR-0015。

M7 调查（2026-12-03，开发库 pixel-bus 1089 个 Job）：链路层失败为 0（无超时、丢失、依据变更、取消），全部失败在算法或业务层；但 8 个算法缺陷（求解器抛出的普通 `Error`）都落成 `INTERNAL_ERROR`、`retryable: true`、没有 detail，父 Job 的 `JOB_CHILD_FAILED` 跟着可重试——界面给出重试按钮，重试必然得到同样的失败，现场只能翻 worker 日志。结果不合 schema 时同样如此（编排结果那条路径连日志都没有）。子 Job 提交到开跑 p50 约 0.5 s、最大 1.1 s，是 DBOS 默认 1 秒队列轮询（生产没配）。

## 决定

### 1. 分工

| DBOS 负责 | 平台引擎负责 |
| --- | --- |
| 排队、并发、限速、分区、恢复、步骤检查点、协作式取消、每分钟一次的定时触发 | 受理与防重、参数校验、冻结执行依据、状态副本、取消与人工重试入口、超时、对账、输出合同 |

### 2. Job 类型

- 声明：`{ type, title, description, visibility: PUBLIC | INTERNAL, kind, params: zod, result: zod, errors, queue, execution }`（`queue` 取已登记的队列；平台队列为 `jobs.orchestration`、`jobs.default` 与 CPU 队列 `jobs.compute`，ADR-0015 §3）；`type` 命名 `<模块或游戏>.<名称>`。
- 执行形态 `execution` 二选一：**叶子**（`LEAF`） `execute(ctx, params)`（整段一个步骤，必须可安全重跑）；**编排**（`ORCHESTRATED`）`run(ctx, params)`（workflow 代码，`ctx.step` 设检查点，可提交子 Job）。
- `kind` 是给人看的分类：`PRODUCTION / BATCH / COMPOSITE / OBJECT_ACTION / PLAIN`。
- 类型不分版本；改参数前先排空在途 Job（开发期从简）。
- `kind = OBJECT_ACTION` 的类型只能经对象的动作端点提交（ADR-0010 §2）；`POST /jobs` 提交它 → 422 `JOB_TYPE_NOT_SUBMITTABLE`（agent 裁决，M3）。拒绝由入口实现：对象动作端点调用受理时传一个「经对象动作端点提交」的标志，引擎见到 `OBJECT_ACTION` 类型而无此标志即拒绝；不靠受理来源 `source` 判断（工作台与 CLI 都可能走两种入口，agent 裁决，M3 审查）。
- 对象动作 Job 的参数 = 路径里的对象 id（如 `album_id`）+ 请求体原样内容；受理时解析出的东西（所用算子、冻结的修订号）放进执行依据 `basis`，不放进 `params`；队列分区键取对象 id（ADR-0026 §3、§5，agent 裁决，M3 审查）。

### 3. 受理

1. 校验（在防重回放之后执行：同键已有 Job 时直接回放或 409，不再跑业务校验，ADR-0009）：参数 zod、`x-ref` 引用存在且产品匹配、对象状态（对象动作）、所选实现可用；`target_grade` 所在产品的档位处于待判定（`PENDING`）时拒绝（`GRADE_LADDER_PENDING`，ADR-0023）。带 `validate_only=true` 的请求与提交走同一用例，在保存点内执行后回滚（不落库、不入队、不花钱，ADR-0008 §4）。
   - 调用方前置检查挂点：对象动作端点（册的 `:allocate`、`:export`）把自己的前置条件（`:allocate` 的 `If-Match`、对象状态）交给引擎受理，引擎在**防重回放之后、受理钩子之前**调用；因此同键重放先于 `If-Match` 返回原 Job，修订号已变也不会把重放判成 412（ADR-0009，agent 裁决，M3）。
   - 防重回放在类型检查之后：用同一个键经 `POST /jobs` 提交，可以回放出已存在的对象动作 Job（回放只返回已受理的 Job，不新建、不绕过对象前置检查），可以接受（agent 裁决，M3 审查）。
2. 一个事务内：
   - 防重：唯一约束 `UNIQUE NULLS NOT DISTINCT (game_id, idempotency_key)`（ADR-0009）；
   - 锁原料：对 `x-ref` 引用的件调用 `items.lockAlive(tx, ids)`（`FOR SHARE`），与并发删除互斥（ADR-0012）；
   - 冻结执行依据：参数、所选实现与配置、规则快照、**代码指纹**（参数 schema 哈希 + 游戏包版本哈希）。宿主装配时按游戏独立计算入口 `module.ts` 与 `src/server`、`src/shared` 的路径和文件内容（含执行数据，不含文档、测试和编译缓存）。建模器额外保留原配方与镜像版本。修改生产代码后需同步重启 API 与 worker，首次启用或版本变化会拒绝沿用旧检查点及原任务重试，需核对已购记录后再决定是否按原参数新建；
   - 流程快照见 [ADR-0048](0048-production-flow.md)。引擎为每个根任务和子任务分别从自身类型冻结 `basis.flow`，未声明时省略。这个键由引擎保留，调用方、受理钩子和父任务不能覆盖它。流程只用于解释，执行与恢复仍由 DBOS 负责。
   - 受理钩子：Job 类型可声明 `admit(tx, request)`（由登记该类型的业务模块提供，如产件由 `production` 实现 `lockAlive` 原料、校验产品仍在用，并把单件风格来源的直接来源一并并入 `job_inputs` 加锁，ADR-0042 §6），引擎在防重之后、建行之前调用；`/jobs` 接口只「找类型 → 调钩子 → 受理」，不认识业务；
   - 子 Job 同样经受理钩子：`submitChild` 在锁路径之后、建行之前调用业务模块登记的 `admitChild(tx, request)`（产件由 `production` 实现：`lockAlive` 原料、校验产品仍在用）；批量根受理时用 `plan(params)` 算出全部计划原料，一并锁住并登记到根的 `job_inputs`，批量期间这些件不能删除；
   - 写 Job（含受理来源 `source: RequestSource` 与 `request_id`，ADR-0021）、第 1 次尝试、原料绑定 `job_inputs`（从 `x-ref` 提取件与证据，锁定原料、支撑按件反查）；
   - `DBOSClient.enqueueInTransaction(<本事务的 pg client>, options, …args)` 事务内入队（5.6.0 签名，5.7.0 锁版本前复核）。
3. 前提：业务表与 DBOS 系统表在**同一个数据库**（DBOS 独立 schema）；Drizzle 用 node-postgres；`Tx` 可取出 `pg.ClientBase`，只给 `packages/jobs` 与模块 `infrastructure`；api 进程持有一个 `DBOSClient`。

### 4. 执行

- 一次尝试一个 workflow，workflow id = 尝试 id（引擎指定，业务不得指定）；所有类型共用一个包装 workflow，按类型分派。
- 开始执行：核对代码指纹，不符 → 不可重试失败 `JOB_BASIS_CHANGED`。
- `ctx` 只暴露：参数、读输入原件、`step`、`compute`、`submitChild` / `awaitChildren`（编排）、进度 `progress(done, total)`、记费 `addCost(cost)`（只叶子用，ADR-0019）、确定性的 `now()` 与种子、日志。
- 平台叶子的引擎合同（agent 裁决，M4 审查；供 `images.generate` 的「只买一次」用，ADR-0019 §3；不经 SDK 暴露给游戏）：
  - `LeafContext.deadline_ms`：本尝试冻结的截止时刻（毫秒时间戳，ADR-0015 §6），供步骤在做不可中止的动作前判断剩余时间；
  - `LeafContext.guard(tx)`：在调用方的事务里按引擎锁序锁本 Job 路径，确认本尝试仍存活（未取消、未结束、仍是当前尝试），否则抛出引擎给出的结局；调用方在同一事务里先 `guard` 再锁本模块的行（先 jobs 后模块，与成功写入事务一致）；
  - 按尝试记费：`recordCost(tx, { job_id, attempt, key, cost })`，在调用方的事务里把费用记到指定尝试，按 `key` 去重（重放同键不重复记）；生图的键为 `images:<job_id>:<seq>`，记给台账的 `sent_by_attempt`。
- 线程池（agent 裁决，M4 审查）：线程数取 `jobs` 模块设置 `compute_threads`，同一个值也是 CPU 队列 `jobs.compute` 的并发（ADR-0015 §3，agent 裁决，B2）；`ComputePool` / `ComputeTask` 支持转移列表，任务输入里的 `ArrayBuffer` 经 `transferList` 交给线程，回程用 `Piscina.move` 转回，不复制（ADR-0026 §5）。编排中需要产出二进制时，在已有的产件存储步骤内共享同一取消信号及线程池计算，步骤只记录存储引用。单独的编排计算步骤仍要求纯 JSON，避免把媒体数据带进检查点。
- 成功写入事务只做写入：内容校验、解码等耗时检查在步骤内、事务开启前完成。
- 成功写入钩子 `commit(tx, { job_id, game_id, attempt, params, basis, result })`：拿到参数与冻结依据（如阶梯快照、`target_grade`），返回 `{ result, outputs }`；引擎按类型的 `result` schema 校验后写入 Job，并登记 `outputs`。产件类在这里建件，件 id 由建件生成，最终结果 `items[]` 由钩子返回（步骤只返回对象引用）。

### 5. 状态

- `QUEUED → RUNNING → SUCCEEDED | FAILED | CANCELED`，没有「部分成功」。
- 状态表是查询副本：只在开始、结束、取消时按「尝试号 + 当前状态」条件更新，防迟到写入。
- 对账：每分钟（§7）比对 DBOS workflow 状态，DBOS 已结束而副本仍在进行 → 收尾为 FAILED（`JOB_LOST`）。唯一的反向动作是取消兜底：副本已终态而 DBOS 仍在排队或运行 → `cancelWorkflow`（ADR-0015 §6）；其余不做反向同步。
- 失败分类（M7）：执行中的失败按**来源**归类，不按异常类型猜：
  - **结果边界**：叶子结果、编排结果、成功写入钩子返回的结果、写文件类型的 `value`，一律 `safeParse`，不合 schema → `JOB_RESULT_INVALID`（不可重试，`detail` 为 zod issues 的「路径: 消息」，截断到 500 字符）。
  - **基础设施**：`ctx` 的能力（数据库事务、对象存储、`readInput`、`readEvidence`、`progress`、`addCost`）与线程池本身（中止、线程崩溃、终止）抛出的错误，在引擎边界打上「基础设施」标记，一律 `INTERNAL_ERROR`（可重试）。另有一个兜底判别函数，沿 `cause` 与 `AggregateError` 递归，凡带 5 位 SQLSTATE、Node 系统错误码（`errno` / `syscall` / `ECONNRESET` 等）或已知断连消息的都算基础设施（移植 DBOS `retriablePostgresException` 的判据）；它同时取代现在只看顶层 `code` 的瞬时数据库错误判断。依据：pg 断连、Node 系统错误都是普通 `Error`，undici 的网络失败是 `TypeError('fetch failed')`，按类型判会把它们误当成程序错误。
  - **任务代码**：CPU 任务一律经 `compute-runner` 在线程里执行，线程内捕获任务抛出的异常并序列化为 `{ name, message, code?, detail? }` 返回，主线程重建为「任务代码错误」（顺带修好线程里抛的 `AppError` 经结构化克隆丢失错误码的问题）。
  - **程序错误**：既未打基础设施标记、又未命中兜底判别，且来自 Job 代码（游戏或平台的执行体、编排体、任务代码）的 `ZodError`、`TypeError`（无 `cause`）、`RangeError`、`ReferenceError`、`SyntaxError`、构造器恰为 `Error` 的普通错误 → `JOB_EXECUTION_ERROR`（不可重试；确定性代码同样输入必然同样失败），hint「修改代码后以此参数再生产」（代码修改后指纹变化，`actions.retry` 本就是 `JOB_RETRY_BASIS_CHANGED`）。
  - 其余 → `INTERNAL_ERROR`（可重试）。
  - 失败记录的 `detail` 对 `JOB_RESULT_INVALID` 与 `JOB_EXECUTION_ERROR` 写诊断（「名称: 消息」或 issues）；`INTERNAL_ERROR` 不暴露内部信息（ADR-0040），诊断只进日志。三类都以 warn 记日志（事件 `jobs.execution_failed`，带 job_id、尝试号、code、名称与消息），覆盖编排结果校验那条原本无日志的路径。
  - 停机中（引擎已进入 `stopping`）因中止或线程终止产生的错误不分类、不记 FAILED，交给 DBOS 恢复重跑（ADR-0015 §8）。
  - 开跑时参数解析失败（代码改了参数 schema 而指纹相同不可能，但防御）记 `JOB_BASIS_CHANGED`，不再变成 workflow 错误被对账记 `JOB_LOST`。
  - 两个新码登记在 `packages/jobs` 的错误清单与 ADR-0040 的 Job 失败码表。引擎专用码（`JOB_TIMEOUT`、`JOB_LOST`、`JOB_BASIS_CHANGED`、`JOB_RESULT_INVALID`、`JOB_EXECUTION_ERROR` 等）不能经 `ctx.fail` 由业务代码使用。
- 失败记录：`{ code, title, hint?, retryable, detail? }`，另可带按 code 登记的扩展成员（如 `ALBUM_EXPORT_REJECTED` 的 `problems[]`，ADR-0008）；`retryable` 以每次失败记录为准，类型上的只是默认提示。扩展成员只能挂在已登记该扩展的错误码下，失败以纯数据（`{ code, detail?, 扩展成员 }`）经 DBOS 检查点序列化传回，引擎不依赖 `instanceof` 识别错误类（agent 裁决，M3）。
- 来源：`source` 取 `RequestSource`（与审计共用）；子 Job 为 `JOB`，定时提交为 `SCHEDULE`（`source_ref` 指向定时）；父子由 `parent_job_id`、对象动作由 `target` 表达，不另设来源值。
- 已处理：`handled: boolean` 只能对 FAILED 的根标记或取消（`PATCH /jobs/{id}`，批量由前端逐个调用；审计 `JOB_SET_HANDLED`）；新尝试开始时重置为 `false`，新尝试成功自动置 `true`。

### 6. 输出合同

外壳固定（`id`、`type`、`state`、`source`、`attempt`、`result`、`failure`、`outputs`、`cost`、`handled`、`created_at`…，见 ADR-0040 §2.2）；`result` 按类型固定，只能新增可选字段；产件类结果统一含产出件列表 `items[]`（件 id、排名、推荐、达标），导出类含临时文件 `files[]`。成功写入事务同时登记产出 `job_outputs(job_id, ref_kind, ref_id)`（ADR-0012）。「某 Job 的产出」只认 `job_outputs`（批量根的选交登记在根上）；件上的 `producer_job_id` 只用于来源链与件详情。

Job 临时文件（agent 裁决，M3；通道与校验 M3 审查补全）：
- 叶子步骤把字节写到对象 `exports/<job_id>/<name>`；步骤固定返回 `{ value, files }`，`value` 是类型自己的结果，`files` 每项只含 `{ name, media_type, size_bytes }`。
- 文件名在叶子步骤里校验（写对象之前）：同一 Job 内唯一、单段，不含 `/`、`\`、`..`、控制字符，长度 ≤ 128，扩展名与媒体类型一致；ZIP 内的条目路径按同一规则逐段校验。不合格 → 不可重试失败 `EXPORT_OUTPUT_INVALID`（Job 失败码）。
- 引擎先按 `type.result` 校验 `value`，再把 `files[]` 填进平台外壳的 `result.files[]`；成功写入事务登记 `jobs.job_files`（含 `expires_at`），业务钩子不写 `files[]`。
- 公布的 `result_schema`（G3）只描述类型自己的结果；`files[]` 是外壳字段，在 Job 外壳的 schema 里，不在 `result_schema` 里。
- 下载与过期见 ADR-0018。

### 7. 唯一的 DBOS 定时

- `packages/jobs` 内只有一个 DBOS `scheduled` workflow，每分钟依次执行：① 对账（含取消兜底）；② worker 心跳（供 `GET /api/system-status`）；③ 依次调用登记的扫描器（M5 起只有 `schedules.scan(tx, now)`，`now` 取本次 tick 的时钟，ADR-0017），每个扫描器一个事务，一个失败不影响其他，失败合并抛出。
- 扫描器与 Job 类型、队列一起由 host 在装配第二段之后经 `register({ types, queues, scanners })` 交给引擎，再 `freeze`；不在创建引擎时传入（创建时 `schedules` 模块尚未 `build`，ADR-0013 §2「装配前建、冻结后可调用」，agent 裁决，M5）。
- 对账与心跳是引擎内部职责，不是定时表里的行，不能暂停；其余维护任务一律是定时表里的系统定时。
- 每次 tick 在 DBOS 里留下一条工作流记录（每分钟一条，2026-12-23 已累计 3.5 万行）。系统定时 `jobs.purge_ticks` 每天用 `listWorkflows`（工作流名 `erp4.engine_tick`、状态只取 `SUCCESS` 与 `ERROR`、结束早于 30 天前、不读输入）分批取出，再经 `deleteWorkflows` 删除；只取已结束的记录，删不到正在运行的 tick，DBOS 在一个事务里删掉状态、输入、输出与步骤记录；Job 的工作流记录不动（用户 2026-12-23「引擎心跳只保留 30 天,其他先不动」）。
- DBOS 定时不自动补跑（不开 `automaticBackfill`），但重启时回看 30 秒（`startupLookbackMs`），会补响其间漏掉的一次；对账与扫描本身按当前状态处理，多响一次无副作用（M5 审查；第 3 步 integration 用「重启后立即 tick」验证不产生重复 Job）。
- 启动顺序：先建好 DBOS 客户端（`createDbosClient`），再登记定时（`applySchedules`）——启动回看可能让定时立即 tick，此时客户端必须已可用（M5 审查）。

### 8. DBOS 边界

业务代码只能用 `ctx` 暴露的能力；直接 import `@dbos-inc/dbos-sdk` 仅限 `packages/jobs`（lint 禁止其他位置）；禁止后台游离 workflow。

- 队列轮询：DBOS 按队列各自轮询（默认最小 1000 ms，一次三跳的出关要多等约 1.5 s）。只给热点队列（`jobs.compute`、`jobs.orchestration`、`jobs.compute_orchestration`、`jobs.default`）设 200 ms，其余保持默认；测试用 50 ms。是引擎启动参数，不是用户设置；在下一条的连接池问题解决后再验证。
- 连接池（M7）：DBOS 的后台锁事务设了 5 秒空闲超时，开发库 worker 日志里它被「idle-in-transaction timeout」终止 52 次，说明借连接等待或事件循环卡顿超过 5 秒（DBOS 与业务共用一个 10 连接的池，并发 workflow 远多于此）。先测量：worker 心跳记录连接池等待数（`waitingCount`）与事件循环延迟（`monitorEventLoopDelay` 的 p99 与最大值）；按根因二选一——给 DBOS 独立的系统库连接池，或按并发上调池大小。验收：批量出关期间这条日志为 0。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| Temporal | 需独立集群 |
| pg-boss / graphile-worker | 只是队列，没有 workflow 断点续跑 |
| BullMQ | 依赖 Redis |
| 发件箱表 + 后台投递 | DBOS 事务内入队已保证原子，不需要 |
| 按业务种类各设执行模式（ERP3 的产件 / 批量 / 组合 / 普通四种写法各自执行） | 执行只需回答「整段可重跑（一步）」还是「逐步检查点、可派子任务（流程）」：Kiln `execute` / `run`、DBOS step / workflow、Temporal Activity / Workflow、Step Functions Task / 状态机都只有这两种原语；批量、并行、嵌套是流程里的组合。业务种类保留为 `kind`（决定平台配套），执行只有 `LEAF` / `ORCHESTRATED`；嵌套由 `ORCHESTRATED` 派子 Job 实现（用户 2026-11-29「按建议」） |
| `/jobs` 接口放进业务模块（如 `production`） | 会让一个业务模块代管全站 Job（册导出、定时 Job 也经过它）；按 Kiln，接口与引擎同属平台，业务需求经类型的受理钩子与中性引用解决 |

## 后果

- 受理事务与入队原子；崩溃后 DBOS 从检查点恢复。
- 改游戏代码后在途 Job 以「依据已变」失败，符合用户裁定。

## 依据

- Kiln：`ARCHITECTURE.md` §6、ADR-KILN-0002；ERP3：`packages/jobs/src/runtime/engine.ts`、ADR-0003、ADR-0023。
- `@dbos-inc/dbos-sdk` 5.x `DBOSClient.enqueue` 的事务客户端参数（对抗审查核对 `client.d.ts`）。

## 实施说明（M3 第 3 步，agent 自裁）

- 受理顺序：类型存在与可见性 → 防重回放 → `OBJECT_ACTION` 无标志拒绝 → 参数 zod → 调用方前置检查 → 受理钩子 → 建行与入队。前置检查排在参数校验之后：参数不成立时先报 422，二者同时不成立时不先报 412。`via_object_action` 只能用于 `OBJECT_ACTION` 类型且必须带 `target`，否则按接线错误抛出（不是业务错误）。
- Job 临时文件：叶子返回的 `files` 必须恰好是本次执行经 `writeFile` 写入的文件，多写或多报都按 `EXPORT_OUTPUT_INVALID` 失败；`writeFile` 拒绝过的执行即使代码吞掉错误也以该失败结束（与编排「结局由引擎定」同一原则）。写文件的类型的 `result` 须是不含 `files` 键的对象 schema（装配校验），引擎把 `files[]` 并到类型字段旁边。
- 平台对象存储补了 `put`（覆盖写，供同名重跑替换）与 `list(prefix)`（删除用例按前缀列出）；内容寻址对象仍只用 `putIfAbsent` / `putBlob`。
- J12 在物理删除之后仍返回 410：登记行已删时按 Job 外壳 `result.files[]` 里该文件的 `expires_at` 判断；外壳没有这个名字才是 404。
- 失败扩展成员在叶子步骤与编排步骤里都以纯数据存进检查点，编排步骤还原 `AppError` 时带回；`failureOf` 读回后按登记再校验一次。成员未登记或不合 schema 记 `INTERNAL_ERROR`，不让 Job 卡住。

## 任务文件的业务授权（2026-12-23）

产文件类型可声明打开文件时的授权检查。引擎在文件存在且有效时用持久化任务的游戏、参数和受理依据调用检查，拒绝时不得打开存储流。已下线类型拒绝读取。册修订与撤回规则由册模块负责，详见 ADR-0026。
