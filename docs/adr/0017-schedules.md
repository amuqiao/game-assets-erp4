# ADR-0017：定时生产

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

用户：「补货类似于 定时任务 或者循环任务 有条件的执行 job」「定时任务页是用来干嘛的,感觉是用来管理定时任务的,不是用来新增的」「cron 语法是 cli 用的,前端是否提供更友好的设置方式」。ERP3 有运行时定时与代码定时两套接口，已承认是负担；用户裁定「合并为一套」（需求 §9）。DBOS 5.7.0 已有按名字动态注册的定时（`DBOS.createSchedule` / `applySchedules` / `pauseSchedule` / `triggerSchedule` / `backfillSchedule`，带 `cronTimezone` 与 `automaticBackfill`），但它的语义与本 ADR 的规则冲突，用户定时仍不采用，理由见「备选方案」（agent 裁决，M5；M5 审查修订）。

## 决定

### 1. 一套触发器

- 触发来自 `packages/jobs` 唯一的 DBOS 定时（ADR-0014 §7）：每分钟调用经引擎 `register({ scanners })` 交入的 `schedules.scan(tx, now)`（`now` 由引擎给出，与引擎同一时钟，M5 审查），扫描 `schedules.schedules` 中到期且启用的任务，逐个提交 Job（`Idempotency-Key = schedule:<id>:<到期时刻 ISO>`，天然防重）。`schedule:` 是保留前缀：用户请求带以它开头的 `Idempotency-Key` 一律拒绝（M5 审查）。
- 代码声明的系统定时（游戏或模块 `schedules`）启动时同步进同一张表，`origin = SYSTEM`，只读：只能暂停、恢复、立即执行一次。
- 平台级系统定时 `game_id` 为空（`scope = PLATFORM`），表上的唯一约束用 `UNIQUE NULLS NOT DISTINCT`。对账与 worker 心跳不在此表（ADR-0014 §7）。
- 运行时定时 `origin = USER`：在「新建生产」的执行方式里创建，在定时生产页管理。
- 受理来源（M5 审查）：扫描与 `:trigger` 提交的 Job 一律 `source = SCHEDULE`、`source_ref = { SCHEDULE, id }`；扫描的 `request_id = schedule:<id>:<到期时刻>`，`:trigger` 沿用 HTTP 请求的 `request_id`。因为引擎对 `WORKBENCH` / `CLI` 来源拒绝 `INTERNAL` 类型（`packages/jobs` 受理），建或改 `USER` 定时时 Job 类型必须 `PUBLIC` 且不是 `OBJECT_ACTION`，否则 422 `SCHEDULE_JOB_TYPE_NOT_SCHEDULABLE`；系统定时可以用 `INTERNAL` 类型。

**扫描的事务形状**（agent 裁决，M5；M5 审查修订）：

- 选行在保存点之外、一次取全：外层事务先执行 `SELECT id … WHERE state = 'ACTIVE' AND next_run_at <= $now ORDER BY next_run_at, id FOR UPDATE SKIP LOCKED LIMIT $n`，锁住本轮全部到期行（与「立即执行」、修改、暂停互斥，被别人锁住的行留到下一分钟）。不能逐行在保存点里取：同一事务的 `SKIP LOCKED` 不跳过自己锁的行，而保存点回滚会释放其中取的锁，失败行会被反复取出，形成死循环。
- 再对每行开一个保存点：单行报错只回滚这一行并记日志，不影响同一轮的其他行；失败行的锁仍由外层持有，本轮不再处理，下一分钟重试（届时超过宽限即按错过处理）。
- 每行先结算后处理：先结算该定时未结算的响铃（见 §2「结算与连续失败」），再判这次到期；推进 `next_run_at`、写响铃记录与提交 Job 在同一个保存点里。
- 「这次响铃怎么处理」是 domain 层的一张判定表（状态 × 是否错过 × 未结束的响铃 × 条件 → 结果码 + 状态迁移），纯函数、注入 `now` 测试。

