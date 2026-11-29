# @erp4/mod-schedules

定时生产（细节层）：一套触发器、用户与系统定时同一张表、每分钟扫描、不叠加、连续失败自动暂停、错过不补跑。规则与理由以 [ADR-0017](../../docs/adr/0017-schedules.md)、[ADR-0012](../../docs/adr/0012-module-map.md)、[ADR-0013](../../docs/adr/0013-layering-and-assembly.md) §2–§4 与 [ADR-0040](../../docs/adr/0040-api-inventory.md) §2.6 为准。

> 状态：M5 完成（2026-11-30）。S1–S3、S6–S11、扫描、系统定时同步与配置检查器已实现；工作台定时生产页、定时抽屉与新建生产的「执行方式」已接通（M5 F1 / F2），种子含 card-lab 补货定时与一次性定时。第 3 步已接线：host 把 `scan` 经引擎 `register({ scanners })` 交给每分钟定时，api 启动任务以展开后的四个系统定时（`jobs.purge_files`、`items.reclaim_blobs`、`images.purge_evidence`、`audit.purge_expired`）调用 `syncSystem`。

## 入口

| 子路径 | 内容 | 谁能用 |
| --- | --- | --- |
| `@erp4/mod-schedules` | 模块 id、`SCHEDULES_ERRORS`、资源 schema（`Schedule`、`ScheduleRun`、`ScheduleInput`、`ScheduleRule`、`ScheduleCondition`、`ScheduleJob`）、枚举（`ScheduleState`、`ScheduleOrigin`、`ScheduleRuleKind`、`ScheduleConditionKind`、`SchedulePauseReason`、`ScheduleRunOutcome`）、`SchedulesService` | host |
| `@erp4/mod-schedules/module` | `schedulesModule`（`depends: ["jobs", "games", "items"]`） | 只有 host |
| `@erp4/mod-schedules/tables` | `schedules` schema 的表 | 只有迁移 |

## 服务（`SchedulesService`）

| 方法 | 用途 |
| --- | --- |
| `scan(tx, now)` | 每分钟扫描（2A）：外层事务一次取全到期行（`FOR UPDATE SKIP LOCKED`），每行一个保存点，先结算再处理到期；由 host 经引擎 `register({ scanners })` 交给 tick（扫描器名 `schedules.scan`） |
| `syncSystem(tx, declared, now)` | 系统定时同步（只由 api 启动任务调用）：按 `(game_id, owner, key)` 写入或更新（名称、规则、Job），暂停保留、规则未变保留 `next_run_at`，规则或 Job 变了重置 `counted_from`；声明消失即删。`declared` 由 host 展开为每行一个游戏（`SystemScheduleRow`，未声明时区填契约里的 `SYSTEM_TIMEZONE`） |
| `cronProblem(cron, timezone)` | 系统定时 cron 的问题文字或 `null`：不是 5 段、croner 拒绝、永不触发、时区未知（`Intl.DateTimeFormat` 能否构造）；系统定时未声明时区时按 `UTC`。host 在装配第二段之后对全部模块与游戏的系统定时调用，一次报全 |

croner 封装（`domain/rule.ts`）：`{ mode: "5-part", domAndDow: false, fixedTimeRule: "single-value" }`，与工作台的封装由契约向量保证一致（ADR-0017 §4）。

## 代码结构

| 位置 | 内容 |
| --- | --- |
| `domain/rule.ts` | croner 封装、`ruleProblem`（一次性整分钟、晚于现在、一年内；循环 5 段、时区可构造、会触发）、`nextDue`（`nextRun(now)`，一次性保持原时刻） |
| `domain/ring.ts` | 「这次响铃怎么处理」判定表 `decideRing`（顺序：连续失败已达 3 → 错过（宽限 5 分钟）→ 定义失效 → 上次未完 → 条件 → 提交）与 `afterSubmission`（受理拒绝记 `REJECTED` 并计入失败，第 3 次立即暂停）；`missedCount` |
| `domain/failures.ts`、`health.ts`、`rules.ts` | 连续失败计数（`CANCELED` 跳过、成功截止）；系统定时 `overdue`（`last_success_at`，从未成功时用 `created_at`）；`actions` 与用例共用的拒绝函数 |
| `application/scan.ts` | 扫描：外层一次锁全到期行，每行一个保存点与上下文（`request_id = schedule:<id>:<到期 ISO>`、`source = SCHEDULE`），先结算后判定，受理在嵌套保存点里，单行报错回滚该行并记日志 |
| `application/commands/*`、`queries.ts`、`views.ts` | S3、S6–S10 写用例；S1、S2、S11 查询；表示（一页固定次数查询：最近响铃、计数响铃、Job 摘要各一次） |
| `application/definition.ts`、`condition.ts` | 定义检查（引擎 `checkDefinition` + `USER` 须 `PUBLIC` 且非对象动作 + 游戏自有类型只属本游戏）；库存条件经 items `countStock` |
| `application/sync-system.ts`、`config-check.ts` | 系统定时同步；配置检查器 `SCHEDULE_DEFINITION_INVALID`（不含 DONE / EXPIRED） |
| `infrastructure/schedule-store.ts` | 全部 SQL |

