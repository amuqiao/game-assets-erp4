# @erp4/jobs

Job 引擎（细节层）。规则与理由以 [ADR-0014](../../docs/adr/0014-job-engine-core.md)（受理、状态、定时）与 [ADR-0015](../../docs/adr/0015-job-tree-retry-cancel.md)（父子、批量、重试、取消）为准，本文只说明入口、表与实现约定。只有本包可以 import `@dbos-inc/dbos-sdk`（Biome）。

## 入口

| 子路径 | 内容 | 谁能用 |
| --- | --- | --- |
| `@erp4/jobs` | `defineJob` / `defineQueue` 与执行上下文类型（含钩子类型 `AdmitRequest` / `AdmitDecision` / `SuccessInput` / `SuccessOutput`）、`createJobEngine`（`JobEngine`、`JobRegistration`、`WorkerHeartbeat`）、`migrateEngine`、平台模块 `jobsModule`（错误码、设置、平台默认编排队列 `jobs.orchestration`、默认叶子队列 `jobs.default`、CPU 叶子队列 `jobs.compute` 与计算编排队列 `jobs.compute_orchestration`；CPU 叶子队列并发取 `compute_threads`）、Job 接口 `jobRoutes` 与资源 schema、引用检查器 `jobInputHolders`、`jobActions` 等领域函数、引擎枚举 | host、登记 Job 类型的模块、`packages/testkit` |
| `@erp4/jobs/compute-task` | 线程池任务文件可直接引入的 `move`（重导出 piscina 的 `move`，与池用同一份 piscina；任务文件在 piscina 线程里由 Node 自己剥类型，故此入口只此一项、语法可擦除） | 能依赖引擎的线程池任务文件；不能依赖引擎的（`@erp4/platform` 的 ZIP 任务）改为在任务上声明 `moveResult` |
| `@erp4/jobs/tables` | `jobs` schema 的 Drizzle 表，以及 drizzle-kit 生成不了的 SQL（状态变化触发器 `JOBS_NOTIFY_SQL`，与手写迁移 `0001_jobs_notify.sql` 同一段） | 只有迁移与测试 |

## 引擎怎么用

```ts
const engine = createJobEngine({ database, databaseUrl, logger, audit, storage });  // 先建：host 把它作为 jobs 服务交给模块
engine.register({ types, queues, scanners });   // 装配完成后登记（可分多次）；扫描器随类型一起交来（ADR-0014 §7）
engine.freeze(errors);                // 装配校验并冻结；此前除 register 外的调用一律抛错
await engine.connect();        // api 进程：DBOS 客户端（受理、取消、重试）
await engine.launchWorker();   // worker 进程：DBOS、队列、每分钟定时、LISTEN、线程池
await database.transaction((tx) => engine.admit(tx, { game_id, type, params, source, request_id }));
```

