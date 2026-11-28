# @erp4/jobs

Job 引擎（细节层）。规则与理由以 [ADR-0014](../../docs/adr/0014-job-engine-core.md)（受理、状态、定时）与 [ADR-0015](../../docs/adr/0015-job-tree-retry-cancel.md)（父子、批量、重试、取消）为准，本文只说明入口、表与实现约定。只有本包可以 import `@dbos-inc/dbos-sdk`（Biome）。

## 入口

| 子路径 | 内容 | 谁能用 |
| --- | --- | --- |
| `@erp4/jobs` | `defineJob` / `defineQueue` 与执行上下文类型、`createJobEngine`、`migrateEngine`、平台模块 `jobsModule`（错误码、设置、两个默认队列）、`jobActions` 等领域函数、引擎枚举 | host、提交 Job 的模块、`packages/testkit` |
| `@erp4/jobs/tables` | `jobs` schema 的 Drizzle 表，以及 drizzle-kit 生成不了的 SQL（状态变化触发器 `JOBS_NOTIFY_SQL`）；第 5 步迁移生成前另有 `JOBS_TABLES_SQL` 供测试建表 | 只有迁移与测试 |

## 引擎怎么用

```ts
const engine = createJobEngine({ database, databaseUrl, errors, types, queues, logger, audit });
await engine.connect();        // api 进程：DBOS 客户端（受理、取消、重试）
await engine.launchWorker();   // worker 进程：DBOS、队列、每分钟定时、LISTEN、线程池
await database.transaction((tx) => engine.admit(tx, { game_id, type, params, source, request_id }));
```

- `createJobEngine` 先做装配校验（一次报全，`JobRegistryError`）：类型命名 `<命名空间>.<名称>`、队列已声明、分区队列的类型必须有 `partitionKey`、自动重试只在叶子且 `on` 的码在 `errors` 里、子类型已登记、**队列死锁**（编排类型的队列若有任何限额，不得被其后代类型使用）。
- `validate(request)` 是 `validate_only` 的同一段校验，不写库不入队；`admit(tx, request)` 在调用方事务内完成防重、冻结依据、写 Job / 第 1 次尝试 / `job_inputs`、`enqueueInTransaction`，并记 `JOB_SUBMIT` 审计（子 Job 不记）。业务校验（`lockAlive`、对象状态）由调用方用例在同一事务内、`admit` 之前做。
- `cancel`、`retry`、`setHandled` 是引擎入口，自己开事务（取消要在提交后调 DBOS），审计记在同一事务里；判定与 `readJob(...).actions` 用同一组领域函数。
- `runMaintenance()` 是每分钟定时的同一段工作（对账 → 心跳 → 注入的扫描器），测试与启动任务可直接调用。

## 执行模型