## 接口

S1 `GET /schedules`、S2 `GET /schedules/{id}`、S3 `POST /schedules`（`validate_only`，201 + `Location`）、S6 `PUT /schedules/{id}`（`validate_only`，两种 200 用 `oneOf`）、S7 `DELETE`（204）、S8 `:pause`、S9 `:resume`、S10 `:trigger`（可选 `Idempotency-Key`，`schedule:` 前缀保留；202 + `Job`，重放 200）、S11 `/schedules/{id}/runs`。字段见 ADR-0040 §2.6；`rule` 与 `condition` 是按 `kind` 判别的联合（`ScheduleRuleKind`、`ScheduleConditionKind` 以字面量出现在联合里）。

## 表（迁移 `migrations/sql/0010_schedules.sql`）

### `schedules.schedules`

| 列 | 说明 |
| --- | --- |
| `id` | UUIDv7 主键 |
| `game_id` | 平台级系统定时为空（只有 `SYSTEM` 可空） |
| `origin`、`owner`、`key` | `USER` / `SYSTEM`；系统定时的声明方（模块或游戏）与键，`SYSTEM` 时必填 |
| `name` | 名称 |
| `rule_kind`、`run_at`、`cron`、`timezone` | `ONCE` 只有 `run_at`；`RECURRING` 只有 `cron` + `timezone`（`CHECK`） |
| `job_type`、`job_params` | 提交的 Job（参数为 JSON 对象） |
| `condition` | `{ kind, product_id, grade?, threshold }` 或空 |
| `state`、`pause_reason`、`pause_detail` | `PAUSED` 当且仅当有暂停原因（`CHECK`） |
| `next_run_at` | 只在 `ACTIVE` 时有值（`CHECK`）；部分索引 `WHERE state = 'ACTIVE'` 供扫描 |
| `counted_from` | 之前创建的响铃不再计入连续失败（修改、恢复时重置） |
| `last_round_at`、`last_success_at` | 系统定时健康 |
| `last_job_id` | 只存 id |
| `created_at`、`updated_at` | |

系统定时唯一：`(coalesce(game_id, ''), owner, key) WHERE origin = 'SYSTEM'`——与 `UNIQUE NULLS NOT DISTINCT` 等价（drizzle 的索引构造器不支持 `NULLS NOT DISTINCT`，做法同 `jobs.jobs_idempotency_key`）；2A 的 upsert 用同一表达式写 `ON CONFLICT`。

### `schedules.runs`

`id`、`schedule_id`（→ `schedules.schedules`，`ON DELETE CASCADE`）、`due_at`、`outcome`（七个结果码，`CHECK`）、`manual`、`job_id`（只存 id）、`detail`、`created_at`、`settled_at`、`job_state`（结算时记下的终态，与 `settled_at` 同空同有）。索引 `(schedule_id, due_at DESC)`、未结算部分索引 `(schedule_id) WHERE job_id IS NOT NULL AND settled_at IS NULL`。

## 测试

- `test/unit/rule.test.ts`：cron 封装（5 段、日与星期「或」、时区、永不触发）、规则校验、契约向量 `test/fixtures/cron-vectors.json`（规则、时区、起算时刻 → 未来 5 次 UTC 时刻，含 ADR-0017 的三个夏令时向量；工作台预览封装要跑同一份）。
- `test/unit/ring.test.ts`：判定表 × 假时钟、连续失败计数、健康、`actions`。
- `test/unit/scan.test.ts`、`use-cases.test.ts`：内存仓储（`test/unit/fakes.ts`）上的扫描、S1–S11 与同步。
- `test/http/routes.test.ts`：路由状态码、头、`validate_only`、保留前缀。
- `test/integration/scan.test.ts`：不叠加（含人工触发、行锁与 `SKIP LOCKED` 并发、两次扫描并发）、防重键重放、连续 3 次失败暂停（`REJECTED` 计入、人工不计、恢复重置）、错过记 `MISSED`、一次性 DONE / EXPIRED、定义失效暂停、单行报错只回滚该行、系统定时并发同步只插一行。
- 装配校验（系统定时 cron 经服务判定、对象动作类型被拒、按游戏展开）在 `apps/server/test/unit`；接线在 `apps/server/test/integration/system-schedules.test.ts`（同步幂等、暂停保留、规则未变保留 `next_run_at`、删声明即删行、平台级 `game_id` 为空、同步 → 到期 → 每分钟任务提交维护 Job → 健康、重启后立即 tick 不重复提交）；约束在 `apps/server/test/integration/migrations.test.ts`。
