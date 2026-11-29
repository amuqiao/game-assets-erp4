# @erp4/mod-audit

操作记录接口与保留期（细节层）。规则与理由以 [ADR-0021](../../docs/adr/0021-audit-log.md)、[ADR-0012](../../docs/adr/0012-module-map.md) 与 [ADR-0040](../../docs/adr/0040-api-inventory.md) §2.9 为准。

> 状态：M5 第 1 步（合同先行，仅 `m5` 分支）。合同、路由声明、错误码与 `audit.settings` 表已写；U1–U4 的处理函数抛 `Not implemented: M5 2D`；保留期清理 Job 类型与每游戏系统定时在 2D / 第 3 步加入。

## 入口

| 子路径 | 内容 | 谁能用 |
| --- | --- | --- |
| `@erp4/mod-audit` | 模块 id、`AUDIT_ERRORS`、资源 schema（`AuditRecord`、`AuditSettings`）、枚举 `AuditAction`（取自平台 `AUDIT_ACTIONS`）、`AuditExportFormat` | host |
| `@erp4/mod-audit/module` | `auditModule`（`depends: ["jobs"]`：保留期清理是 Job 类型） | 只有 host |
| `@erp4/mod-audit/tables` | `audit.settings` | 只有迁移 |

写入端口 `audit.record`、`audit.records` 表与查询函数在 `packages/platform`；本模块读写记录只经平台的端口与查询函数，不直接写 SQL（依赖规则 `tables-only-migrations` 禁止引用任何包的 `tables.ts`）。运行时依赖 microdiff 1.6.0（`changes` 差异）、papaparse 5.7.1（CSV 导出），用于 2D。

## 接口

U1 `GET /audit-records`（`scope`、`occurred_at_from/to`、`object_kind[]`、`object_id`、`action[]`、`source[]`、`request_id`、`job_id`；sort ∈ `occurred_at`）、U2 `GET /audit-records/export`（同筛选 + `format`，`text/csv` 或 JSON 数组；超上限 422 `AUDIT_EXPORT_TOO_LARGE`，在写出任何字节之前）、U3 `GET /audit-settings`、U4 `PUT /audit-settings`（`retention_days: null | 7–3650`）。

## 表 `audit.settings`（迁移 `migrations/sql/0011_audit.sql`）

`game_id` 主键、`retention_days`（`CHECK 7–3650`，非空）、`updated_at`。没有行 = 永久保留（接口里 `retention_days: null`），所以 `PUT null` 删行。
