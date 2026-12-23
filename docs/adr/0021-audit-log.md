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
- 归属（agent 裁决，M5）：写入端口、`audit.records` 表与查询函数留在 `packages/platform`（所有模块的写用例都要调）；接口 U1–U4、`audit.settings` 与保留期清理 Job 类型放在新模块 `modules/audit`（ADR-0012）。拆分的原因：保留期清理是 Job 类型，`packages/platform` 不能依赖 `@erp4/jobs`。

### 2. 上下文

- 每个请求有 `request_id`（接收 `X-Request-Id` 或生成）与来源 `source: RequestSource`：`WORKBENCH / CLI / SCHEDULE / JOB / STARTUP / DEV`（工作台与 CLI 在写请求上用请求头 `X-Client` 声明，ADR-0039）；Job 的受理来源用同一枚举（ADR-0014）。
- 记录带 `game_id`；无游戏上下文的写操作（启动任务、不属于某游戏的开发命令）`game_id` 为空，查询时用 `scope = PLATFORM` 单独筛出。
- 经 AsyncLocalStorage 传入用例；Job 受理时记录受理请求的 `request_id` 与来源，Job 执行期的写操作继承它们，`source = JOB` 并带 `job_id`。

### 3. 查询与导出

- `GET /audit-records`：按范围（`scope`）、时间、对象种类、对象 id、动作、来源、`request_id`、`job_id` 筛选；页码分页，固定按 `occurred_at` 再按 `id` 排序；每条带读时算出的 `changes[]`（JSON Pointer + before / after）。
- `changes[]` 的算法（agent 裁决，M5；M5 调研）：用 microdiff（ADR-0004「M5 依赖」）比较 `before` / `after`，加约 15 行适配：路径按 RFC 6901 转义（`~` → `~0`、`/` → `~1`）成 JSON Pointer；数组整体比较，变了就记一条整组的 before / after，不按下标拆。已知边界：microdiff 遇 `__proto__` 键会算错，记录在案，暂不处理（M5 审查）。
- `GET /audit-records/export`（同筛选加 `format: CSV | JSON`，下载 GET），超上限 422 `AUDIT_EXPORT_TOO_LARGE`。导出形状（agent 裁决，M5）：
  - 在 `REPEATABLE READ READ ONLY` 快照事务里**先计数**，超上限在写响应头之前返回 422；否则在同一快照里按 `(occurred_at, id)` 键集分批取、边取边写，计数与内容一致。`database.transaction` 不带隔离参数，所以事务的第一条语句是 `SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`（M5 审查）。
  - 这是「响应前提交」的唯一例外（ADR-0016 §2）：客户端断开或中途出错时 `reply.raw.destroy()` 并回滚，绝不正常结束响应（不让截断的文件看起来完整）；设语句超时与空闲事务超时；同一时间最多一个导出在跑（M5 审查）。
  - CSV 用 papaparse 在服务端分批 `unparse`（首批带表头，之后 `header: false`，批间补 `\r\n`，开头写 UTF-8 BOM）；`escapeFormulae` 传正则 `/^[=+\-@\t\r＝＋－＠]/`（含全角符号），命中加前缀 `'`（M5 调研）。JSON 输出一个数组。
- 对象详情的「操作记录」节 = 按对象筛选的同一接口。

### 4. 保留期

- 设置资源 `/audit-settings`（每游戏一份，`GET` / `PUT` 整体替换；`retention_days: null | 7–3650`，`null` = 永久，默认永久）。
- 每游戏的系统定时每日清理过期记录；`game_id` 为空的平台记录永久保留。
- 游戏下线确认后，该游戏的记录随其他数据一并删除；下线本身记为平台记录 `GAME_RETIRED`，带清除清单与摘要，永久保留（ADR-0043 §8）。
- 清理是 `modules/audit` 的 `INTERNAL` Job 类型，按批删除（每批一个事务），没有设置行即永久保留、不删（agent 裁决，M5）。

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