| 件 | 实现 |
| --- | --- |
| 包装 workflow | 一个 `erp4.job_attempt`，workflow id = 尝试 id；`start` 步骤按树序锁路径、条件更新为 RUNNING、核对代码指纹（不符 → `JOB_BASIS_CHANGED`）与截止时间 |
| 叶子 | 每次执行一个步骤（`retriesAllowed: false`），开始前做迟到写入检查；与 `cancelSignal` ∪ 截止时间竞争；返回可序列化的 `{ok}` / `{err: {code, retryable}}` |
| 自动重试 | 引擎循环：按已检查点的返回值决定；`on` 内的码、可重试、花费已知（`COST_UNKNOWN` 立即停）才重试；退避 `backoff_ms * 2^(n-1)`，用 `DBOS.sleep`；次数记在 `attempts.auto_retries` |
| 编排 | `ctx.step`、`ctx.compute`、`ctx.submitChild`、`ctx.awaitChildren` 都先 `DBOS.reserveStep()` 同步占步骤号，并发调用时重放顺序不变；步骤里抛出的错误以值记录，在 workflow 代码里还原成 `AppError` |
| 提交子 Job | 一个事务：按树序锁路径；父尝试不是 RUNNING 或祖先已结束 → 关闭；`UNIQUE (parent_job_id, call_key)` 找回已有子：类型或参数哈希不同 → `JOB_CHILD_MISMATCH`；已成功 → 复用；同一父尝试内结束的 → 重放；否则开新尝试（`parent_attempt` = 父尝试号） |
| 等待子 Job | 一个步骤（只对瞬时数据库错误重试）：先登记关注（子、父、祖先）再读库；全部结束 → 返回；必需子失败 → 父失败 `JOB_CHILD_FAILED`（可重试性随子）并关闭兄弟；父或祖先结束 → 关闭；截止 → `JOB_TIMEOUT`；否则等 NOTIFY / 30 秒复查 / `cancelSignal` |
| 成功写入 | 一个事务：迟到写入检查 → 类型的 `commit(tx, …)`（业务写入、返回产出引用）→ `job_outputs` → 关闭仍在跑的可选子 → SUCCEEDED（第 2 次及以后的尝试成功时 `handled = true`）；`commit` 非瞬时失败则转为失败 |
| 失败与关闭 | 按树序锁路径，条件更新本尝试，取消未结束的后代，提交后逐个 `cancelWorkflow` |
| 取消 | 只能取消根；一个事务内按树序锁整棵树（锁后再读一遍，收进等锁期间新提交的子），未结束节点全部 CANCELED，提交后逐个 `cancelWorkflow` |
| 人工重试 | 可指定失败链上任意节点，落到失败的根；条件更新 `(根, 尝试号, FAILED)` 开新尝试并入队 |
| 截止时间 | 每次尝试打开时冻结 `min(打开时刻 + timeout_ms, 父尝试的截止)`，存在 `attempts.deadline`；不用 DBOS 超时 |
| `ctx.compute` | piscina（每个 worker 一个池），`signal = AbortSignal.any([cancelSignal, deadline])`，中止即终止线程 |
| 唤醒 | `jobs.jobs` 的触发器在状态或尝试号变化的同一事务内 `pg_notify('erp4_job_changed', id)`；每进程一个 LISTEN 连接，断线重连后所有等待者复查 |
| 对账 | 先读副本未结束的尝试，再读 DBOS 进行中的 workflow：副本在跑而 DBOS 已结束 → `JOB_LOST` 并关闭子树；副本已终态而 DBOS 仍在排队或运行 → `cancelWorkflow` |
| 上下文 | 执行在受理请求的 `request_id` 下运行，`source = JOB`、带 `job_id`、`attempt`、`job_type`（ADR-0021 §2） |

禁止调用 DBOS 的 `resumeWorkflow`、`forkWorkflow`、`rewindWorkflow(s)`（单元测试 `dbos-bans.test.ts` 守住）。固定 `applicationVersion` 与 worker 的 `executorID`，改代码重启后在途 workflow 仍被恢复，由代码指纹判为依据已变。

## 表（schema `jobs`）

| 表 | 要点 |
| --- | --- |
| `jobs` | 状态副本（当前尝试的状态）、树（`parent_job_id`、`root_job_id`、`call_key`、`required`）、冻结的 `params` / `params_hash` / `basis`（含 `fingerprint`）、`target_*`、`source` / `source_ref_*` / `request_id`、`current_attempt`、`result`、`failure`、`progress`、`handled`；唯一索引 `(coalesce(game_id, ''), idempotency_key) WHERE idempotency_key IS NOT NULL`，`UNIQUE (parent_job_id, call_key)` |
| `attempts` | id 即 workflow id；`state`、`parent_attempt`、`deadline`、`auto_retries`、`cost`（本尝试自己的花费）、`failure` |
| `job_inputs` / `job_outputs` | 中性引用 `(job_id, [role,] ref_kind, ref_id)`，按引用反查有索引 |
| `job_files` | Job 临时文件（M3 起使用） |
| `workers` | worker 心跳 |

费用：叶子用 `ctx.addCost(micros)` 记在当前尝试；尝试的汇总 = 自身 + 它开启的子尝试的汇总；Job 的费用 = 各尝试汇总之和；合计只取根（`jobCost`、`attemptSummaries`）。

## 测试

- `test/unit`：装配校验（含死锁、分区键）、`actions` 判定、自动重试决策、费用汇总、截止时间、失败记录、指纹、禁用清单。
- `test/integration`（夹具 Job 来自 `@erp4/testkit/jobs`）：`admission`（原子、防重与并发、校验、分区键、表与 DDL 一致）、`execution`（叶子、自动重试与可取消退避、超时、线程池与中止、依据已变、人工重试与已处理）、`tree`（必需 / 可选子、批量、复用、参数漂移、取消递归、迟到写入、父截止、NOTIFY 唤醒、费用汇总）、`maintenance`（对账双向、心跳、扫描器、定时登记、丢通知后的复查）、`crash`（子进程 worker 被杀后恢复，已完成步骤不重做）。
