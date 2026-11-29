# ADR-0015：Job 引擎：父子、批量、重试与取消

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

用户：「确实需要父子 job」；「重试针对的是自动重试,人工可以重试」，子 Job 粒度续跑、自动重试只在叶子类型，批量「有条目失败就失败……已成功条目的件入库；重试批量时，成功的条目不重跑」（ERP3 ADR-0023）。珠车出关是 CPU 密集（38×42 约 66–71 秒）。

ERP3 在子 Job 等待上踩过三次坑：200ms 轮询；DBOS `recv` 只能在 workflow 层调用，并发等待时循环重收让步骤位置随时序变化、破坏重放；`getResult` 每秒轮询且每次重试是新 workflow；「提交后再 `send`」有崩溃窗口。最终方案「等待步骤内由 LISTEN/NOTIFY 唤醒 + 粗粒度复查」可行。专项审查另指出五个缺口：队列名额死锁、取消崩溃窗口、超时语义、提交子 Job 竞态、付费步骤被 DBOS 步骤重试重发。

## 决定

### 1. 父子与提交

- 编排类型用 `ctx.submitChild(callKey, type, params, { required })` 提交子 Job；`callKey` 在父内唯一且稳定。
- 子 Job 按 `(parent_job_id, call_key)` 唯一：父的多次尝试共用同一个子 Job；重放时找回已有子 Job，不重复受理。
- `submitChild` 事务：按树序（祖先 → 父）`SELECT … FOR UPDATE` 锁住路径；父的当前尝试不是 RUNNING 或有祖先已结束 → 返回 `closed`，不入队。取消也按同一树序加锁，杜绝「取消递归时漏掉新插入的子」。
- 子继承父冻结的执行依据；子不继承父的队列分区键。
- 必需子失败 → 父立即失败并关闭兄弟；可选子失败 → 父可继续。

### 2. 等待：`awaitChildren(callKeys)`

- 是一个 DBOS 步骤：`retriesAllowed` 只针对瞬时数据库错误，不设 `timeoutMS`。
- 循环：先登记关注（子 ids + 父 + 祖先），再读库；任一条件满足即返回：全部结束 / 某个必需子失败（立即返回，由父关闭兄弟）/ 父或祖先已结束（`closed`）/ 截止时间到。否则等待「NOTIFY 唤醒」「30 秒复查」「`DBOS.stepStatus.cancelSignal`」三者先到者。
- 唤醒：`jobs` 状态变化的触发器在同一事务内 `pg_notify(channel, job_id)`；每个 worker 进程一个 LISTEN 连接分发。正确性只看数据库，通知只提速。
- 返回值是可序列化的判别联合（不抛自定义异常，重放不依赖 `instanceof`）。
- 允许并发调用多个 `awaitChildren`：步骤号在调用时同步分配，顺序确定。
- 读库失败不吞：重试用尽即让尝试失败。
- 恢复语义：步骤未写检查点即崩溃时，恢复后整段重跑、重新读库，结果一致。
- 不观察取消信号的代码会在后台继续运行、只是结果被丢弃（DBOS `step.d.ts`），所以等待与计算都必须观察 `cancelSignal`。

### 3. 队列（防死锁）

- DBOS 的工作流从出队到结束一直占用队列名额，长等待不释放。因此：
  - 编排类型放在**编排专用队列**：不设 `globalConcurrency` 与分区限额，只设 `workerConcurrency` 防内存失控；
  - 资源限额（生图全局并发 4、每分钟 50 次）只设在叶子队列；
  - 装配校验：对每个编排类型，沿调用闭包，其队列不得等于任何后代类型的队列，除非该队列没有任何并发或分区限额，违反则启动失败。