**系统定时同步**（agent 裁决，M5）：只由 api 的启动任务做，worker 不同步。按 `(game_id, owner, key)` upsert（部分唯一约束 `UNIQUE NULLS NOT DISTINCT`）：声明里有的写入或更新规则与 Job，**暂停状态保留**，规则没变时保留原 `next_run_at`（M5 审查）；声明消失的行删除。worker 先于 api 起来时扫描只处理已存在的行，缺失的系统定时只会让 `health` 显示超期。装配校验（ADR-0013 §4）保证系统定时引用的 Job 类型存在且不是对象动作、cron 能被同一个 croner 封装解析。

### 2. 规则

| 字段 | 说明 |
| --- | --- |
| `name` | 名称；系统定时取声明里的名字 |
| `rule` | 判别联合：`ONCE { at }`（整分钟、一年内；响过后状态 `DONE` 并保留）/ `RECURRING { cron, timezone }`（5 段 cron，分钟级；`timezone` 是 IANA 时区，接口必填、没有默认值；需求「默认本机时区」由前端满足：表单预填浏览器时区（本机开发即服务器本机），提交时显式带上，M5 审查） |
| `job` | `{ type, params }`：可提交的 `PUBLIC` Job 类型加固定参数（系统定时可用 `INTERNAL`）；不能是对象动作类型 |
| `condition` | 可选，判别联合；首个条件 `ITEMS_STOCK_BELOW { product_id, grade?, threshold }`（由 `items` 服务判定） |
| `state` | `ACTIVE / PAUSED / EXPIRED / DONE`；暂停带原因 `MANUAL / CONSECUTIVE_FAILURES / CONDITION_ERROR / DEFINITION_INVALID` |

**到期计算**（M5 审查、M5 调研）：

- 用 croner，前后端调用同一个封装函数，选项固定为 `{ mode: "5-part", domAndDow: false, fixedTimeRule: "single-value" }`：5 段；日与星期同时给出时按「或」（与 Vixie cron 一致；croner 10 / 11 的选项名是 `domAndDow`，`legacyMode` 已弃用）。`nextRun(now)` 返回 `null`（永不触发）→ `SCHEDULE_RULE_INVALID`。
- 推进：`next_run_at = nextRun(now)`，不从这次到期时刻往后算，所以停机后只响一次、不会连响；恢复与修改从当前时刻重算；`PAUSED` / `DONE` / `EXPIRED` 时 `next_run_at = null`。
- 时区校验：服务端以 `new Intl.DateTimeFormat("en", { timeZone })` 能否构造为准（Node 的 `Intl.supportedValuesOf("timeZone")` 不含 `UTC`、`Asia/Kolkata` 等，不能用它校验）；前端下拉用 `supportedValuesOf` 再补上 `UTC`。
- 夏令时：时、分都是单一值的定时（如 `30 2 * * *`），遇到跳过的本地时刻时顺延到跳过后的第一个有效时刻，遇到重复的本地时刻只响一次；带 `*`、步长或列表的定时跳过不存在的时刻，重复时刻两段都响（UTC 时刻不同，防重键拦不住，接受）。契约向量至少含：`America/New_York` `30 2 * * *` 在 2026-03-08 → 当地 03:00；`30 1 * * *` 在 2026-11-01 只响 1 次；`*/30 1 * * *` 在 2026-11-01 重复时段两段都响。

**每次响铃**：

