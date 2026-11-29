# ADR-0017：定时生产

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

用户：「补货类似于 定时任务 或者循环任务 有条件的执行 job」「定时任务页是用来干嘛的,感觉是用来管理定时任务的,不是用来新增的」「cron 语法是 cli 用的,前端是否提供更友好的设置方式」。ERP3 有运行时定时与代码定时两套接口，已承认是负担；用户裁定「合并为一套」（需求 §9）。DBOS 的定时是代码静态声明的，不能按行存储的任务动态注册。

## 决定

### 1. 一套触发器

- 触发来自 `packages/jobs` 唯一的 DBOS 定时（ADR-0014 §7）：每分钟调用 host 注入的 `schedules.scan(tx)`，扫描 `schedules.schedules` 中到期且启用的任务，逐个提交 Job（`Idempotency-Key = schedule:<id>:<到期时刻>`，天然防重）；推进 `next_run_at` 与提交 Job 在同一事务。
- 代码声明的系统定时（游戏或模块 `schedules`）启动时同步进同一张表，`origin = SYSTEM`，只读：只能暂停、恢复、立即执行一次。
- 平台级系统定时 `game_id` 为空（`scope = PLATFORM`），表上的唯一约束用 `UNIQUE NULLS NOT DISTINCT`。对账与 worker 心跳不在此表（ADR-0014 §7）。
- 运行时定时 `origin = USER`：在「新建生产」的执行方式里创建，在定时生产页管理。

### 2. 规则

| 字段 | 说明 |
| --- | --- |
| `name` | 名称；系统定时取声明里的名字 |
| `rule` | 判别联合：`ONCE { at }`（一年内；响过后状态 `DONE` 并保留）/ `RECURRING { cron, timezone }`（5 段 cron，分钟级，IANA 时区，默认本机时区） |
| `job` | `{ type, params }`：任意可提交的 Job 类型加固定参数；不能是对象动作类型 |
| `condition` | 可选，判别联合；首个条件 `ITEMS_STOCK_BELOW { product_id, grade?, threshold }`（由 `items` 提供判定） |
| `state` | `ACTIVE / PAUSED / EXPIRED / DONE`；暂停带原因 `MANUAL / CONSECUTIVE_FAILURES / CONDITION_ERROR / DEFINITION_INVALID` |

- 到期计算用 croner（带时区），存 `next_run_at`。
- 到期宽限 5 分钟：触发时刻晚于到期 5 分钟以上视为错过。
- 上一次提交的 Job 未结束 → 不叠加，记一次「上次未完」。
- 最近 3 次提交的 Job 都失败 → 自动暂停；「上次未完」与连续失败由扫描经 `jobs` 合同按 `source_ref` 查询得出，引擎不回调业务。条件报错或定义不再合法（Job 类型消失、参数不合 schema）→ 暂停并写原因；恢复清零失败计数。
- 错过的响铃不补跑；停机错过的一次性任务记「已过期未响」（`EXPIRED`）。
- 一次性任务响过后为 `DONE` 并保留（用户裁定）：默认列表不显示、可按状态筛出，执行记录与 Job 可追溯，可手动删除；`DONE` / `EXPIRED` 只允许删除。
- 夏令时回拨时同一本地时刻会响两次（UTC 时刻不同，防重键拦不住），接受。
- 每次响铃写一条记录：`SUBMITTED / SKIPPED_RUNNING / CONDITION_FALSE / PAUSED / EXPIRED`，带 Job id。
- 启用会提交付费 Job 的定时任务即视为授权其费用。

### 3. 系统定时归属

| 系统定时 | 登记模块 | 范围 |
| --- | --- | --- |
| 原件回收（ADR-0018） | `items` | 平台级（原件跨游戏内容寻址去重） |
| 证据过期（ADR-0018 §4、0019） | `images` | 每游戏；M4 先写成用例并测试，M5 登记（agent 裁决，M4） |
| Job 临时文件清理（ADR-0018） | `jobs` | 平台级 |
| 操作记录保留期清理（ADR-0021） | `audit` | 每游戏；平台记录永久保留 |

### 4. 接口要点

- `/schedules`（列表按 `scope` 筛，默认本游戏；详情、`PUT` 整体替换、删除）、`:pause`、`:resume`、`/schedules/{id}/runs`。
- 先检查：`POST /schedules?validate_only=true`、`PUT /schedules/{id}?validate_only=true`（ADR-0008 §4），不落库；规则合法性（如 `SCHEDULE_RULE_INVALID`）以它为准。不设 `:validate` 端点。
- 不设 `:preview` 端点：「未来几次时间」是不依赖任何服务端数据的纯函数，由前端计算（ADR-0041 §3）。前端与 `schedules` 模块依赖**锁同一精确版本**的 croner；契约测试用同一组向量（规则、时区、起算时刻 → 未来 5 次 UTC 时刻，含夏令时切换）同时跑前端预览函数与服务端到期计算，结果必须一致。创建或修改后的真值以服务端返回的 `next_run_at` 为准；浏览器与 Node 时区数据的差异只影响预览文字，不影响执行。
- `:trigger`（立即执行一次，202 + Job）：不检查条件、不计入连续失败，记一条 `manual = true` 的响铃；`Idempotency-Key` 可选。
- 表示带 `last_run`（最近一次的结果与 Job 摘要）；系统定时另带 `health`（最近一轮、最近成功、是否超期），系统状态页由此读取。字段见 ADR-0040 §2.6。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 每个任务动态注册 DBOS 定时 | DBOS 定时是代码声明的 |
| 两套接口（ERP3） | 用户裁定合并 |
| 补跑错过的响铃 | 停机后可能一次性提交大量付费 Job |

## 后果

- 定时精度为分钟级。
- 新增依赖 croner（ADR-0004），服务端与前端同一精确版本；升级时两端同时改，契约测试兜底。

## 依据

- ERP3：ADR-0018、0019、0021；需求基线 §2.9、§9；DBOS 定时文档。