- 「同一本册同时只算一份方案」：分配是叶子类型，放在按册分区的叶子队列（`queuePartitionKey = album_id`，`partitionConcurrency = 1`）。
- 字段名对齐 DBOS：`globalConcurrency`、`workerConcurrency`、`rateLimit`、`partitionQueue` + `partitionConcurrency`；分区键由平台在受理时算出。
- 队列的 `workerConcurrency` 不大于线程池线程数（CPU 队列），避免排队时间计入超时。
- CPU 队列 `jobs.compute`（agent 裁决，B2：接入 bead-bus2 时补，出关的搜索、测量是 CPU 叶子，放在 `jobs.default`（并发 8）上会让 8 个子 Job 抢 2 个线程，等线程的时间计入截止）：
  - 由 `jobs` 模块登记，`workerConcurrency` 取 `ERP4_JOBS_COMPUTE_THREADS`（`compute_threads`，默认 2）——api 与 worker 建线程池读的是同一个设置项，并发与线程数由同一个值推出，不另设配置；
  - 只收叶子：编排类型放在这里会在等待子 Job 时占住线程名额，装配校验拒绝（引擎 `freeze`）；只设 `workerConcurrency`，照常参与上面的死锁检查（编排根在 `jobs.orchestration`，CPU 子在 `jobs.compute`，不同队列，不成环）；
  - 游戏经 SDK 声明：Job 类型的 `queue` 只能取 SDK 封闭枚举 `GAME_QUEUES`（目前只有 `jobs.compute`），不写时按执行形态取默认队列（叶子 `jobs.default`、编排 `jobs.orchestration`、批量 `production.batch`）；host 装配第一段校验游戏写的队列在枚举里，单测比对枚举里的队列都已由平台登记；
  - 平台模块自己的 CPU 工作（册导出、件导出的 ZIP 打包）仍在各自的叶子队列上（分区或单并发），不改。

### 4. 复用与人工重试

- 人工重试父 Job：子已 SUCCEEDED → 复用结果与件；FAILED / CANCELED → 给该子开新尝试（尝试号 +1），不新建 Job。子的每次尝试记 `parent_attempt`（开启它的父尝试号），费用汇总按它归属（ADR-0019 §5）。复用前核对参数哈希一致，不一致 → 不可重试失败 `JOB_CHILD_MISMATCH`（防编排里有不确定的参数）。
- 人工重试可指定失败链上任意节点，实际落到失败的根；链上含不可重试节点即拒绝并说明原因（`actions.retry.reason`）。可选子失败而父已成功时拒绝重试该子（「父已完成，重跑不会改变父的结果」）。
- 用条件更新 `(job_id, current_attempt, state = FAILED)` 防双击；新尝试开始时 `handled` 重置为 `false`，成功后自动置 `true`（ADR-0014 §5）。
- 定时提交的 Job 不允许人工重试（由下次到点补上），`actions.retry` 为 `JOB_RETRY_SCHEDULED`。
- 代码指纹与当前代码不符的 Job 不可人工重试：`actions.retry` 为 `JOB_RETRY_BASIS_CHANGED`（「游戏代码已更新」），前端引导「以此参数再生产」（用户裁定）。

### 5. 重试

| 层 | 规则 |
| --- | --- |
| 步骤级（DBOS） | 只用于平台自己的幂等数据库步骤（`shouldRetry` = 瞬时数据库错误）；叶子 `execute` 一律 `retriesAllowed = false` |
| 自动重试（引擎） | 只能声明在叶子类型上：`{ max, backoff, on: [错误码] }`。包装 workflow 中每次执行是一个独立步骤，返回 `{ ok }` 或 `{ err: { code, retryable, cost_known, cost } }`；循环次数只由已检查点的返回值决定（重放安全）；退避用持久化的 `DBOS.sleep`；`cost_known = false` 立即停止；不增加尝试号，次数记在尝试上；每次花费累加到当前尝试 |
| 人工重试 | 见 §4；新尝试号 |
| 永不自动重试 | 不可重试失败、花费不明（`COST_UNKNOWN`）、被取消、超时以外的平台失败 |

退避期间能否被取消立即打断，以集成测试确定（最坏为醒来后的下一个步骤失败）。

### 6. 取消与超时

- **取消**：只能取消根（子 Job 的 `actions.cancel` 为 `JOB_NOT_CANCELABLE`）；一个事务内按树序锁路径，把根与全部未完成后代的副本条件更新为 CANCELED；提交后逐个调用 `DBOSClient.cancelWorkflow`。
- **崩溃窗口兜底**：对账增加唯一的反向动作——副本已终态、DBOS 仍为 ENQUEUED / PENDING → `cancelWorkflow`。
- **迟到写入保护**：叶子开始前、`awaitChildren` 每轮、成功写入事务里，按树序锁路径并检查「本尝试号 + 状态 + 祖先未结束」；祖先已结束则不入库件、不写结果。
- **超时由引擎实现**：受理时冻结 `deadline = min(自身声明, 父的 deadline)`；叶子执行步骤与 `awaitChildren` 按 deadline 竞争；超时后由引擎在步骤里写 FAILED（`JOB_TIMEOUT`，可重试）并关闭子树。不用 DBOS 的 `workflowTimeoutMS` 与步骤 `timeoutMS`（DBOS 超时会把工作流标成取消且无法再写失败原因）。
- `packages/jobs` 禁止调用 DBOS 的 `resumeWorkflow` 与 `forkWorkflow`（取消后的工作流不得被恢复）。
- 批量重试与取消（J8 / J9，M5 审查）：按 ADR-0009 §4 同一请求一个事务、每项一个保存点；引擎补接收调用方 `tx` 的 `retry` / `cancel`。批量开始时先按 id 顺序锁本批 Job 所在树的根（去重后排序），再逐项按单个调用的做法锁各自的树（已持有的行不再等待）：所有写入方都先锁树根，锁 Job 行会与「根 → 后代」的树序成环（M5 实施修正，原写法「本批 Job 行按 id 排序一次加锁」作废）；`cancelWorkflow` 不在事务里调，事务提交后只对成功项执行（与上文「提交后逐个调用」同一做法，崩溃窗口由对账兜底）。