- 到期宽限 5 分钟：触发时刻晚于到期 5 分钟以上视为错过。错过的循环定时记一条 `MISSED`（`detail` 写错过的次数），不补跑；停机错过的一次性任务记 `EXPIRED`（「已过期未响」）。
- 每次响铃写一条记录 `schedules.runs`，结果码 `SUBMITTED / SKIPPED_RUNNING / CONDITION_FALSE / REJECTED / MISSED / PAUSED / EXPIRED`，带 Job id、`manual` 与 `settled_at`（M5 审查补 `REJECTED`、`MISSED` 与两列）。
- 不叠加：该定时有任何一条未结算、且 Job 未结束的响铃（含人工「立即执行」）→ 不提交，记 `SKIPPED_RUNNING`（agent 裁决，M5；M5 审查明确口径）。
- 受理时的业务拒绝（不是定义问题）记 `REJECTED`（带 problem 的 `code`），计入连续失败；只有 Job 类型消失、类型不是 `PUBLIC`（`USER` 定时）、参数不合 schema 才以 `DEFINITION_INVALID` 暂停（M5 审查，修订 R2）。定义失效同时由配置检查器 `SCHEDULE_DEFINITION_INVALID` 报出（ADR-0013 §3）。
- 条件报错 → 暂停（`CONDITION_ERROR`）并写原因。
- 一次性任务到点时条件不成立或上次未完，同样记为 `DONE`，响铃记录写明原因：一次性只响一次，否则会变成隐形循环（与 ERP3 用户裁定同，agent 裁决，M5）。
- 一次性任务响过后为 `DONE` 并保留（用户裁定）：默认列表不显示、可按状态筛出，执行记录与 Job 可追溯，可手动删除；`DONE` / `EXPIRED` 只允许删除。
- 启用会提交付费 Job 的定时任务即视为授权其费用。

**结算与连续失败**（agent 裁决，M5；M5 审查修订）：

- 结算按响铃逐条做：`job_id IS NOT NULL AND settled_at IS NULL` 的响铃经 `jobs` 服务读 Job 状态，已到终态就写 `settled_at` 与终态；引擎不回调业务。
- 连续失败 = `counted_from` 之后创建、`manual = false`、已结算的响铃，按 `due_at` 倒序数到第一个成功为止的 `FAILED` 与 `REJECTED` 个数；`CANCELED` 跳过（不计数也不清零）；达到 3 → 自动暂停（`CONSECUTIVE_FAILURES`）。比较 `counted_from` 用响铃的创建时刻。
- 修改与恢复把 `counted_from` 重置为当时，之前的响铃不再计入。
- 建或改定时只做定义检查：引擎新增 `checkDefinition(type, params)`（类型存在、可见性、参数 schema），不跑受理钩子；受理钩子里的业务判定留到每次响铃（M5 审查）。

**库存条件怎么数**（agent 裁决，M5）：该产品未删除的件数（给了 `grade` 时只数档位恰好是它的件），含已入册的件。该产品有 `PENDING` 件、产品已停用、或 `grade` 不在当前阶梯里 → 判定报错，按上文暂停为 `CONDITION_ERROR`；不把这些情形当作「库存为 0」去补货。

### 3. 系统定时归属

| 系统定时 | 登记模块 | 范围 | 周期 |
| --- | --- | --- | --- |
| 原件回收（ADR-0018） | `items` | 平台级（原件跨游戏内容寻址去重） | 每日 |
| 证据过期（ADR-0018 §4、0019） | `images` | 每游戏；M4 先写成用例并测试，M5 登记（agent 裁决，M4） | 每日 |
| 音频证据过期（ADR-0042 §7，同 `images.purge_evidence`） | `audio` | 每游戏；未实现，M11 阶段 3 | 每日 |
| Job 临时文件清理（ADR-0018） | `jobs` | 平台级 | 每小时 |
| 操作记录保留期清理（ADR-0021） | `audit`（`modules/audit`） | 每游戏；平台记录永久保留 | 每日 |

- 维护 Job 类型（现有四个，M11 加音频证据清理）都是 `visibility = INTERNAL`，包装已有用例，不出现在新建生产里（agent 裁决，M5）。
- 系统定时的 `health.overdue`：`last_success_at` 早于 `cron.previousRuns(3, now − 宽限)` 的第 3 个时刻即超期；暂停中不算超期（agent 裁决，M5；M5 审查定口径）。

### 4. 接口要点

