# ADR-0021：操作记录

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

用户：「你漏了一个页面就是操作记录页面」「我要的是长期考虑……一个好用的,长期的方案,稳定的方案」。需求：只记写操作（含 Job 提交、重试、取消与 Job 写入）；修改类有 before/after 字段级差异；来源（工作台 / CLI / 启动 / 开发命令 / 定时 / Job）；按请求串联；按对象、动作、来源、时间筛选；导出 CSV / JSON；对象详情有「操作记录」节；保留期默认永久、可在界面设定 7–3650 天。

## 决定

### 1. 记录端口

- `packages/platform` 提供 `audit.record(tx, { object: { kind, id, name }, action, before?, after? })`，写操作的用例在自己的事务里显式调用；与业务写入同一事务，要么都成要么都不成。
- `action` 取平台固定枚举 `AuditAction`（UPPER_SNAKE，`<对象>_<动词>`，如 `ALBUM_PUBLISH`；值清单见 ADR-0040 §1.6）：写操作由平台模块实现，游戏不新增动作。中文名是平台枚举的中文，归前端字典（ADR-0011），由字典覆盖测试保证逐值有中文；不设动作目录接口。
- `before` / `after` 是对象的业务字段快照（不含大字段与二进制）；差异在读取时计算。

### 2. 上下文

- 每个请求有 `request_id`（接收 `X-Request-Id` 或生成）与来源 `source: RequestSource`：`WORKBENCH / CLI / SCHEDULE / JOB / STARTUP / DEV`（工作台与 CLI 在写请求上用请求头 `X-Client` 声明，ADR-0039）；Job 的受理来源用同一枚举（ADR-0014）。
- 记录带 `game_id`；无游戏上下文的写操作（启动任务、不属于某游戏的开发命令）`game_id` 为空，查询时用 `scope = PLATFORM` 单独筛出。
- 经 AsyncLocalStorage 传入用例；Job 受理时记录受理请求的 `request_id` 与来源，Job 执行期的写操作继承它们，`source = JOB` 并带 `job_id`。

### 3. 查询与导出

- `GET /audit-records`：按范围（`scope`）、时间、对象种类、对象 id、动作、来源、`request_id`、`job_id` 筛选；页码分页；每条带读时算出的 `changes[]`（JSON Pointer + before / after）。
- `GET /audit-records/export`（同筛选加 `format: CSV | JSON`，下载 GET），CSV 防注入，超上限 422 `AUDIT_EXPORT_TOO_LARGE`。
- 对象详情的「操作记录」节 = 按对象筛选的同一接口。

### 4. 保留期

- 设置资源 `/audit-settings`（每游戏一份，`GET` / `PUT` 整体替换；`retention_days: null | 7–3650`，`null` = 永久，默认永久）。
- 每游戏的系统定时每日清理过期记录；`game_id` 为空的平台记录永久保留。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 数据库触发器自动记录 | 拿不到业务语义（动作名、来源、对象名） |
| 事件溯源 | 远超需求 |
| 第三方审计服务 | 单人本机无必要 |

## 后果

- 每个写用例多一行 `audit.record`；评审检查不漏。

## 依据

- 需求基线 §2.17、§4.1 #52；ERP3 ADR-0030「操作记录」、ADR-0031 P4-A2。
