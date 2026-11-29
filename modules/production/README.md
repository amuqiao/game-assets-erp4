# @erp4/mod-production

平台的产件、批量、组合执行侧与 Job 用户接口（细节层）。规则与理由以 [ADR-0012](../../docs/adr/0012-module-map.md)、[ADR-0014](../../docs/adr/0014-job-engine-core.md)、[ADR-0015](../../docs/adr/0015-job-tree-retry-cancel.md)、[ADR-0025](../../docs/adr/0025-production-batch-preference.md) 与 [ADR-0040](../../docs/adr/0040-api-inventory.md) §2.2 为准。

> 状态：M2 第 1 步（合同先行）。Job 用户接口的路由与 schema 已声明，处理函数一律返回 501 `NOT_IMPLEMENTED`；用例与产件执行在 M2 第 3 步。

Job 用户接口放在本模块而不在 `packages/jobs`：`Job.outputs.first` 是 `ItemSummary`、提交要锁原料件，都是引擎不能认识的业务（ADR-0012 §2，依赖规则 `platform-knows-no-business`）。引擎只给中性的读写（`readJob`、`admit`、`retry`、`cancel`……），本模块把它们投影成 HTTP 资源。

## 入口

| 子路径 | 内容 | 谁能用 |
| --- | --- | --- |
| `@erp4/mod-production` | `PRODUCTION_MODULE_ID`（服务在第 3 步） | host、其他模块 |
| `@erp4/mod-production/module` | `productionModule`（`depends: ["jobs", "items"]`） | 只有 host |

## 接口

| # | 路径 | 说明 |
| --- | --- | --- |
| J1 | `GET /api/games/{game_id}/jobs` | 筛选见 ADR-0040；`visibility` 缺省 `PUBLIC`，`scope` 缺省 `GAME`；sort ∈ `created_at`、`started_at`、`finished_at` |
| J2 | `GET /api/games/{game_id}/jobs/{job_id}` | `Job` |
| J3 | `POST /api/games/{game_id}/jobs` | `JobSubmission`；头 `Idempotency-Key`（可选）；`202` + `Job`，重放 `200` + `Job`，`validate_only=true` 时 `200 { ok: true }`（`200` 为 `oneOf`） |
| J5 | `POST /api/games/{game_id}/jobs/{job_id}:retry` | `JobRetry` → `202` + `Job` |
| J6 | `POST /api/games/{game_id}/jobs/{job_id}:cancel` | `200` + `Job` |
| J11 | `GET /api/games/{game_id}/jobs/{job_id}/attempts` | `Page<JobAttempt>`（含步骤） |

## 测试

- `apps/server/test/http/api.test.ts`：路由已注册、请求按 schema 校验、处理函数返回 501（第 3 步实现时改为真实断言）。
