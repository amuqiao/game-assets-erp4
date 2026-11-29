# @erp4/mod-audit

操作记录接口与保留期（细节层）。规则与理由以 [ADR-0021](../../docs/adr/0021-audit-log.md)、[ADR-0012](../../docs/adr/0012-module-map.md) 与 [ADR-0040](../../docs/adr/0040-api-inventory.md) §2.9 为准。

> 状态：M5 完成（2026-11-30）。U1–U4、保留期清理 Job 类型 `audit.purge_expired` 与每游戏系统定时已实现；系统定时由 api 启动同步（M5 第 3 步）；工作台操作记录页与详情「操作记录」节已接通（M5 F1 / F2）。

## 入口

| 子路径 | 内容 | 谁能用 |
| --- | --- | --- |
| `@erp4/mod-audit` | 模块 id、`AUDIT_ERRORS`、资源 schema（`AuditRecord`、`AuditSettings`）、枚举 `AuditAction`（取自平台 `AUDIT_ACTIONS`）、`AuditExportFormat` | host |
| `@erp4/mod-audit/module` | `auditModule`（`depends: ["jobs"]`：保留期清理是 Job 类型）、`auditParts`（测试同用）、`AUDIT_RETENTION_JOB_TYPE`、`AUDIT_RETENTION_SCHEDULE`、`AUDIT_EXPORT_MAX_RECORDS` | 只有 host |
| `@erp4/mod-audit/tables` | `audit.settings` | 只有迁移 |

写入端口 `audit.record`、`audit.records` 表与查询函数在 `packages/platform`；本模块读写记录只经平台的端口与查询函数，不直接写 SQL（依赖规则 `tables-only-migrations` 禁止引用任何包的 `tables.ts`）。运行时依赖 microdiff 1.6.0（`changes` 差异）、papaparse 5.7.1（CSV 导出），用于 2D。

## 接口

U1 `GET /audit-records`（`scope`、`occurred_at_from/to`、`object_kind[]`、`object_id`、`action[]`、`source[]`、`request_id`、`job_id`；sort ∈ `occurred_at`）、U2 `GET /audit-records/export`（同筛选 + `format`，`text/csv` 或 JSON 数组；超上限 422 `AUDIT_EXPORT_TOO_LARGE`，在写出任何字节之前）、U3 `GET /audit-settings`、U4 `PUT /audit-settings`（`retention_days: null | 7–3650`）。

## 表 `audit.settings`（迁移 `migrations/sql/0011_audit.sql`）

`game_id` 主键、`retention_days`（`CHECK 7–3650`，非空）、`updated_at`。没有行 = 永久保留（接口里 `retention_days: null`），所以 `PUT null` 删行。

## 实现要点

| 部分 | 位置 | 要点 |
| --- | --- | --- |
| `changes[]` | `domain/changes.ts` | microdiff 1.6.0 + 适配：路径转 RFC 6901 JSON Pointer（`~` → `~0`、`/` → `~1`）；路径经过数组时截到数组，整组记一条；缺失的一侧读作 `null`；`__proto__` 键为已知边界（ADR-0021 §3） |
| U1 | `application/records.ts` | 平台查询函数 `listAuditRecords`；默认 `-occurred_at`，同时刻按 id 同方向；`scope = PLATFORM` 即 `game_id IS NULL`；时间区间左闭右开；`job_id` 按文本比较（格式不对即无结果） |
| U2 | `application/export.ts`、`export-format.ts`、`infrastructure/snapshot.ts`、`interface/routes.ts` | 事务第一条语句 `SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`，再设本事务的 `statement_timeout`（30 s）与 `idle_in_transaction_session_timeout`（60 s）；快照里先计数，超过 `AUDIT_EXPORT_MAX_RECORDS`（10 万）在写响应头前 422；否则 `reply.hijack()` 后按 `(occurred_at, id)` 键集每批 1000 条边取边写（等 `drain`）；事务提交后才 `end()`，任何失败（查询、超时、客户端断开）`reply.raw.destroy()` 并回滚、再抛出由 Fastify 记日志；PostgreSQL 结束会话时 pg 在借出连接上发的 `error` 事件由平台 `database.transaction` 接住并让导出的事务失败。进程内同一时间一个导出，后来的排队等。CSV：BOM、首批带表头、批间 `\r\n`、`escapeFormulae` = `/^[=+\-@\t\r＝＋－＠]/`，`changes` 为一格 JSON；JSON：一个数组 |
| U3 / U4 | `application/settings.ts`、`infrastructure/settings-store.ts` | 无行即 `null`；`PUT null` 删行；同游戏写入按咨询锁串行；记 `AUDIT_SETTINGS_UPDATE`（before / after 为 `{ retention_days }`） |
| 保留期清理 | `interface/jobs.ts`、`application/retention.ts` | `audit.purge_expired`：`INTERNAL`、`PLAIN`、叶子、默认队列；截止时间 = Job 受理时间 − 保留天数；每批 1000 条一个事务，按时间最旧先删；无设置行不删；平台删除函数必须带游戏 id，平台记录永不删。系统定时 `purge_expired`：`scope: GAME`，每天 03:30 UTC |