- `/schedules`（列表按 `scope` 筛，默认本游戏；详情、`PUT` 整体替换、删除）、`:pause`、`:resume`、`/schedules/{id}/runs`。
- 先检查：`POST /schedules?validate_only=true`、`PUT /schedules/{id}?validate_only=true`（ADR-0008 §4），不落库；规则合法性（如 `SCHEDULE_RULE_INVALID`）以它为准。不设 `:validate` 端点。
- 不设 `:preview` 端点：「未来几次时间」是不依赖任何服务端数据的纯函数，由前端计算（ADR-0041 §3）。前端与 `schedules` 模块依赖**锁同一精确版本**的 croner、调用同一套选项的封装函数（前端与服务端各有一个封装：web 不能引用后端模块，两者以契约向量保证一致；系统定时 cron 的装配校验在 `schedules` 的 `build` 里用服务端封装做）；契约测试用同一组向量（规则、时区、起算时刻 → 未来 5 次 UTC 时刻，含上文夏令时向量）同时跑前端预览函数与服务端到期计算，结果必须一致。创建或修改后的真值以服务端返回的 `next_run_at` 为准；浏览器与 Node 时区数据的差异只影响预览文字，不影响执行。
- `:trigger`（立即执行一次，202 + Job）：不检查条件、不检查不叠加、不计入连续失败，记一条 `manual = true` 的响铃；`Idempotency-Key` 可选。暂停中也允许（ADR-0040 S10 没有暂停拒绝码），不改变状态（agent 裁决，M5）。它与扫描在任何先后顺序下都不产生重复的定时 Job：人工先，到期记 `SKIPPED_RUNNING`；扫描先，人工照常提交第二个（M5 审查）。
- 「能否操作」的 `actions` 与受理同一判定（ADR-0010）。
- 表示带 `last_run`（最近一次的结果与 Job 摘要）；系统定时另带 `health`（最近一轮、最近成功、是否超期），系统状态页由此读取。字段见 ADR-0040 §2.6。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 每个用户定时动态注册 DBOS 定时（5.7.0 `createSchedule` / `applySchedules` 等） | 按 5.7.0 实现核对（M5 审查、M5 调研）：① 暂停与修改靠轮询生效（默认 30 秒，`scheduler/scheduler.js` 416 行、`dbos.js` 2021–2024 行），暂停后最多还会再响一次；② 下次时刻只在进程内存里，对外只读得到 `lastFiredAt`（`scheduler.js` 11–28 行），列表、排序与健康都要另算；③ cron 方言不同：日与星期按「且」、跳过的本地时刻不响、重复时刻响两次、支持 6 段秒（`scheduler/crontab.js` 317、479–490、529–566 行），与前端预览用的 croner 对不上；④ 没有一次性规则；⑤ 条件、不叠加、失败计数要写进 `packages/jobs` 的工作流，引擎就得认识业务（ADR-0014 §8）；⑥ `automaticBackfill` 就是补跑（`scheduler.js` 225–235 行），与「错过不补跑」冲突。引擎自己的每分钟 tick 用的正是 DBOS 定时（`packages/jobs/src/engine.ts`），只是不承载用户定时 |
| 两套接口（ERP3） | 用户裁定合并 |
| 补跑错过的响铃 | 停机后可能一次性提交大量付费 Job |

## 后果

- 定时精度为分钟级。
- 新增依赖 croner（ADR-0004「M5 依赖」），服务端与前端同一精确版本；升级时两端同时改，契约测试兜底。
- 定时是无人值守的付费入口：不叠加、连续 3 次失败暂停、不补跑三道防线逐条由 integration 覆盖。

## 依据

- ERP3：ADR-0018、0019、0021；需求基线 §2.9、§9。
- `@dbos-inc/dbos-sdk` 5.7.0：`dist/src/dbos.d.ts`（`createSchedule` … `backfillSchedule`）、`dist/src/dbos.js`、`dist/src/scheduler/scheduler.{d.ts,js}`、`dist/src/scheduler/crontab.js`。
- croner 11.0.1 `dist/croner.d.ts`（M5 调研）。