- 建引擎不碰数据库（离线导出 OpenAPI 也建引擎）；`freeze` 做装配校验（一次报全，`JobRegistryError`）：类型命名 `<命名空间>.<名称>`、队列已声明、分区队列的类型必须有 `partitionKey`、自动重试只在叶子且 `on` 的码在 `errors` 里、子类型已登记、**队列死锁**（编排类型的队列若有任何限额，不得被其后代类型使用）、编排类型不得放在 CPU 队列 `jobs.compute`。
- `admit(tx, request)` 在调用方事务内：类型存在与可见性 → 同键先回放或 409（早于任何业务校验，原料已删也照样回放；同键经 `POST /jobs` 也能回放出对象动作 Job）→ `kind = OBJECT_ACTION` 而没带 `via_object_action: true` → 422 `JOB_TYPE_NOT_SUBMITTABLE` → 参数 zod → 调用方前置检查 `precheck(tx)`（对象动作端点的 `If-Match` 与对象状态；同键重放不调用它）→ 类型的受理钩子 `admit(tx, { game_id, type, params, parent })`（登记该类型的模块提供：检查、锁原料，返回要冻结进依据的 `basis` 与 `inputs`）→ 写 Job（依据 = 钩子的 `basis` + 代码指纹）/ 第 1 次尝试 / `job_inputs`（插入去重）→ `enqueueInTransaction`，并记 `JOB_SUBMIT` 审计（子 Job 不记）。`validate(tx, request)` 是 `validate_only`：同一用例在一个总是回滚的保存点里执行（忽略幂等键、不入队），问题与正式提交一致。
- **根受理钩子** `rootAdmit(tx, { game_id, type })`（ADR-0019 §1，M4 第 2A 步为 `images.generate` 补的最小合同）：冻结时按调用闭包（类型自身 + 沿 `childTypes` 的全部后代，与死锁检查同一份 `descendantTypes`）算出每个类型闭包里声明了它的类型（按名字排序）；受理根时（含 `validate_only`）在前置检查之后、根类型自己的受理钩子之前逐个调用，抛 AppError 即拒绝受理，返回的 `basis` 并进根的依据（根自己钩子的键优先），由整棵树继承。
- 子 Job 的受理钩子在 `submitChild` 锁住路径之后、建行之前调用（`parent` 带父冻结的依据，子的依据里父的键优先）；失败子被重开时再调用一次（重新检查并锁原料，`inputs` 去重补登，依据不变）。钩子抛出的 AppError 使父以该码失败。
- 成功钩子 `commit(tx, { job_id, game_id, attempt, params, basis, result })`：`result` 是执行返回的引用；钩子返回 `{ result, outputs }`，引擎按类型的 `result` schema 校验后写入并按 `outputs` 数组的顺序登记 `job_outputs`（数组下标即 `position`）。没有 `commit` 的类型，执行的返回值就是结果。
- Job 接口（ADR-0040 J1–J3、J5–J9、J11、J12）在 `src/interface/`：`jobRoutes({ engine, database, registry, errors })` 对全部已登记类型通用，由 host 装进 `jobs` 模块（同 Kiln 的 host 以全部类型装配一次 `jobs_router`）。外壳的 `outputs.first`、`source_ref` 是中性引用；列表的 `actions` 与详情同一判定，一页固定次数查询算出。提交只接受本游戏声明的类型与平台模块类型。
- **对象动作提交**：对象动作端点调 `admit` / `validate` 时带 `via_object_action: true`、`target: { kind, id, action }`（参数 = 路径里的对象 id + 请求体，受理时解析出的东西放进钩子返回的 `basis`）与可选的 `precheck`；标志只能用于 `OBJECT_ACTION` 类型且必须带 `target`，否则是接线错误（抛普通 Error）。`validate_only` 忽略幂等键，所以前置检查总会执行。
- **Job 临时文件**（ADR-0014 §6、ADR-0018）：`defineJob({ ..., execution: "LEAF", files: true, execute })`（`FilesLeafJobType`），执行拿到 `ctx.writeFile(name, mediaType, bytes) → JobFile`，返回 `{ value, files }`。`writeFile` 先用 SDK 的 `exportFileProblems` 校验文件名（同一次执行内唯一、单段、无控制字符、≤128 字符、扩展名与媒体类型一致），不合格 → 不可重试失败 `EXPORT_OUTPUT_INVALID`，什么也不写；被拒后即使代码 catch 住继续，这次执行仍以该失败结束。合格则写对象 `exports/<job_id>/<name>`（覆盖写：步骤重跑写同名对象即替换，幂等）。返回的 `files` 必须恰好是本次写入的文件（名称、媒体类型、大小一致），否则 `EXPORT_OUTPUT_INVALID`。`value` 按类型的 `result` 校验（有 `commit` 时交给 `commit`，它看不到 `files`）；成功事务在结果校验之后登记 `jobs.job_files`（`expires_at` = 成功时刻 + 24 h，`FILE_TTL_MS`），把 `files[]`（含 `expires_at`）并到 `result` 里类型自己的字段旁边。装配校验要求这类类型的 `result` 是不含 `files` 键的对象 schema。
- J12 `GET /jobs/{job_id}/files/{name}`：先按游戏取 Job（别的游戏的 Job → 404 `NOT_FOUND`），再 `engine.openFile(tx, job_id, name)`：有登记且未过期时，读取入库 Job 并查询当前注册类型，在调用者事务内执行该类型的 `authorizeFile(tx, request)`，成功后才打开对象流。`request` 的 `job_id`、`game_id`、`params`、`basis`、`file` 来自入库事实；挂点可通过业务合同重新核对分发资格并加锁，抛错立即拒绝。没有业务授权要求的产文件类型可省略挂点；类型已移除报 `JOB_TYPE_NOT_FOUND`，已不产文件报 `JOB_FILE_NOT_FOUND`。成功后流式转发，`Content-Disposition: attachment; filename="<ASCII 回退>"; filename*=UTF-8''<百分号编码>`（RFC 6266 / 8187）；登记已过期 → 410 `JOB_FILE_EXPIRED`；登记已被删除时按 Job 外壳 `result.files[]` 的 `expires_at` 仍判 410，外壳没有这个名字 → 404 `JOB_FILE_NOT_FOUND`。下载不删除文件。
- J7 经 `setHandled`（自开事务，提交后读回）；J8 / J9 经 `retryEach(tx, ids, gameId)` / `cancelEach(tx, ids, gameId)`（M5 2E，ADR-0009 §4、ADR-0015 §6）：调用方的一个事务，先按 id 顺序锁本批 Job 所在树的根，再每个 Job 一个保存点调 `retryIn` / `cancelIn`；他游戏的 Job 为 `NOT_FOUND`；`cancelEach` 只返回成功项的工作流，路由在提交后交给 `cancelWorkflows`（失败只记日志，由对账兜底）。207 的逐项结果由平台 `batchResults` 生成。
- `purgeExpiredFiles()`：24 小时物理删除用例；维护 Job 类型 `jobs.purge_files`（`purgeFilesJob(engine)`，`INTERNAL`，由 host 绑定引擎时加入 `jobs` 模块）包装它，系统定时 `PURGE_FILES_SCHEDULE`（平台级、每小时）写在 `jobsModule`，由 api 启动同步（M5 第 3 步）。① 一个事务内 `FOR UPDATE SKIP LOCKED` 锁住过期的 `job_files` 行 → 删对象 → 删行；② 列出 `exports/` 下修改时间早于 24 小时、没有登记的孤儿对象（尝试失败、成功事务被拒、写完未登记就崩溃），其 Job 不存在或已终态才删（`SKIP LOCKED` 锁住这些 Job，删除期间重试开不了新尝试；仍在排队或运行的 Job 的对象保留）。返回 `{ files, orphans }`。
- **失败扩展成员**（ADR-0014 §5）：执行代码抛 `new AppError(code, { extensions: { problems } })`，`storedErrorOf` 只在该成员登记于 `FAILURE_EXTENSIONS`（`problems[]` 只在 `ALBUM_EXPORT_REJECTED` 下）时以纯数据存进 `StoredError.extensions`，未登记或不合 schema → `INTERNAL_ERROR`；编排步骤的错误经检查点还原成 `AppError` 时带回扩展成员；`failureOf` 从检查点读回后再按登记校验一次，写进 `failure.problems`（J2、J11 可见）。全程不依赖 `instanceof` 识别检查点里的错误。
- `jobInputHolders(engine, "ITEM")`：引用检查器，未结束的 Job 绑定为输入的对象即被它持有（删除时列出）。
- `cancel`、`retry`、`setHandled` 是引擎入口，自己开事务（取消要在提交后调 DBOS），审计记在同一事务里；判定与 `readJob(...).actions` 用同一组领域函数。取消提交后 DBOS 调用失败只记错误日志、接口照常成功（副本已是 CANCELED），由对账取消残留的 workflow。
- 批量（J8 / J9，ADR-0015 §6，M5）用接收调用方事务的 `retryIn(tx, job_id, node?)` 与 `cancelIn(tx, job_id)`：每项一个保存点；`cancelIn` 返回要取消的 workflow，调用方在事务提交后只对成功项调 `cancelWorkflows(ids)`（失败只记日志，由对账兜底）。`cancel` / `retry` 就是「一个事务 + 这两步」。
- `checkDefinition(type, params)`（ADR-0017 §2）：定时的定义检查，只查类型存在（`JOB_TYPE_NOT_FOUND`）与参数 schema（`VALIDATION_FAILED`，指针在 `/params` 下），返回 `{ visibility, kind }` 由调用方判；不跑受理钩子、不读库。
- `jobSummaries(tx, ids)`（ADR-0040 §1.3 `JobSummary`）：一次查询读多个 Job 的摘要（类型、状态、创建与结束时刻、失败码与标题），不存在或格式不对的 id 略去；定时的响铃记录与结算用它（M5 2A）。
- 每分钟定时依次：对账 → 心跳 → 登记的扫描器（`scan(tx, now)`，`now` 取本次 tick 的引擎时钟，同一 tick 的扫描器相同；每个一个事务，一个失败不影响其他、失败合并抛出）。worker 启动时先建 DBOS 客户端再 `applySchedules`（启动回看可能立即 tick）。扫描器重名是装配问题。
- 类型可带 `steps: [{ key, title }]`（ADR-0027，M5）：G3 原样公布，`freeze` 校验键唯一、标题非空。
- `purgeTicks()`（ADR-0014 §7）：删除已结束（`SUCCESS`、`ERROR`）且结束早于 30 天前的 `erp4.engine_tick` DBOS 记录。`application/purge-ticks.ts`：经 `listWorkflows({ workflowName, status, completedBefore, limit, loadInput: false, loadOutput: false })` 分批（500）取出，再 `deleteWorkflows(ids)`，取到不足一批即停；Job 的工作流记录不动。DBOS 客户端是端口 `TickPurgeClient`（单测用假实现，`test/unit/purge-ticks.test.ts`）。维护 Job 类型 `jobs.purge_ticks`（`purgeTicksJob(engine)`，`INTERNAL`）与系统定时 `PURGE_TICKS_SCHEDULE`（平台级、每天）同 `jobs.purge_files` 的接法。
- `workerHeartbeats(tx)` 读 worker 心跳（`GET /api/system-status` 用它，不直接读表）。
- `runMaintenance()` 是每分钟定时的同一段工作（对账 → 心跳 → 注入的扫描器），测试与启动任务可直接调用。

