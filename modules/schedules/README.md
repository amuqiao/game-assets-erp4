# @erp4/mod-schedules

定时生产（细节层）：一套触发器、用户与系统定时同一张表、每分钟扫描、不叠加、连续失败自动暂停、错过不补跑。规则与理由以 [ADR-0017](../../docs/adr/0017-schedules.md)、[ADR-0012](../../docs/adr/0012-module-map.md)、[ADR-0013](../../docs/adr/0013-layering-and-assembly.md) §2–§4 与 [ADR-0040](../../docs/adr/0040-api-inventory.md) §2.6 为准。

> 状态：M5 第 1 步（合同先行，仅 `m5` 分支）。合同、路由声明、错误码、表与迁移、croner 封装（`domain/rule.ts`）、系统定时 cron 的装配校验已写；S1–S11 的处理函数、`scan` 与配置检查器抛 `Not implemented: M5 2A`，由 2A 实现。

## 入口

| 子路径 | 内容 | 谁能用 |
| --- | --- | --- |
| `@erp4/mod-schedules` | 模块 id、`SCHEDULES_ERRORS`、资源 schema（`Schedule`、`ScheduleRun`、`ScheduleInput`、`ScheduleRule`、`ScheduleCondition`、`ScheduleJob`）、枚举（`ScheduleState`、`ScheduleOrigin`、`ScheduleRuleKind`、`ScheduleConditionKind`、`SchedulePauseReason`、`ScheduleRunOutcome`）、`SchedulesService` | host |
| `@erp4/mod-schedules/module` | `schedulesModule`（`depends: ["jobs", "games", "items"]`） | 只有 host |
| `@erp4/mod-schedules/tables` | `schedules` schema 的表 | 只有迁移 |

## 服务（`SchedulesService`）

| 方法 | 用途 |
| --- | --- |
| `scan(tx, now)` | 每分钟扫描（2A）：外层事务一次取全到期行（`FOR UPDATE SKIP LOCKED`），每行一个保存点，先结算再处理到期；由 host 经引擎 `register({ scanners })` 交给 tick（第 3 步接线） |
| `cronProblem(cron, timezone)` | 系统定时 cron 的问题文字或 `null`：不是 5 段、croner 拒绝、永不触发、时区未知（`Intl.DateTimeFormat` 能否构造）；系统定时未声明时区时按 `UTC`。host 在装配第二段之后对全部模块与游戏的系统定时调用，一次报全 |

croner 封装（`domain/rule.ts`）：`{ mode: "5-part", domAndDow: false, fixedTimeRule: "single-value" }`，与工作台的封装由契约向量保证一致（ADR-0017 §4）。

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

- `test/unit/rule.test.ts`：cron 封装（5 段、日与星期「或」、时区、永不触发）。
- 装配校验（系统定时 cron 经服务判定、对象动作类型被拒）在 `apps/server/test/unit`；约束在 `apps/server/test/integration/migrations.test.ts`。