### 7. 批量

- 计划由游戏纯函数 `plan(params)` 在受理时冻结（1–50 条），每条一个子 Job，`callKey = entry:<序号>`。
- 失败容忍度默认 0：有条目失败则批量失败，但不取消其他条目，已成功条目的件入库；重试只补跑失败条目（§4）。
- 选交 `select: ALL | MATCHED`：`MATCHED` 以子产件对冻结的 `target_grade` 的命中（结果里的 `matched`）为准，不读件上当前的档位。`select: MATCHED` 时 `target_grade` 必填（装配与受理校验）。零命中（子 Job 全部成功但无件达标）批量成功、选交为空，Job 详情显示「0 件达标」（用户 2026-11-29「按建议」）；容忍度只计失败的子 Job。重试复用的成功子 Job 中已被删除的件不计入选交，记在结果的 `unavailable` 里。

### 8. CPU 计算

- `ctx.compute(task, input)` 交给 piscina 线程池（线程数 `compute_threads`；主要调用它的游戏叶子放 CPU 队列 `jobs.compute`，§3），`signal = AbortSignal.any([cancelSignal, deadlineSignal])`；中止会终止线程，由 piscina 重建。
- 中途崩溃或步骤重跑时整段重新计算（结果确定，代价最多约 70 秒）。
- 结果写回前检查本尝试仍为 RUNNING；大结果先写库或对象存储，步骤只返回引用。

### M1 验证结论（DBOS 5.7.0，2026-11-29）

- 分区队列：`partitionQueue` 已移除，设了 `partitionConcurrency` 等 `partition*` 参数即为分区队列；入队漏 `queuePartitionKey` 会永远停在 ENQUEUED 而不报错——受理时必须校验分区键（装配校验 + 受理断言）。
- 取消不打断 `DBOS.sleep`：状态立即为 CANCELLED，workflow 到原定唤醒时才退出、后续步骤不再执行；退避期间的取消在界面上立即生效即可。`cancelSignal` 实测取消后 0.1–0.8 秒触发。
- `retriesAllowed: false` 不阻止崩溃恢复：未完成的步骤会整段重跑（付费调用由 `images.calls` 只买一次台账兜住，ADR-0019）。
- 定时与队列：没有装饰器；DBOS launch 之后用 `DBOS.applySchedules` 与 `registerQueue` 登记。
- 禁用清单补充 `rewindWorkflow` / `rewindWorkflows`（与 `resumeWorkflow`、`forkWorkflow` 同禁）。

### M1 实施偏差（2026-11-29）