## 执行模型

| 件 | 实现 |
| --- | --- |
| 包装 workflow | 一个 `erp4.job_attempt`，workflow id = 尝试 id；`start` 步骤按树序锁路径、条件更新为 RUNNING、核对代码指纹（不符 → `JOB_BASIS_CHANGED`）与截止时间。`start` 有检查点，所以每次（含崩溃恢复）执行都在 workflow 代码里再比对一次指纹：换了代码的 worker 恢复时直接以条件写入记 `JOB_BASIS_CHANGED`（不可重试），不跑任何后续步骤 |
| 叶子 | 每次执行一个步骤（`retriesAllowed: false`），开始前做迟到写入检查与截止检查（已过截止 → `JOB_TIMEOUT`，不发出执行）；与 `cancelSignal` ∪ 截止时间竞争；返回可序列化的 `{ok}` / `{err: {code, retryable}}`；`ctx.addCost` 按键 `<执行序号>:<第几次>` 去重，步骤重跑不重复计费 |
| 自动重试 | 引擎循环：按已检查点的返回值决定；`on` 内的码、可重试、花费已知（`COST_UNKNOWN` 立即停）才重试，`JOB_TIMEOUT` 即使列在 `on` 里也不重试；退避 `backoff_ms * 2^(n-1)`，用 `DBOS.sleep`；次数记在 `attempts.auto_retries` |
| 编排 | `ctx.step`、`ctx.compute`、`ctx.progress`、`ctx.submitChild`、`ctx.awaitChildren` 都先 `DBOS.reserveStep()` 同步占步骤号，并发调用时重放顺序不变；`step` / `compute` 开始前查截止并与截止竞争；步骤里抛出的错误以值记录，在 workflow 代码里还原成 `AppError`。**结局由引擎定**：必需子失败、截止、树已关闭、引擎步骤重试用尽时，结局记在本尝试的闭包里，编排代码 catch 后照常返回或改抛别的错误都不改变它，之后的 `ctx` 调用一律不再执行。`ctx.progress` 是带瞬时重试的步骤，重放不重写 |
| 提交子 Job | 一个事务：按树序锁路径；父尝试不是 RUNNING 或祖先已结束 → 关闭；`UNIQUE (parent_job_id, call_key)` 找回已有子：类型或参数哈希不同 → `JOB_CHILD_MISMATCH`；已成功 → 复用；同一父尝试内结束的 → 重放；否则开新尝试（`parent_attempt` = 父尝试号） |
| 等待子 Job | 一个步骤（只对瞬时数据库错误重试）：先登记关注（子、父、祖先）再读库；全部结束 → 返回 `{ kind: "DONE", children }`（与 SDK 同一类型；可选子失败带失败码，取消带 `JOB_CANCELED`）；必需子失败 → 父失败 `JOB_CHILD_FAILED`（可重试性随子）并关闭兄弟；父或祖先结束 → 关闭；截止 → `JOB_TIMEOUT`；否则等 NOTIFY / 30 秒复查 / `cancelSignal` |
| 成功写入 | 一个事务：迟到写入检查 → 截止检查（过了 → `JOB_TIMEOUT`）→ 类型的 `commit(tx, …)`（业务写入、返回产出引用）→ 写文件的类型登记 `job_files` 并把 `files[]` 并进结果 → `job_outputs` → 关闭仍在跑的可选子 → SUCCEEDED（第 2 次及以后的尝试成功时 `handled = true`）；只有 `commit` 的非瞬时失败转为业务失败（事务回滚），其余错误按引擎错误抛出 |
| 失败与关闭 | 按树序锁路径，条件更新本尝试，取消未结束的后代，提交后逐个 `cancelWorkflow`；`COST_UNKNOWN` 的花费标 PENDING 放在关闭子树之后（所有写入一律先树后尝试行，不与取消死锁） |
| 取消 | 只能取消根；一个事务内按树序锁整棵树（锁后再读一遍，收进等锁期间新提交的子），未结束节点全部 CANCELED，提交后逐个 `cancelWorkflow` |
| 人工重试 | 可指定失败链上任意节点，落到失败的根；条件更新 `(根, 尝试号, FAILED)` 开新尝试并入队 |
| 截止时间 | 一次定下：`min(deadline_cap, coalesce(started_at, 现在) + timeout_ms)`，从开跑起算，排队不计；`deadline_cap` 是提交子 Job 时父尝试的截止（绝对上界）。存在 `attempts.deadline`；不用 DBOS 超时。排队中就已过父截止 → `JOB_TIMEOUT`「排队中，父 Job 的截止时间已到」，运行中超过 → 「运行中超过截止时间」。`awaitChildren` 用时钟定时器与父截止竞争 |
| 失败分类（ADR-0014 §5） | 按来源而不按消息文字：`InfrastructureError`（ctx 能力与连接池错误，`infrastructureCall` 包裹）与 `isInfrastructureError`（移植自 DBOS `retriablePostgresException`：SQLSTATE 08/53/57 与 40001/40003/25P03/40P01，排除 57014；Node errno；`TimeoutError`；沿 cause 与 errors 递归）→ `INTERNAL_ERROR`，可重试。执行体里的程序错误（`ZodError`、`TypeError`、`RangeError`、`ReferenceError`、`SyntaxError`、构造器恰为 `Error`，线程内抛出的按 `TaskCodeError` 名字判）→ `JOB_EXECUTION_ERROR`，不可重试、`detail` 带截断到 500 字符的诊断。四处结果边界（叶子结果、`commit` 返回、编排返回、步骤返回）`safeParse` 不过 → `JOB_RESULT_INVALID`，`detail` 带路径。游戏不得用 `ctx.fail` 或 `GameFailure` 返回引擎专用码（`ENGINE_ONLY_CODES`）。每次失败记一条 `jobs.execution_failed` 日志 |
| `retryable` 传播 | `AppFailure` 带 `retryable`；`ChildOutcome` 的 FAILED / CANCELED 带 `retryable`；父因必需子失败而失败时可重试性随子；批量因某条不可重试而失败时仍报该条的码，`retryable: false` |
| 出队顺序 | DBOS 按 `priority ASC, created_at ASC` 出队：`(priority − 1) × 2^27 + (父编排尝试的 run_seq mod 2^27)`，先开跑的父的子先跑，避免多个父的子交错饿死；`run_seq` 取自序列 `jobs.orchestration_run_seq`，在编排的 `markRunning` 时领取；根与人工重试没有 `run_seq` |
| 队列 | 平台四个：`jobs.orchestration`、`jobs.default`、`jobs.compute`、`jobs.compute_orchestration`（编排大量 `ctx.compute` 子的编排，并发 = 线程数 × 2，叶子不得放这里）；热队列 DBOS 轮询 200 ms（`queuePollingMs` 可整体覆盖，测试用） |
| 时钟 | 引擎的「现在」与定时器都走 `EngineClock`（`now` + `timer(atMs, fire)`，触发时再核对时钟）；测试用 `@erp4/testkit/jobs` 的 `TestClock.advance` 推进并触发定时器，不按真实时间等 |
| 停机 | `engine.shutdown()` 先置 `stopping`：被中止或终止的执行不记为 FAILED（`park()` 挂起，等下一个 worker 恢复）。DBOS 5.7 的 `shutdown` 不等 workflow，也没有停止出队接口，所以 worker 入口先排空在途的外发请求（生图与文本共用一个 180 s 预算），再 `engine.shutdown()`；`ecosystem.config.cjs` 的 `kill_timeout` = 该预算 + 20 s |
| 连接池 | DBOS 用独立 `pg.Pool`（`systemPoolMax`，默认 10；DBOS 不会结束传入的池，引擎在 `shutdown` 里结束）：它的后台任务锁在空闲事务 5 s 后会被服务端终止，不能与业务突发争同一个池。worker 每分钟记 `jobs.worker_health`（业务池 total / idle / waiting、采样期内排队峰值、事件循环延迟 p99 / max） |
| `ctx.compute` | piscina（每个 worker 一个池），`signal = AbortSignal.any([cancelSignal, deadline])`，中止即终止线程；任务的 `transfer(input)` 作为 piscina 的 `transferList`（输入缓冲转移不复制），任务文件用 `@erp4/jobs/compute-task` 的 `move` 转回结果，或在任务上声明 `moveResult: true`：池改为运行引擎的 `compute-runner.ts`（加载任务文件的导出、执行，再 `move` 返回值）（ADR-0014 §4） |
| 平台叶子合同（ADR-0014 §4，M4 第 1 步；不经 SDK 给游戏，`test/unit/contexts.test.ts` 守住） | `ctx.deadline_ms`：本尝试冻结的截止时刻（毫秒，没有为 `null`）；`ctx.guard(tx)`：在调用方事务里按引擎锁序锁本 Job 路径，尝试已取消 / 已结束 / 不再是当前尝试时抛 `AttemptClosedError`，叶子执行据此以「已关闭」结束（发送前先 `guard` 再锁本模块的行）；`ctx.recordCost(tx, { job_id, attempt, key, cost })`：在调用方事务里把费用记到指定尝试，按 `key` 去重（键不得是 `addCost` 的 `<n>:<m>` 形状），随调用方事务回滚。`test/integration/platform-leaf.test.ts` |
| 唤醒 | `jobs.jobs` 的触发器在状态或尝试号变化的同一事务内 `pg_notify('erp4_job_changed', id)`；每进程一个 LISTEN 连接，断线重连后所有等待者复查 |
| 对账 | 先读副本未结束的尝试，再读 DBOS 进行中的 workflow：副本在跑而 DBOS 已结束 → `JOB_LOST` 并关闭子树；副本已终态而 DBOS 仍在排队或运行 → `cancelWorkflow` |
| 上下文 | 执行在受理请求的 `request_id` 下运行，`source = JOB`、带 `job_id`、`attempt`、`job_type`（ADR-0021 §2） |

禁止调用 DBOS 的 `resumeWorkflow`、`forkWorkflow`、`rewindWorkflow(s)`（单元测试 `dbos-bans.test.ts` 守住）。固定 `applicationVersion` 与 worker 的 `executorID`，改代码重启后在途 workflow 仍被恢复，由代码指纹判为依据已变。

## 表（schema `jobs`）

| 表 | 要点 |
| --- | --- |
| `jobs` | 状态副本（当前尝试的状态）、树（`parent_job_id`、`root_job_id`、`call_key`、`required`）、冻结的 `params` / `params_hash` / `basis`（含 `fingerprint`）、`target_*`、`source` / `source_ref_*` / `request_id`、`current_attempt`、`result`、`failure`、`progress`、`handled`；唯一索引 `(coalesce(game_id, ''), idempotency_key) WHERE idempotency_key IS NOT NULL`，`UNIQUE (parent_job_id, call_key)` |
| `attempts` | id 即 workflow id；`state`、`parent_attempt`、`deadline`、`auto_retries`、`cost`（本尝试自己的花费）、`cost_keys`（已计入的花费键）、`failure` |
| `job_inputs` | 中性引用 `(job_id, role, ref_kind, ref_id)`，按引用反查有索引；插入去重，多件角色的顺序只从参数推出 |
| `job_outputs` | 中性引用 `(job_id, ref_kind, ref_id)` + `position`（登记方给定的顺序，从 0 起，`UNIQUE (job_id, position)`）；按引用反查有索引；外壳 `outputs.first` 取 `position` 最小的那条 |
| `job_files` | Job 临时文件 `(job_id, name)`：`media_type`、`size_bytes`、`storage_key`（`exports/<job_id>/<name>`）、`expires_at`；只由成功事务写入，`purgeExpiredFiles` 删除 |
| `workers` | worker 心跳 |