- 防重唯一约束实现为 `(coalesce(game_id, ''), idempotency_key) WHERE idempotency_key IS NOT NULL`（无键 Job 不互相冲突，语义同 §3）。
- 截止时间存在每次尝试上（人工重试获得新的截止）；子 Job 继承父的截止，父超时时子可能记为 `JOB_TIMEOUT` 而非 CANCELED。
- `awaitChildren` 只返回「全部结束」的结果 `{ kind: "DONE", children }`；必需子失败、树已关闭、超时由引擎直接结束父尝试（效果同 §1、§2），之后的编排代码不再执行，所以不设对应的返回分支。引擎与 SDK 共用同一组 `ChildrenOutcome` / `ChildOutcome` 类型：可选子失败时 `children` 里带它的失败码，被取消时带 `JOB_CANCELED`（引擎登记的码，只出现在等待结果里，不作为尝试的失败码）（M2 对齐）。
- cancel、retry、设置「已处理」自己开事务（提交后要调 DBOS），属于入口。
- 只设 `workerConcurrency` 的队列也参与死锁检查（偏保守）；`priority` 只入库，暂未传给 DBOS。
- 迁移在 M1 第 5 步生成（触发器为手写迁移 `0001_jobs_notify`）；手写建表 SQL 已删除。
- 审查修正（2026-11-29）：
  - 锁序：所有写入先按树序锁路径或整棵树，再写尝试行；`COST_UNKNOWN` 标 PENDING 放在关闭子树之后，不与取消死锁。
  - 编排的结局由引擎定：必需子失败、截止、树已关闭、引擎步骤重试用尽时，结局记在本尝试里，编排代码 catch 后照常返回也不改变；之后的 `ctx` 调用不再执行。
  - 指纹在每次执行（含崩溃恢复）时于 `start` 之后再比对：换代码的 worker 恢复时以条件写入直接记 `JOB_BASIS_CHANGED`，不走步骤（旧检查点会与新步骤名冲突）；写入遇瞬时错误时由对账收尾（`JOB_LOST`，因依据已变也不可人工重试）。
  - 截止：叶子执行前、编排 `step` / `compute` 开始前与成功写入事务里都查截止；`JOB_TIMEOUT` 对人工重试仍可重试，但不进入同一尝试内的自动重试（截止属于尝试，`on` 里列了也不重试，修订 §5「超时以外」的含义）。
  - 编排的 `ctx.progress` 是带瞬时重试的步骤，重放不重写；叶子的 `addCost` 按 `<执行序号>:<第几次>` 键去重（`attempts.cost_keys`），步骤重跑不重复计费（要求同一执行内按确定顺序记费）。
  - 取消提交后 DBOS `cancelWorkflows` 失败只记错误日志、接口照常成功，残留 workflow 由对账取消（§6 崩溃窗口兜底的同一路径）。
  - 引擎先建后登记：`createJobEngine` 不要求类型，`register` 可分多次，`freeze(errors)` 做装配校验；冻结前除 `register` 外的调用一律抛错。host 先建引擎交给模块作 jobs 服务，装配完成后登记并冻结。
  - 新增 `workerHeartbeats(tx)`，系统状态（Y1）经它读心跳，不直接读 `jobs.workers`。

### M4 实施偏差（2026-11-29，M4 第 3 步）

- 批量的编排队列（agent 裁决，M4）：批量 `arts.draw` → 编排产件 `art.draw` → `images.generate` 是三层树，批量与它的条目若同在 `jobs.orchestration`（只设 `workerConcurrency`，按上文偏保守地参与死锁检查）会被装配校验拒绝，而且确有死锁可能（多个批量各占名额、等待排不进来的条目）。因此 production 模块登记批量专用的编排队列 `production.batch`（只设 `workerConcurrency: 16`），游戏批量默认放在这里；条目仍在 `jobs.orchestration` / 叶子队列。死锁规则不变：批量的后代都不在 `production.batch` 上，组合再提交批量这类会回到同一队列的闭包仍由装配校验拒绝。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| workflow 层 `recv` 循环 + 子终态事务里 `sendInTransaction` | workflow 层不能并发等待；每个终态写入点（完成、取消、对账、超时）都得记得发，触发器 NOTIFY 自动覆盖；每轮多一条检查点。若以后用 DBOS Enterprise 的 `suspend` 释放队列名额，再评估 |
| workflow 内 `startWorkflow` 起子工作流 | 跳过受理事务（防重、冻结依据、原料绑定）；人工重试换 workflow id 后无法按 callKey 复用 |
| `getResult` | 每秒轮询；重试是新 workflow |
| 固定间隔轮询 | 浪费且有延迟 |
| DBOS workflow 超时 | 超时后无法写 `JOB_TIMEOUT`，与人工取消不可区分 |

## 后果

- 正确性只依赖数据库状态；通知只影响延迟。
- 编排与叶子分队列，装配时检查死锁风险。

## 依据

- ERP3：ADR-0023、ADR-0036 状态行、`packages/jobs/src/runtime/job-signals.ts`、`engine-run.ts`、`compose.ts`。
- `@dbos-inc/dbos-sdk` 5.6.0：`client.d.ts`（`enqueueInTransaction`、`sendInTransaction`、`cancelWorkflow`）、`step.d.ts`、`wfqueue.d.ts`、`system_database.js`（取消轮询 1 秒）。
- 专项对抗审查（2026-11-28）。