费用：叶子用 `ctx.addCost(micros)` 记在当前尝试；尝试的汇总 = 自身 + 它开启的子尝试的汇总；Job 的费用 = 各尝试汇总之和；合计只取根（`jobCost`、`attemptSummaries`）。

## 测试

- `test/unit`：装配校验（含死锁、分区键）、引擎生命周期（先建后登记、冻结前调用抛错）、`actions` 判定、自动重试决策（含 `JOB_TIMEOUT` 不重试）、费用汇总、截止时间、失败记录、指纹、禁用清单。
- `test/integration`（夹具 Job 来自 `@erp4/testkit/jobs`）：`files`（写入与登记、`files[]` 外壳、带 `commit` 的路径、文件名校验失败、吞掉拒绝仍失败、返回未写入的文件、过期 410（删除前后）与删除用例含孤儿）、`object-action`（`POST /jobs` 拒绝对象动作、标志放行、同键回放、前置检查在回放之后与钩子之前、`validate_only` 也经过它）、`admission`（原子、防重与并发、校验、分区键、表与迁移一致）、`races`（失败与取消同时到达不死锁、花费键去重）、`signals`（LISTEN 失败不泄漏连接）、`execution`（叶子、自动重试与可取消退避、超时、退避越过截止、编排步骤越过截止、进度步骤、commit 拒绝、线程池与中止、依据已变、人工重试与已处理、定时登记）、`tree`（必需 / 可选子、批量、复用、参数漂移、取消递归、迟到写入、父截止、NOTIFY 唤醒、费用汇总、编排吞掉结局、三层树的完成 / 孙失败沿链失败 / 取消递归）、`maintenance`（对账双向与报告、取消后 DBOS 失败、心跳、扫描器、丢通知后的复查）、`failure-classes`（四类基础设施故障、程序错误、四处结果边界）、`deadline`（从开跑起算、排队中父截止）、`priority`（出队顺序）、`crash-recovery`（独立子进程 worker：计算中 SIGKILL / SIGTERM、等待子 Job 时 SIGKILL，恢复后全树 SUCCEEDED、结果与不中断的一次相同、只有被打断的叶子重算；超时诊断带每个节点的 Job 与 DBOS 状态）、`crash`（子进程 worker 被杀后恢复，已完成步骤不重做；换代码恢复 → `JOB_BASIS_CHANGED`；写完文件后被杀，重跑覆盖同名对象、只登记一次）；`execution` 另含失败扩展成员经叶子与编排步骤检查点往返。
