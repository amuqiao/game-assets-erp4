# ADR-0040：接口清单与页面映射

- 状态：已采纳（2026-11-29，用户「按建议」）；2026-12-06 加 G10、G11 游戏工具（用户「按建议」，ADR-0027 §8，里程碑 M9）；2026-12-13 加 G12–G15 产品生命周期、删除停用（ADR-0043，里程碑 M10）
- 日期：2026-11-28

## 背景

用户：「包括前后端如何对接,范式,合同 接口清单,全部确定好,我们再开发」。ADR-0005 §3 规定接口在实现前由前端角色与后端角色协商、主 agent 仲裁，结论汇总到本 ADR。

本清单的来源：

1. 前端角色按 ADR-0036 的页面与抽屉列出每页需要的数据、操作、筛选与排序；
2. 后端角色按 ADR-0006～0011 的统一规则与模块边界（ADR-0012）盘点资源、操作、错误码与 `actions` 判定；
3. 主 agent 仲裁两方分歧（34 条），产品语义交用户裁定（属性排序、一次性定时，见需求 §9）。仲裁要点：`POST /jobs` 用 202；problem 扩展成员按 code 登记；整体替换用 `PUT`；册头 `ETag` 不含依赖格填充的派生量；列表 `actions` 用 O(1) 次批量查询算出；网关路径 `/api/play/...`；导出一律 Job、临时文件经 Job 下载；`job_outputs` 中性表；件所在册位归 `albums`；新登记项 `configCheckers`；统一 `RequestSource`；「已处理」标记规则；错误注册表 `status` 可空并加 `hint`；只取消根；`execution` 字段改名；删除 `report_layout` 改为 `ReportDocument` 数据；档位 id 为字符串；预览用 `purpose = PREVIEW` 的短时分享；`/cells` 豁免分页；砍掉 `/curves`、注册数据单对象 GET 等。相关 ADR 已同步修订。
4. 第三轮按 ADR-0041 §4 准入逐端点审计（2026-11-28）：88 → 79。删 3 个改由前端完成（`schedules:preview`、`jobs:batch-set-handled`、读分配方案），合并 6 个（四个 `:validate*` 检查端点改为正式端点的 `validate_only=true`；`GET /items` 并入 `items:search`；`/preferences` 内嵌进 Job 类型），21 个端点删去前端本地就能做的参数或可推出的字段（注册数据列表的筛选与排序、`/cells` 的分组计数等）。被删除的能力去向见 §4。

效力（ADR-0002）：资源与操作层（方法、路径、主要字段、错误码、`actions` 键）在实现前以本 ADR 为准，变更先改本 ADR 并经用户确认；字段细节以实现后生成的 OpenAPI 为准，二者冲突时修正一方并在同一提交同步。生成的类型在 `packages/api-types`，web 与 cli 共用（ADR-0005）。

## 决定

### 1. 通用约定

#### 1.1 路径与请求头

- 游戏内资源挂在 `/api/games/{game_id}/` 下，下文**省略该前缀**；例外写全路径，清单见 §5.5。
- 路径段 kebab-case、集合复数（单例路径见 §5.5）；自定义方法 `:{动作}` 见 §5.1 白名单。
- api 校验 `Host` 只能是 `localhost` / `127.0.0.1` 加端口；不开 CORS（网关例外，§5.2）（ADR-0039）。

| 头 | 方向 | 规则 |
| --- | --- | --- |
| `X-Client` | 请求 | `WORKBENCH` \| `CLI`，决定 `RequestSource`；只对写请求（非 GET / HEAD）强制，缺失 400 `INVALID_REQUEST`；下载与缩略图 GET 不要求；网关请求不带 |
| `X-Request-Id` | 请求 / 响应 | 可选传入，否则生成；每个响应与 problem 都带 |
| `Idempotency-Key` | 请求 | 只用于产生 Job 的操作：`POST /jobs`、`:allocate`、`:export`（册）、`items:export`、`:trigger`（可选）；同键同参重放 `200` + `Idempotency-Replayed: true`，同键异参 `409 IDEMPOTENCY_KEY_CONFLICT`（ADR-0009 §3）；带 `validate_only=true` 时忽略；前缀 `schedule:` 留给定时扫描，用户请求带它即拒绝（ADR-0017 §1，M5 审查） |
| `If-Match` | 请求 | 只用于带 `ETag` 的资源的写操作：册头（`:set-slots`、`PATCH`、`DELETE`、`:publish`、`:withdraw`、`:allocate`、`:apply-plan`）、`PUT/DELETE /grade-ladders/{product_id}`、`PUT /image-settings`、`PUT /text-settings`；不符 `412`，缺失 `428`；带 `validate_only=true` 时可选（带了就校验） |
| `ETag` | 响应 | `GET /albums/{album_id}`、`GET /grade-ladders/{product_id}`、`GET /image-settings`、`GET /text-settings`：修订输入的不透明哈希（阶梯含代码默认摘要，ADR-0009），客户端原样回传；原件下载为 `"<sha256>"` |
| `Location` | 响应 | `201` 指向新资源（P1 除外，ADR-0006 偏差）；`202` 指向 `/jobs/{job_id}` |
| `Content-Disposition` | 响应 | 下载类 GET，UTF-8 `filename*` |

#### 1.2 响应形状

| 场景 | 规则 |
| --- | --- |
| 列表 | 所有集合 `GET` 接受 `page`（int32，≥1，默认 1）、`page_size`（int32，1–200，默认 50），返回 `{ items, total, page, page_size }`；只有下文写了「sort ∈」的集合接受 `sort`（枚举数组，重复参数 `?sort=-created_at&sort=title`，每个字段的升序与 `-` 降序各是一个枚举值），未写的按备注里的固定顺序返回；唯一豁免 `GET /albums/{album_id}/cells`（§5.3） |
| 注册数据列表 | 只接受 `page` / `page_size`（建议 `page_size=200`），**不接受**筛选、`q` 与 `sort`，按声明顺序返回；装配校验保证每游戏每种注册数据 ≤200 条，前端一页取全、缓存并本地筛选（ADR-0041 §3） |
| 有界单对象 | `/items/{item_id}/lineage` 等返回有界结构的单对象，不是集合，不分页 |
| 创建（同步完成） | `201` + 资源 + `Location`：`POST /albums`、`:copy`、`POST /schedules`、`items:import`；`POST /play-shares` 只回 `201` + 资源，不带 `Location`（单个分享没有 GET，ADR-0006 偏差，agent 裁决，M5） |
| 创建（异步完成）与产生 Job 的动作 | `202` + `Job` + `Location: /jobs/{job_id}`：`POST /jobs`、`:retry`、`:allocate`、`:export`、`items:export`、`:trigger` |
| 修改平铺字段 | `PATCH`，`application/merge-patch+json`：只用于册名、Job `handled` |
| 整体替换 | `PUT`（表单整体提交）：`/schedules/{id}`、`/grade-ladders/{product_id}`、`/image-settings`、`/text-settings`、`/audit-settings` |
| 状态迁移 | 自定义方法 → `200` + 资源 |
| 删除 | `204`；`DELETE /grade-ladders/{product_id}` 例外返回 `200` + 重判后的阶梯 |
| 先检查（`validate_only=true`，AIP-163） | 同一路径加查询参数，只用于 `POST /jobs`、`POST /schedules`、`PUT /schedules/{id}`、`:set-slots`、`:allocate`、`:apply-plan`：只跑受理的校验段，不落库、不入队、不花钱、不写审计；通过 `200 { ok: true, …预览 }`（只有 `:set-slots` 带 `removed[]`），不通过返回与正式请求相同的 problem；OpenAPI 按状态码区分两种响应（ADR-0008 §4） |
| 批量（逐项独立） | `207 { results: [{ id, status: int32, problem?, output? }] }`；`output` 每个端点具名定型；单批 ≤200 项（回收站 ≤100），超出 `400 BATCH_LIMIT_EXCEEDED` |
| 下载 | `GET` 返回字节流，不套 JSON；见 §5.4 |

#### 1.3 共享类型（OpenAPI 各定义一次）

| 类型 | 字段 | 用于 |
| --- | --- | --- |
| `Page<T>` | `items: T[]`、`total: int64`、`page: int32`、`page_size: int32` | 全部列表 |
| `ItemSummary` | `id`、`product_id`、`title`（标题属性的值，后端算）、`grade: string`（档位 id 或保留值）、`recommended: boolean`、`thumbnail: { item_id, render_id? } \| null`（读时计算）、`deleted_at: date-time \| null`、`purged: boolean`（永久清除后为 `true`，此时只有 `id`，其余字段为空，引用不悬空） | 一切引用件之处：Job 产出、册格、候选、分享、来源、试算样本 |
| `JobSummary` | `id`、`type`、`state: JobState`、`created_at`、`finished_at \| null`、`failure: { code, title } \| null` | 定时的最近一次与响铃记录 |
| `ObjectRef` | `kind: ObjectKind`、`id`、`name` | 持有者、操作记录对象、配置问题对象、所在册位 |
| `Cost` | `status: CostStatus`、`micros: { <ISO 4217>: int64 }`（键用 `propertyNames.pattern`） | Job、尝试；免费时字段为 `null` |
| `ActionState` | `allowed: boolean`、`reason_code?: string`、`reason?: string` | 所有 `actions` 固定对象的值（ADR-0010） |
| `Problem` | `type`、`title`、`status: int32`、`detail?`、`code`、`errors?: FieldError[]`、`request_id`，加 §1.5 登记的扩展成员 | 全部错误响应 |
| `FieldError` | `pointer`（JSON Pointer，相对请求体）、`code: FieldErrorCode`、`message` | `INVALID_REQUEST`、`VALIDATION_FAILED` 及各 422 |
| `BatchResult<O>` | `results: [{ id, status: int32, problem?: Problem, output?: O }]` | 全部 207 |
| `Condition` | `attribute`（属性名或来源角色路径，如 `lead.rarity`，≤4 层、不经多件角色）、`op: ConditionOp`、`value`（按 `op` 判别：`EQ` 标量、`IN`/`NOT_IN` 数组、`RANGE`/`LENGTH` `{ min?, max? }`、`CONTAINS` 标量、`EXISTS` 无） | `:search`、`:count`、档位阶梯（同一 zod schema） |
| `AttributeValue` | 按 `AttributeType` 的值形状联合：string / safe integer（±(2^53−1)）/ 有限 double / boolean / 枚举字符串 / 标量数组 | 件属性 |
| `ReportDocument` | `{ blocks: ReportBlock[] }`；`ReportBlock` 按 `kind` 判别：`METRIC { label, value: number \| string, unit? }`、`TABLE { title?, columns, rows: object[] }`、`LIST { title?, entries: string[] }`、`CHART { title, summary, x, y, series, bands?, rules? }`、`IMAGES { title?, images: [{ label, caption?, highlight?, source: { kind: "EVIDENCE", evidence_id } \| { kind: "INLINE", media_type: "image/png", data } }] }`（字段、约束与上限见 ADR-0023 §2；zod schema 在 `@erp4/sdk`，入库前校验）、`SECTION { title, summary?, collapsed?, blocks: ReportBlock[] }`。`TABLE` 列可用 `{ key, label }` 或 `{ key, label, format: "TAG", tags: string[] }` | 媒体类型为 `application/vnd.erp4.report+json` 的报告附件内容（ADR-0023） |

#### 1.4 平台错误码（无前缀）

| code | HTTP | 含义 |
| --- | --- | --- |
| `INVALID_REQUEST` | 400 | 形状不对、缺字段、未知字段（zod strict）；带 `errors[]` |
| `BATCH_LIMIT_EXCEEDED` | 400 | 批量超上限 |
| `NOT_FOUND` | 404 | 路径上的对象不存在 |
| `GAME_NOT_FOUND` | 404 | 游戏不存在或已下线 |
| `TOOL_NOT_FOUND` | 404 | 工具不存在或已移除（`games` 模块，G11） |
| `IDEMPOTENCY_KEY_CONFLICT` | 409 | 同键异参 |
| `PRECONDITION_FAILED` | 412 | `If-Match` 不符 |
| `PAYLOAD_TOO_LARGE` | 413 | 上传超上限 |
| `RANGE_NOT_SATISFIABLE` | 416 | 取件的 `Range` 超出对象（带 `Content-Range: bytes */<总长>`；ADR-0042 §12） |
| `VALIDATION_FAILED` | 422 | 参数合法但业务不成立；带 `errors[]` |
| `PRECONDITION_REQUIRED` | 428 | 缺 `If-Match` |
| `INTERNAL_ERROR` | 500 | 不暴露内部信息 |
| `TOOL_FAILED`、`TOOL_OUTPUT_INVALID` | 500 | 工具对合法入参抛错、结果不合出参 schema（`games` 模块，G11）：是工具代码的程序错误，作为 `INTERNAL_ERROR` 的例外带 `detail`（错误名与消息、字段路径），先例是 Job 失败码 `JOB_EXECUTION_ERROR`；堆栈只进日志 |

- 下文各接口的「错误码」列不再重复 `INVALID_REQUEST`、`NOT_FOUND`、`GAME_NOT_FOUND`、`INTERNAL_ERROR`。
- 模块码带模块前缀（`TOOL_`（`games` 模块）、`JOB_`、`ITEM_`、`GRADE_`、`IMAGE_`、`TEXT_`、`AUDIO_`、`ALBUM_`、`ALLOCATION_`、`SCHEDULE_`、`PLAY_`、`TRASH_`、`AUDIT_`、`DEV_`），游戏码带 `<游戏>_`；一个 code 只有一个 HTTP 状态。
- 同一 code 同时用作 `actions.*.reason_code` 与执行失败时的 problem `code`（ADR-0010）。
- Job 失败码（错误注册表 `status` 为空）：`JOB_BASIS_CHANGED`、`JOB_LOST`、`JOB_TIMEOUT`、`JOB_RESULT_INVALID`（结果不合类型的 schema，不可重试，`detail` 为字段路径，M7）、`JOB_EXECUTION_ERROR`（Job 代码的程序错误，不可重试，`detail` 为错误名与消息，M7）、`JOB_CHILD_FAILED`、`JOB_CHILD_MISMATCH`、`JOB_BATCH_ENTRY_FAILED`、`JOB_INPUT_MISSING`、`PRODUCTION_OUTPUT_INVALID`（产出件数、媒体类型或内容校验不过，不可重试）、`COST_UNKNOWN`、`ITEM_EXPORT_TOO_LARGE`、`ALBUM_EXPORT_REJECTED`、`ALBUM_CHANGED`（导出执行时册修订号已非受理时冻结的值；不可重试，重新导出）、`ALBUM_EXPORT_TOO_LARGE`（读字节前按 `size_bytes` 判 512 MB，含直接来源件；不可重试）、`ALLOCATION_RESULT_INVALID`（算子输出不合格：漏目标格、多出非目标格或不存在的格、件不在候选、格或件重复、按应用后整册状态重复；不可重试）、`ALLOCATION_TOO_LARGE`（「选择器数 × 每选择器限量 T」超过上限 5000，不静默截断；不可重试）等（后三者 agent 裁决，M3）；分配执行时册已不是草稿 `ALBUM_PUBLISHED`、已删除 `ALBUM_DELETED`（同一 code 兼作 Job 失败码，不可重试）；导出时原件缺失 `ITEM_CONTENT_MISSING`（不可重试）；Job 临时文件的文件名或 ZIP 条目路径不合格 `EXPORT_OUTPUT_INVALID`（不可重试，ADR-0014 §6）（以上 agent 裁决，M3 审查）；生图 `IMAGE_IN_FLIGHT`（上一次尝试的发送仍在途，可重试）、`IMAGE_CORRUPT`（收到的图不合格，不可重试）、`IMAGE_PURCHASE_HALTED`（同根已有花费不明，熔断，不可重试）（ADR-0019 §7）；续跑或 `readEvidence` 时所需证据已清理 `EVIDENCE_EXPIRED`（同一 code 兼作 Job 失败码，不可重试；证据缺失只用这一个码，ADR-0018 §2、§4）（以上 agent 裁决，M4）；生图 `IMAGE_LOST`（哈希已记、对象缺失，费用已确认，不可重试）、`IMAGE_SEND_DEFERRED`（worker 停机中拒绝新发送，可重试）（ADR-0019 §7，agent 裁决，M4 审查）；`IMAGE_PROVIDER_REJECTED`（供应商明确拒绝，无花费，可重试，agent 裁决，M4 2A）；文本生成 `TEXT_PROVIDER_REJECTED`、`TEXT_PROVIDER_UNAVAILABLE`、`TEXT_OUTPUT_INVALID`（均可重试，重试即重新请求；受理时 `TEXT_PROVIDER_NOT_SET`、`TEXT_MODEL_UNKNOWN`、`TEXT_PROVIDER_NOT_CONFIGURED`、`TEXT_PARAM_UNSUPPORTED` 为 422，ADR-0019 §10）；实际清单以各模块与游戏的 `errors` 声明为准，经 `GET /error-codes` 公布。

#### 1.5 具名扩展成员登记

problem 与 Job `failure` 只允许出现本表登记的扩展成员；规则测试检查（ADR-0008 §1）。

| 成员 | 元素 schema | 出现在 | code |
| --- | --- | --- | --- |
| `holders[]` | `ObjectRef` | 409 problem | `ITEM_HAS_HOLDERS`（删除、永久清除、D1 清空） |
| `conflicts[]` | `CellConflict { cell_id, reason_code: CellConflictReason, expected_item_id: string \| null, actual_item_id: string \| null }` | 409 problem | `ALBUM_CELL_CONFLICT`（`:set-cells`：件已在本册请求之外的格 `ITEM_ALREADY_IN_ALBUM`、往冻结产品的格放件 `PRODUCT_FROZEN` 等）、`ALLOCATION_PLAN_STALE`（`:apply-plan`：格内件已变 `CELL_ITEM_CHANGED`（双空条目不核对）、格已不存在 `CELL_NOT_FOUND`、分配的件已删 `ITEM_DELETED`、分配的件已在本册方案未涉及的格 `ITEM_ALREADY_IN_ALBUM`）（口径 agent 裁决，M3 审查） |
| `problems[]` | `ExportProblem { slot_index?: int32, cell_id?, code, message }` | Job `failure`；409 problem（M12） | `ALBUM_EXPORT_REJECTED`（不可重试）；`ALBUM_SPEC_UNMET`、`ALBUM_SLOTS_STALE`、`ALBUM_ITEMS_NOT_APPROVED`、`ALBUM_DELIVERY_UNMET`（A8 发布，定位到格或册位，M12；后者 M13，交付映射报的问题） |

批量 `output` 的具名类型：`RestoreOutput { cleared_cells: [{ slot_id, cell_id, item_id }] }`（`trash-entries:batch-restore` 恢复册时）；其余批量端点无 `output`。

#### 1.6 平台枚举（OpenAPI `enum` 写全；前端 `dicts/` 逐值覆盖）

| 枚举 | 值 |
| --- | --- |
| `JobState` | `QUEUED`、`RUNNING`、`SUCCEEDED`、`FAILED`、`CANCELED`（终态：后三者；尝试同用） |
| `StepState` | `RUNNING`、`SUCCEEDED`、`FAILED`、`CANCELED` |
| `JobKind` | `PRODUCTION`、`BATCH`、`COMPOSITE`、`OBJECT_ACTION`、`PLAIN` |
| `JobVisibility` | `PUBLIC`、`INTERNAL` |
| `JobExecution` | `LEAF`、`ORCHESTRATED` |
| `RequestSource` | `WORKBENCH`、`CLI`、`SCHEDULE`、`JOB`、`STARTUP`、`DEV`（Job 与审计共用） |
| `CostStatus` | `CONFIRMED`、`PENDING` |
| `RefKind`（`x-ref.kind`） | `ITEM`、`GRADE`、`EVIDENCE`（M11 改名 `IMAGE_EVIDENCE`）、`AUDIO_EVIDENCE`（M11）（ADR-0042 §7） |
| `Origin` | `PLATFORM`、`GAME` |
| `ObjectKind` | `ITEM`、`ALBUM`、`JOB`、`SCHEDULE`、`PLAY_SHARE`、`GRADE_LADDER`、`IMAGE_SETTINGS`、`TEXT_SETTINGS`、`AUDIO_SETTINGS`（M11）、`AUDIT_SETTINGS`、`PRODUCT`、`JOB_TYPE`、`PRESET`、`PLAYER`、`GAME`（M16，游戏下线） |
| `FieldErrorCode` | `REQUIRED`、`TYPE_MISMATCH`、`OUT_OF_RANGE`、`TOO_LONG`、`TOO_SHORT`、`PATTERN_MISMATCH`、`UNKNOWN_FIELD`、`UNKNOWN_ATTRIBUTE`、`NOT_ALLOWED`、`DUPLICATE`、`REF_NOT_FOUND`、`REF_PRODUCT_MISMATCH` |
| `AttributeType` | `STRING`、`INTEGER`、`DECIMAL`、`BOOLEAN`、`ENUM`、`LIST` |
| `AttributeItemType` | `STRING`、`INTEGER`、`DECIMAL`、`ENUM` |
| `AttributeSource` | `GIVEN`、`MEASURED`、`PRODUCED`（产件 Job 写入、客户端只读，3c，ADR-0042 §1） |
| `ConditionOp` | `EXISTS`、`EQ`、`IN`、`NOT_IN`、`RANGE`、`CONTAINS`、`LENGTH` |
| `SortOrder` | `ASC`、`DESC` |
| `CountGroupBy` | `PRODUCT`、`GRADE`（分组 `key` 一律字符串） |
| `GradeLadderSource` | `CODE`、`RUNTIME`、`NONE` |
| `AppearanceColor` | `CYAN`、`PURPLE`、`MAGENTA`、`GEEKBLUE`、`LIME`、`ORANGE`（ADR-0035 分类色槽位） |
| `AppearanceIcon` | `PICTURE`、`FILE_TEXT`、`APPSTORE`、`BUILD`、`TROPHY`、`STAR`、`CROWN`、`FIRE`、`THUNDERBOLT`、`EXPERIMENT`、`CAR`、`GIFT`、`SOUND`（前端映射到 antd 图标） |
| `ReportBlockKind` | `METRIC`、`TABLE`、`LIST`、`CHART`、`IMAGES`、`AUDIO`（M11）、`SECTION` |
| `ChartScale` | `NUMBER`、`PERCENT`、`CATEGORY` |
| `ChartMark` | `LINE`、`POINT`、`BAR` |
| `ChartEmphasis` | `NORMAL`、`MUTED`、`HIGHLIGHT` |
| `ChartAxisKey` | `X`、`Y` |
| `AlbumState` | `DRAFT`、`PUBLISHED` |
| `AllocationMode` | `EMPTY_ONLY`、`ALL` |
| `SlotState` | `ACTIVE`、`STALE`（清单里已不存在的册位，M12，ADR-0042 §10） |
| `CellConflictReason` | `CELL_ITEM_CHANGED`、`CELL_NOT_FOUND`、`ITEM_NOT_ELIGIBLE`、`ITEM_ALREADY_IN_ALBUM`、`PRODUCT_MISMATCH`、`ITEM_DELETED`、`PRODUCT_FROZEN`（格的产品有待确认的变更，已冻结；ADR-0043 §4）、`CELL_SPEC_MISMATCH`（件不满足册位条件，M12） |
| `ScheduleState` | `ACTIVE`、`PAUSED`、`EXPIRED`、`DONE` |
| `ScheduleOrigin` | `USER`、`SYSTEM` |
| `ScheduleRuleKind` | `ONCE`、`RECURRING` |
| `ScheduleConditionKind` | `ITEMS_STOCK_BELOW` |
| `SchedulePauseReason` | `MANUAL`、`CONSECUTIVE_FAILURES`、`CONDITION_ERROR`、`DEFINITION_INVALID` |
| `ScheduleRunOutcome` | `SUBMITTED`、`SKIPPED_RUNNING`、`CONDITION_FALSE`、`REJECTED`、`MISSED`、`PAUSED`、`EXPIRED`（`REJECTED`、`MISSED` 为 M5 审查补充，ADR-0017 §2） |
| `ImageProvider` | `OPENAI`、`FAKE` |
| `TextProvider` | `OPENAI`、`FAKE`（ADR-0019 §11） |
| `AudioProvider` | `FAKE` 与接入时核对过的音乐、音效供应商（M11，ADR-0042 §7） |
| `PlayerUse` | `PLAY`、`PREVIEW`（试玩器用途与分享 `purpose` 共用） |
| `PlayShareState` | `ACTIVE`、`EXPIRED`、`REVOKED`（读时由 `expires_at` / `revoked_at` 算出，可筛选） |
| `TrashKind` | `ITEM`、`ALBUM` |
| `Scope` | `GAME`、`PLATFORM`（后者为 `game_id` 为空的平台级记录；操作记录、定时、Job 共用） |
| `AuditAction` | `JOB_SUBMIT`、`JOB_RETRY`、`JOB_CANCEL`、`JOB_SET_HANDLED`、`ITEM_CREATE`、`ITEM_REVIEW`（M17）、`ITEM_IMPORT`、`MODEL_BAKE_IMPORT`、`MODEL_RENDER_COVER_SET`、`RENDER_PRESETS_SAVE`（M14）、`ITEM_DELETE`、`ITEM_RESTORE`、`ITEM_PURGE`、`ITEM_CLEAR`、`GRADE_LADDER_SAVE`、`GRADE_LADDER_RESET`、`IMAGE_SETTINGS_UPDATE`、`TEXT_SETTINGS_UPDATE`、`AUDIO_SETTINGS_UPDATE`（M11）、`ALBUM_CREATE`、`ALBUM_RENAME`、`ALBUM_SET_SLOTS`、`ALBUM_SET_CELLS`、`ALBUM_PUBLISH`、`ALBUM_WITHDRAW`、`ALBUM_COPY`、`ALBUM_APPLY_PLAN`、`ALBUM_APPLY_MANIFEST`（M12）、`ALBUM_MIGRATE_EXPORTER`（M13 迁移 0029 写入；M16 起由导出器曾用名在启动时写入，ADR-0043 §8）、`ALBUM_DELETE`、`ALBUM_RESTORE`、`ALBUM_PURGE`、`SCHEDULE_CREATE`、`SCHEDULE_UPDATE`、`SCHEDULE_DELETE`、`SCHEDULE_PAUSE`、`SCHEDULE_RESUME`、`SCHEDULE_TRIGGER`、`PLAY_SHARE_CREATE`、`PLAY_SHARE_REVOKE`、`AUDIT_SETTINGS_UPDATE`、`PRODUCT_SYNC`、`PRODUCT_RECHECK`、`PRODUCT_APPLY`（后三项 M10）、`GAME_RETIRED`、`GAME_UPGRADE`（M16，ADR-0043 §8；平台固定集合，中文在前端字典，ADR-0021） |
| `ProductPlanKind` | `IMPACT`（影响旧件）、`RENAME`（改名）、`DELETE`（删除产品）（M10，ADR-0043 §3） |
| `ProductChangeCategory` | `LOSSLESS`、`IMPACT`、`RENAME`、`DELETE`：计划条目里一条差异的分类（M10） |
| `ProductChangeRecordCategory` | `REGISTER`、`LOSSLESS`、`IMPACT`、`RENAME`、`DELETE`：已生效变更的类别（M10） |
| `AuditExportFormat` | `CSV`、`JSON` |
| `ComponentStatus` | `UP`、`DOWN`、`DISABLED` |

**不是平台枚举**（游戏数据字符串，OpenAPI 写 `string`）：游戏 id、产品 id、属性名、档位 id（保留值 `UNGRADED` 未分级、`PENDING` 待判定）、偏好 id、分配算子 id、导出器 `format`、试玩器 id、模型 id、媒体类型、币种键、错误 `code`。

### 2. 各模块接口

每个端点表末尾三列（ADR-0041 §4、§5）：

- **能力**：需求 §3 的能力编号 `C-<领域>-<序号>`。
- **准入**：成立所依据的 ADR-0041 §3 硬判据代码——`AGG`（需全量数据或一致性）、`SAME`（必须与执行同一实现，如权威校验 `validate_only`）、`BYTES`（产出文件字节）、`JUDGE`（业务判定）、`SERVER`（只有服务端知道的值，含游戏注册的事实），或 `STATE`（读写持久业务资源本身）。准入第 3 条（不含展示信息）与第 4 条（对 CLI 同样有意义）是全体端点的共同约束，由规则测试与评审检查，不逐行写。
- **里程碑**：M1 骨架与合同、M2 生产与素材（card-lab）、M3 册与导出、M4 Pixel Bus（生图、试玩）、M5 运营能力、M10 基建收口（含产品生命周期，ADR-0043）、M11 内容产品与音频（含 V1–V4）、M12 册即交付包（A20 与册字段，ADR-0042 §19）、M13 素材包交付（册位交付字段、平台导出器 `asset-pack`、`ALBUM_DELIVERY_UNMET`，ADR-0044）、M14 模型渲染与按需导出（I10、I12–I17）、M17 人工选片（I18）。写操作端点晚到不等于判定晚到：例如 Job 的 `actions` 判定随 M2 实现，审计记录从 M2 起随每个写操作写入，M5 才开放查询端点。

端点编号沿用第二轮清单，删除与合并留下的空号（G5、J4、J10、I1、A5、A13、A15、S4、S5）不复用，便于与审计记录对照。

#### 2.1 games（注册数据、游戏工具与产品生命周期）

表示：

| 类型 | 主要字段 |
| --- | --- |
| `Game` | `id`、`title`、`error_prefix` |
| `Product` | `id`、`title`、`review_required?: boolean`、`review_tags?: { approved: string[], rejected: string[] }`（人工审核，M17）、`description \| null`、`attributes: AttributeDeclaration[]`、`title_attribute`、`description_attribute: string \| null`（M11）、`slot_attribute: string \| null`（同名槽优先分配看的属性，M12）、`slot_spec: { schema: object } \| null`（清单 `spec` 的 JSON Schema，M12，ADR-0042 §9）、`summary_attributes: string[] \| null`（列表默认显示的属性，有序，不含标题属性；`null` 为未声明，默认显示全部属性；装配校验拒绝未知属性、标题属性与重复项，ADR-0023 §2）、`media: { content: string[], report: string[] \| null, max_bytes: int64 \| null, fields: [{ key, title }] \| null, frames: { count, labels: string \| null, layers: string \| null, anchors: string \| null } \| null, nine_slice: { top, right, bottom, left } \| null, waveform: string \| null, loop: string \| null }`（`max_bytes` 为产品声明的内容上限，`null` 用服务端缺省 32 MiB；`fields` 为 JSON 原件按字段显示的字段与标题；`frames` 为横条原件的帧数、状态名、层名与锚点取自的属性；`waveform` 为音频原件的波形取自的 `MEASURED` 属性、`loop` 为播放器循环开关默认值取自的 `BOOLEAN` 属性，M11；`nine_slice` 为界面图边距预览的四个边距属性，M12）、`sources: [{ role, title, product_id, required, many: { min: int32, max: int32 } \| null, required_on_restore: boolean }]`（M11）、`importable: boolean`（工作台是否给导入入口，M11，ADR-0042 §12）、`appearance: { icon: AppearanceIcon \| null, color: AppearanceColor \| null } \| null`、`pending: ProductPending \| null`（有待确认的变更、产品已冻结；M10，ADR-0043 §4） |
| `ProductPending` | `kind: ProductPlanKind`、`renamed_from: string \| null`、`renamed_to: string \| null`（改名中：新产品带 `renamed_from`，旧产品带 `renamed_to`） |
| `ProductPlan` | `entries: ProductPlanEntry[]`、`computed_at: datetime \| null` |
| `ProductPlanEntry` | `product_id`（已登记的产品，改名时为旧 id）、`kind: ProductPlanKind`、`renamed_to \| null`、`attribute_renames: [{ from, to }]`、`recheck: boolean`、`changes: ProductPlanChange[]`、`impact: ProductPlanImpact \| null`（api 点过件数前为 `null`）、`job_id: string \| null`（确认它的 `products.apply` Job，未确认或该 Job 已结束而未完成时为 `null`）、`digest`（所决定的内容的摘要，不含件数；`:apply` 要引用它） |
| `ProductPlanChange` | `category: ProductChangeCategory`、`path`（声明里的点路径，如 `attributes.<name>.constraints.max`）、`before`、`after`（声明里的值） |
| `ProductPlanImpact` | `items`（含回收站的件数）、`noncompliant`（仅按属性判定不合新声明的件数；原件内容在执行时才读）、`samples: [{ item_id, codes: string[] }]`（至多 20 件与问题码） |
| `ProductChangeRecord` | `id`、`product_id`、`category: ProductChangeRecordCategory`、`changes: ProductPlanChange[]`、`items_affected`、`items_trashed`、`source: RequestSource`、`job_id \| null`、`created_at` |
| `AttributeDeclaration` | `name`、`title`、`type`、`item_type \| null`、`constraints: { min?, max?, min_length?, max_length?, min_items?, max_items? }`、`enum_values: [{ value, title }] \| null`、`required`、`source: AttributeSource`、`unit \| null`、`description \| null`、`key: boolean`（不含任何 render / format / width） |
| `JobType` | `type`、`title`、`description`、`origin`、`visibility`、`kind`、`execution`、`product_ids: string[]`（正式产出范围）、`inputs: [{ role, product_id }]`、`params_schema`、`result_schema`（JSON Schema 2020-12；件 / 档位 / 证据引用用 `x-ref { kind, product? }`）、`error_codes: string[]`、`retry: { max, backoff_ms, on: string[] } \| null`、`timeout_ms: int64 \| null`、`queue`、`child_types: string[]`、`preferences: { allowed: Preference[], default: string } \| null`、`max_items: int32 \| null`、`paid: boolean`、`target_kind: ObjectKind \| null`、`steps: [{ key, title }]`（当前步骤标题）、`examples?: JobExample[]`（场景标题、参数和可选的示意连线）、`production_method`（入口、批次、主产品、用途、可选比较维度 `axis`）。编排与执行的读取规则见 [ADR-0048](0048-production-flow.md)。 |
| `Preference`（内嵌于 `JobType.preferences.allowed`，不单独成资源） | `id`、`title`、`description` |
| `Preset` | `key`、`title`、`description`、`job_type`、`params`、`fill: string[]` |
| `Allocator` | `id`、`title`、`description`、`origin`、`product_ids: string[]`（平台算子为 `[]`，表示全部产品）、`default: boolean` |
| `Exporter` | `format`、`title`、`description`、`origin`（平台通用 ZIP 为 `origin = PLATFORM` 的一项） |
| `Player` | `id`、`title`、`product_ids: string[]`、`uses: PlayerUse[]`、`entry`（相对试玩器构建根的 html 路径，入口地址 `/players/{game_id}/{entry}`，ADR-0029） |
| `ErrorCode` | `code`、`status: int32 \| null`、`title`、`hint \| null`、`retryable: boolean`、`origin` |
| `Tool` | `name`、`title`、`description`、`input_schema`、`output_schema`（JSON Schema 2020-12，顶层是对象、不含 `x-ref`；ADR-0027 §8） |
| `ToolCall` / `ToolResult` | `{ input: object }` / `{ output: object }`：`input` 按工具的 `input_schema` 校验，`output` 合 `output_schema` |

全部注册数据列表只接受 `page` / `page_size`，按声明顺序返回（§1.2）；按产品 / 用途 / 类型筛选、搜索都在前端本地做。

G6、G7 的路由由 `albums` 模块提供（OpenAPI tag 仍为 `games`），列表里平台项在前、游戏项按声明顺序：平台的推荐优先算子 `recommended_first` 与通用 ZIP 导出器属于 `albums`，`games` 不能反向依赖它（ADR-0012，agent 裁决，M3）。G8 的路由由 `play` 模块提供（OpenAPI tag 仍为 `games`；ADR-0012，agent 裁决，M4）。

| # | 方法 | 路径 | 用途 | 主要请求（类型） | 主要响应（类型） | 错误码 | 备注 | 能力 | 准入 | 里程碑 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| G1 | GET | `/api/games` | 顶栏切游戏 | — | `Page<Game>` | — | 无游戏前缀（§5.5） | C-games-01 | SERVER | M1 |
| G2 | GET | `/products` | 产品声明与属性声明 | — | `Page<Product>` | — | 代码里声明的产品在前；已登记但代码里不再声明的（待删除或待改名）也返回已生效的声明，`pending` 说明待办；没有停用状态（M10，ADR-0043 §4） | C-products-01 | SERVER | M1 |
| G3 | GET | `/job-types` | 新建生产、说明书、调用关系图、算子页的偏好 | — | `Page<JobType>`（含 schema 与内嵌偏好） | — | 含平台与游戏类型（`origin`）；调用关系、偏好「用于哪里」前端用全量算 | C-games-01、C-production-01 | SERVER | M1 |
| G4 | GET | `/presets` | 快捷生产、预填 | — | `Page<Preset>` | — | | C-production-13 | SERVER | M2 |
| G6 | GET | `/allocators` | 算子页、自动分配下拉 | — | `Page<Allocator>` | — | 归 `albums`；平台项在前；前端按 `product_ids` 本地筛（`[]` 为全部产品）；CLI 用它发现 `:allocate` 的 `allocator` 取值 | C-albums-04 | SERVER | M3 |
| G7 | GET | `/exporters` | 用途与交付格式 | — | `Page<Exporter>` | — | 归 `albums`；album_kind 为 LEVELS、ASSETS、GENERAL 或 null（不可新建），products 限定可手工添加的产品（素材册仅直出储备件），contracts 提供必需位置与 outputs 的角色、键、产品和规格 | C-exports-02 | SERVER | M3 |
| G8 | GET | `/players` | 试玩、预览 | — | `Page<Player>` | — | 归 `play`；按声明顺序；同产品同用途第一个为默认（ADR-0029 §1）；前端按 `product_ids`、`uses` 本地筛 | C-play-01 | SERVER | M4 |
| G9 | GET | `/error-codes` | 失败码说明（类型说明书、`erp4 explain`） | — | `Page<ErrorCode>` | — | 前端显示 problem 直接用 `title`；Job 详情用 `failure.hint`，不查本表 | C-games-01 | SERVER | M2 |
| G10 | GET | `/tools` | CLI `erp4 api listTools`、`erp4 mcp` 发现工具 | — | `Page<Tool>` | — | 按声明顺序；工具的 schema 是列表里的数据，不进 OpenAPI，增删工具不改合同（ADR-0027 §8）；工作台不用 | C-games-05 | SERVER | M9 |
| G11 | POST | `/tools/{tool_name}:call` | CLI `erp4 api callTool`、`erp4 mcp` 调用工具 | 头 `X-Client`；`ToolCall` | `200 ToolResult` | `TOOL_NOT_FOUND` 404、`VALIDATION_FAILED` 422（`errors[].pointer` 在 `/input` 下，同 J3 的 `/params`）、`TOOL_FAILED` 500、`TOOL_OUTPUT_INVALID` 500 | 只读 POST：同步计算，不写库、不审计、不要 `Idempotency-Key`；游戏的算法只在服务端（ADR-0027 §8） | C-games-05 | SERVER | M9 |
| G12 | GET | `/product-plan` | 「产品与档位」页的待确认区、`erp4 products plan` | — | `ProductPlan` | — | 单例；api 启动时算出（ADR-0043 §1）；条目 `impact` 由 api 点件数后写入，读不触发计算 | C-products-05 | STATE、SERVER | M10 |
| G13 | POST | `/products/{product_id}:apply` | 确认一条计划条目并执行（对象动作 Job，`products.apply`） | 头 `Idempotency-Key`；`{ plan_digest, backfill?: { <属性名>: 值 } }`（`plan_digest` 取自 G12 该条目的 `digest`；`backfill` 只给新增必填 `GIVEN` 属性的回填值，值是单个值或 `{ <item_id>: 值 }` 按件映射，映射须覆盖全部缺值件） | `202` + `Job`（`target = { PRODUCT, id, apply }`） | `PRODUCT_NOT_PENDING` 409、`PRODUCT_PLAN_STALE` 409（摘要已变，两人同时确认时后到者）、`PRODUCT_APPLY_BLOCKED` 409（`holders[]`：未结束的 Job、被别的产品的件派生、在已发布的册里）、`PRODUCT_BACKFILL_INVALID` 422（回填值不合声明或给了 `MEASURED`、`PRODUCED` 属性）、`IDEMPOTENCY_KEY_CONFLICT` 409 | 路径上的 `product_id` 是已登记的产品（改名为旧 id）；队列 `products.apply` 全局并发 1；Job 未结束时再次确认 `PRODUCT_PLAN_STALE`；Job 参数 = `{ product_id, plan_digest, backfill? }`；执行：事务外判定（要读原件）、事务内分批写、可续跑，不合规的件进回收站并记原因，改名与删除迁移或清理全部引用（ADR-0043 §5）；草稿册里放着转为不合规的件先摘出格再进回收站；Job 失败码 `PRODUCT_APPLY_BLOCKED`、`PRODUCT_PLAN_STALE`、`PRODUCT_NOT_PENDING`、`PRODUCT_BACKFILL_INVALID`、`ITEM_CONTENT_MISSING`、`ITEM_HAS_HOLDERS`；审计 `PRODUCT_APPLY`、变更记录同事务写入 | C-products-05 | STATE、JUDGE | M10 |
| G14 | POST | `/products/{product_id}:recheck` | 声明里的函数（校验、测量、偏好排序）改了，按新代码重校 | — | `200` + `ProductPlan` | `PRODUCT_NOT_FOUND` 422（产品不在代码里） | 把该产品作为一条「影响旧件」条目（`recheck: true`）加入计划并冻结；已在计划里则不变（也不写审计）；审计 `PRODUCT_RECHECK` | C-products-05 | STATE | M10 |
| G15 | GET | `/products/{product_id}/changes` | 产品详情的变更历史 | — | `Page<ProductChangeRecord>` | — | 按时间倒序；已删除的产品历史仍可查（`product_id` 不必已登记） | C-products-05 | STATE | M10 |
| G16 | GET | `/api/game-retirements` | `erp4 games retire plan`，首页「待处理」 | — | `Page<GameRetirement>`（游戏 id、显示名、逐模块的行数、对象数、字节数、将删除的生图累计费用，计划摘要） | — | 无游戏前缀（§5.5）：待下线的游戏已不在代码里，游戏前缀的接口对它 404；读取时现算，摘要不含计数 | C-games-07 | STATE、AGG | M16 |
| G17 | POST | `/api/game-retirements/{game_id}:apply` | 确认下线并清除数据（对象动作 Job，`games.retire`） | 头 `Idempotency-Key`；`{ plan_digest }` | `202` + `Job`（`target = { GAME, id, retire }`） | `GAME_NOT_FOUND` 404（未登记）、`GAME_NOT_RETIRED` 409（游戏仍在代码里）、`GAME_RETIREMENT_STALE` 409（摘要已变）、`GAME_RETIREMENT_RUNNING` 409、`IDEMPOTENCY_KEY_CONFLICT` 409 | 无游戏前缀（§5.5）；Job 与审计 `GAME_RETIRED` 不属于任何游戏 | C-games-07 | JUDGE | M16 |

产品生命周期（ADR-0043）：api 启动时比对代码声明与登记表里已生效的声明，无损差异自动生效并写变更记录；影响旧件、删除产品、改名写进计划、冻结该产品（`PRODUCT_FROZEN` 422：受理、导入、放件、入库被拒，其他产品不受影响）。`products.apply` 是平台 Job（`kind = OBJECT_ACTION`，公开，参数 `{ product_id, plan_digest, backfill? }`，结果 `{ kind, items_affected, items_trashed }`），只经 G13 提交。

#### 2.2 jobs（平台）

`Job`：

| 字段 | 类型 / 说明 |
| --- | --- |
| `id`、`type` | string |
| `state` | `JobState` |
| `source` | `RequestSource`（受理来源；子 Job 为 `JOB`） |
| `source_ref` | `{ kind: ObjectKind, id: string } \| null`（`SCHEDULE` 来源时为该定时；中性引用，名称由前端按 id 取） |
| `parent_job_id`、`root_job_id`、`call_key` | 树；批量条目 `call_key = entry:<序号>` |
| `child_count` | int32（批量查询算出，供「展开」） |
| `target` | `{ kind: ObjectKind, id, action } \| null`（对象动作） |
| `params`、`basis` | 冻结的参数；冻结的执行依据（所选偏好 / 分配算子 / 供应商与模型、规则快照、代码指纹） |
| `inputs` | `[{ role, ref_kind: RefKind, ref_id }]`（来自 `job_inputs`） |
| `outputs` | `{ count: int32, first: { ref_kind: RefKind, ref_id: string } \| null }`（来自 `job_outputs`；中性引用，平台不认识业务。缩略图、标题等由前端收集一页的 `ref_id` 后调一次 `items:search { id[] }` 取得，用户 2026-11-29「按建议」，对齐 Kiln 的中性 Job 外壳） |
| `result` | 按类型固定（见 `JobType.result_schema`）；平台固定外壳：产件类 `items: [{ item_id, rank: int32, recommended, matched: boolean \| null }]`，批量 `entries: [{ index: int32, call_key, job_id, state, code: string \| null }]`（`code` 为失败条目的失败码）、`selected: string[]`（选交件 id，按选交顺序，与 `job_outputs` 同一集合，前端用 `items:search { id[] }` 列出）、`unavailable: string[]`（重试复用的成功条目中已删除的件，ADR-0015）、`recommended: string[]`（排名批量推荐的件 id，按名次；不排名的批量为空，ADR-0015 §7），导出类 `files: [{ name, media_type, size_bytes: int64, expires_at }]`；自动分配见 ADR-0026 §3 |
| `failure` | `{ code, title, hint \| null, retryable, detail?, problems?: ExportProblem[] } \| null`（`problems` 只在登记的 code 下出现，§1.5） |
| `attempt` | int32 |
| `progress` | `{ done: int32, failed: int32, total: int32 } \| null` |
| `cost` | `Cost \| null` |
| `priority` | int32 |
| `idempotency_key` | string \| null |
| `handled` | boolean（只对 FAILED 的根有意义） |
| `created_at`、`started_at`、`finished_at` | date-time（后两者可空；耗时前端相减） |
| `actions` | `{ retry, cancel, set_handled, rerun }` |

`actions` 判定：`retry` reason ∈ `JOB_NOT_RETRYABLE`（非失败、链上有不可重试节点、花费不明）/ `JOB_RETRY_SCHEDULED` / `JOB_RETRY_BASIS_CHANGED`；`cancel` reason ∈ `JOB_ALREADY_FINISHED` / `JOB_NOT_CANCELABLE`（非根）；`set_handled` reason = `JOB_NOT_HANDLEABLE`；`rerun`（以此参数再生产）reason = `JOB_TYPE_NOT_SUBMITTABLE`（INTERNAL、对象动作或类型已消失）。

| # | 方法 | 路径 | 用途 | 主要请求（类型） | 主要响应（类型） | 错误码 | 备注 | 能力 | 准入 | 里程碑 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| J1 | GET | `/jobs` | 生产记录、首页、按件反查、子树、找回分配方案 | `scope: Scope`（默认 `GAME`）、`type[]`、`visibility[]`（缺省只 `PUBLIC`）、`state[]`、`source[]`、`root_only: boolean`、`parent_job_id`、`root_job_id`、`handled: boolean`、`target_kind`、`target_id`、`target_action`、`input_ref_kind`+`input_ref_id`、`output_ref_kind`+`output_ref_id`、`output_type`、`output_type_known: boolean`、`source_ref_id`、`created_at_from/to`、`finished_at_from/to`、`q`（短码后缀）；sort ∈ `created_at`、`started_at`、`finished_at` | `Page<Job>` | — | 2 秒轮询未结束项；引擎只认中性 `ref_kind/ref_id`（0012）；按 id 读单个用 J2 | C-production-16 | AGG | M2 |
| J2 | GET | `/jobs/{job_id}` | Job 详情 | — | `Job` | — | | C-production-16 | STATE | M2 |
| J3 | POST | `/jobs` | 新建生产（立即）；`validate_only=true` 为填写时检查 | 头 `Idempotency-Key`；查询 `validate_only?: boolean`；`{ type, params, priority?: int32(1–9，默认 5，数值越小越先出队，ADR-0015 §3) }` | `202` + `Job`；重放 `200` + `Job`；`validate_only` 时 `200 { ok: true }` | `JOB_TYPE_NOT_FOUND` 422、`JOB_TYPE_NOT_SUBMITTABLE` 422、`VALIDATION_FAILED` 422（`errors[]` 指 `/params/...`，字段码含 `REF_NOT_FOUND`/`REF_PRODUCT_MISMATCH`）、`ITEM_DELETED` 409、`GRADE_LADDER_PENDING` 409（`target_grade` 所在产品档位待判定）、`PRODUCT_FROZEN` 422、`IMAGE_PROVIDER_NOT_SET` 422、`IMAGE_MODEL_UNSUPPORTED` 422（冻结的模型收不下并入的参考张数或透明背景，M11）、`IMAGE_REFERENCE_MEDIA_TYPE` 422（并入的参考件不是 `image/png`，M11）、`IDEMPOTENCY_KEY_CONFLICT` 409（证据已过期按 `REF_NOT_FOUND` 字段错误报；`IMAGE_REFERENCE_NOT_GRANTED` 只在子 Job 受理时出现，`images.generate` 是 `INTERNAL`、经 J3 提交即 `JOB_TYPE_NOT_SUBMITTABLE`，根的生产没有继承的授予，所以 J3 不会返回它） | 唯一 `NULLS NOT DISTINCT (game_id, idempotency_key)`（0009）；受理时 `lockAlive` 锁原料件；`validate_only` 不落库不入队不花钱、忽略幂等键（0008 §4）；`kind = OBJECT_ACTION` 的类型只能经对象动作端点提交，这里返回 `JOB_TYPE_NOT_SUBMITTABLE`（0010 §2，agent 裁决，M3） | C-production-01、C-production-12 | STATE、SAME | M2 |
| J5 | POST | `/jobs/{job_id}:retry` | 人工重试 | `{ node_job_id?: string }` | `202` + `Job`（根，新尝试号） | `JOB_NOT_RETRYABLE` 409、`JOB_RETRY_SCHEDULED` 409、`JOB_RETRY_BASIS_CHANGED` 409、`JOB_NODE_NOT_IN_CHAIN` 422 | 不用幂等键；条件更新防双击（0015 §4） | C-production-08 | JUDGE | M2 |
| J6 | POST | `/jobs/{job_id}:cancel` | 取消（沿树递归） | — | `200` + `Job` | `JOB_ALREADY_FINISHED` 409、`JOB_NOT_CANCELABLE` 409 | 只能取消根（0015 §6） | C-production-07 | JUDGE | M2 |
| J7 | PATCH | `/jobs/{job_id}` | 标记 / 取消已处理（批量由前端逐个调用） | merge-patch `{ handled: boolean }` | `200` + `Job` | `JOB_NOT_HANDLEABLE` 409 | 只此一个可写字段；审计 `JOB_SET_HANDLED`；需求 §9「已处理」裁定 | C-production-16 | STATE | M5 |
| J8 | POST | `/jobs:batch-retry` | 批量重试 | `{ job_ids: string[1–200] }` | `207 BatchResult` | 每项同 J5 | 一个事务、每项一个保存点；开始时按 id 顺序锁本批 Job 所在树的根（不是 Job 行，避免与树序成环，ADR-0015 §6，M5 实施） | C-production-08 | JUDGE | M5 |
| J9 | POST | `/jobs:batch-cancel` | 批量取消 | 同上 | `207 BatchResult` | 每项同 J6 | 同 J8；工作流在提交后只对成功项取消 | C-production-07 | JUDGE | M5 |
| J11 | GET | `/jobs/{job_id}/attempts` | 尝试与步骤时间线 | — | `Page<{ attempt: int32, state, started_at, finished_at, failure, cost, topology: JobExecutionTopology, steps: [{ name, system_title?, state: StepState, started_at, finished_at, error: { code, detail? } \| null }] }>` | — | 固定按 `attempt` 升序；步骤和调用关系从 DBOS 记录读取，节点引用步骤索引或调用键，见 [ADR-0048](0048-production-flow.md) | C-production-15 | SERVER | M2 |
| J12 | GET | `/jobs/{job_id}/files/{name}` | 下载 Job 产出的临时文件（导出） | — | 字节流 + `Content-Disposition`（中文名用 RFC 5987 `filename*`） | `JOB_FILE_NOT_FOUND` 404、`JOB_FILE_EXPIRED` 410 | 按 `jobs.job_files.expires_at` 判过期（410）；24 小时后物理删除（M3 为用例，M5 登记为系统定时），不在下载时删（0014 §6、0018） | C-exports-01、C-items-06 | BYTES | M3 |

#### 2.3 items（件与档位阶梯）

| 类型 | 主要字段 |
| --- | --- |
| `ItemRow`（列表行） | `ItemSummary` + `attributes: { <name>: AttributeValue }`、`media_type`、`producer_job_id \| null`、`created_at`、`review?: { status, revision, tags, note }`、`actions: { delete, play, review? }` |
| `Item`（详情） | `ItemRow` 全部字段 + `content: { sha256, size_bytes: int64, media_type }`、`report: 同上 \| null`、`sources: [{ role, position: int32 \| null, item: ItemSummary \| null, missing: boolean }]`（直接来源）；删除代次只在回收站条目上（§2.8） |
| `ItemQuery` | `review_status?`（ALL、INVENTORY 或具体审核状态）、`id?: string[]`（≤200，按 id 批量读）、`product_id?`、`grade?: string[]`、`recommended?: boolean`、`producer_job_id?: string[]`、`source_item_id?`、`conditions?: Condition[]`、`q?`、`created_at_from?/to?`、`page`、`page_size`、`sort?: string[]`（元素 ∈ `created_at`、`recommended`、`title`、`grade` 及其 `-` 形式；`title`、`grade` 须给 `product_id`；`-grade` 为阶梯高档在前，未分档与待分档总在最后）、`sort_attribute?: { attribute, order: SortOrder }` |
| `GradeLadder` | `product_id`、`source: GradeLadderSource`、`revision: int64`、`grades: Grade[]`、`code_default: Grade[] \| null`、`tombstones: string[]`、`updated_at \| null`、`actions: { save, reset }`；`Grade = { id: string, title, groups: Condition[][] }` |

`actions`：件 `delete` reason ∈ `ITEM_HAS_HOLDERS` / `ITEM_DELETED`，`play` reason ∈ `PRODUCT_HAS_NO_PLAYER` / `ITEM_DELETED`（试玩不依赖局域网监听，ADR-0029）；列表行与详情同一判定（引用检查器批量接口，每页每检查器 1 次查询，0010）。未启用分级时阶梯 `save` 和 `reset` 均返回 `GRADE_NOT_ENABLED`。已启用时 `save` reason = `PRODUCT_FROZEN`，`reset` reason = `GRADE_LADDER_NOT_OVERRIDDEN`。

M14 模型资产（用户确认，2026-12-18）见 [ADR-0047](0047-on-demand-export.md)。I10 可选 `model_export: { kind: RENDERS 或 HANDOFF, render_ids, include_recipes }`，省略保持原件 ZIP。J3 复用任务入口提交 `production.render_model`（model、name、recipe）与 `pixel_bus.model_skin`（model、render_id、target_slot）。缩略图引用保留 item_id，模型封面额外携带 render_id，全部消费者据此选择 I13。I12 按创建时间和 ID 倒序分页，返回 items、total、cover_id，记录含 id（普通渲染为任务 ID）、model_id、name、recipe、content、model_sha256、image_id、created_at。模型导出最多选 200 份渲染。recipe 用大写枚举与 pixel_width、pixel_height，工作台、CLI、工具和任务保持同一份合同。I14、I16 写入操作记录。所有模型读写限定当前游戏。

M14 离线烘焙扩展（2026-12-20 用户确认）　I12、I17 共用记录。普通记录 ID 为任务 ID。离线记录独立编号，recipe 的 purpose 为 BAKE，保留制作包、版本、源码摘要、工序、实测尺寸和可选的历史原图件 ID。仅普通配方可进预设和相机渲染。

`ItemQuery` 规则：件的一切列表读取（素材库、选件器、按 id 批量读、最近产出、派生件、某 Job 的产出）都走 `items:search`，不设 `GET /items`。有 `conditions`、`grade` 或 `sort_attribute` 时必须且只给一个 `product_id`；`sort_attribute.attribute` 必须是该产品的标量属性（非 `LIST`），按属性类型排序、缺值排最后，`sort` 作次序；条件路径与档位阶梯同一校验；A19 用同一结构。`:count` 计数应用除被分组维度外的全部筛选；`group_by = PRODUCT` 时不得带 `conditions`/`grade`/`sort_attribute`。

| # | 方法 | 路径 | 用途 | 主要请求（类型） | 主要响应（类型） | 错误码 | 备注 | 能力 | 准入 | 里程碑 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| I2 | POST | `/items:search` | 素材库、选件器、按 id 批量读、最近产出、派生件、Job 产出 | `ItemQuery` | `Page<ItemRow>` | `VALIDATION_FAILED` 422（`UNKNOWN_ATTRIBUTE`、`NOT_ALLOWED`、`OUT_OF_RANGE`、`/product_id` `REQUIRED`）、`PRODUCT_NOT_FOUND` 422 | 只读 POST（0007） | C-items-02 | AGG | M2 |
| I3 | POST | `/items:count` | 产品页签件数、各档件数 | `ItemQuery` 去分页排序 + `group_by: CountGroupBy` | `{ groups: [{ key: string, count: int64 }], total: int64 }` | 同 I2 | | C-items-02 | AGG | M2 |
| I4 | GET | `/items/{item_id}` | 件详情抽屉 | — | `Item` | — | 已删件仍可读 | C-items-03 | STATE、JUDGE | M2 |
| I5 | GET | `/items/{item_id}/lineage` | 来源链（最上游 → 本件） | — | `{ nodes: ItemSummary[], edges: [{ item_id, source_item_id, role, position }] }` | — | 有界单对象，递归 CTE；`nodes` 不承诺展示顺序，前端按 `edges` 排 | C-items-03 | AGG | M2 |
| I6 | GET | `/items/{item_id}/content` | 原件查看 / 下载 / 缩略图 | `If-None-Match`、`Range`、`If-Range` | 字节流 + `ETag: "<sha256>"`、`Cache-Control: immutable`、`Accept-Ranges: bytes`；`304`；单区间 `206` + `Content-Range` | `ITEM_CONTENT_MISSING` 404、`RANGE_NOT_SATISFIABLE` 416 | 单区间 `Range`（`a-b`、`a-`、`-n`），多区间、非 `bytes` 单位、写法不对与 `If-Range` 不是当前 ETag 时忽略、整段 `200`；`If-None-Match` 先于 `Range`；HEAD 不开流；文件名「件-<名称>-<短码>.<扩展名>」；普通缩略图取 `thumbnail.item_id` 原件，有 `render_id` 时走 I13 | C-items-03、C-items-04 | BYTES | M2 |
| I7 | GET | `/items/{item_id}/report` | 报告 | 同上 | 同上 | `ITEM_HAS_NO_REPORT` 404、`RANGE_NOT_SATISFIABLE` 416 | `application/vnd.erp4.report+json` 时为 `ReportDocument` | C-items-03 | BYTES | M2 |
| I8 | DELETE | `/items/{item_id}` | 删除进回收站 | — | `204` | `ITEM_HAS_HOLDERS` 409（`holders[]`）、`ITEM_DELETED` 409 | 先 `FOR UPDATE` 锁件行再查持有者；删除代次 +1 | C-items-05 | JUDGE | M5 |
| I9 | POST | `/items:batch-delete` | 批量删除 | `{ item_ids: string[1–200] }` | `207 BatchResult` | 每项同 I8 | 同批先产物后来源 | C-items-05 | JUDGE | M5 |
| I10 | POST | `/items:export` | 所选件原件或模型资源 ZIP | 头 `Idempotency-Key`；`{ item_ids: string[1–200], model_export? }` | `202` + `Job`（`result.files[]`，经 J12 下载） | `VALIDATION_FAILED` 422（`/item_ids/3` `REF_NOT_FOUND`） | Job 类型 `items.export` 为 `PLAIN` + `PUBLIC`（没有单一目标对象，不走对象动作端点，agent 裁决，M5 实施）；Job 失败码 `ITEM_EXPORT_TOO_LARGE`、`ITEM_CONTENT_MISSING`（受理后软删的件照常导出，已清除的件报此码）；同输入字节相同；属性表 CSV 由前端生成（ADR-0010） | C-items-06 | BYTES | M5 |
| I11 | POST | `/items:import` | 导入件（CLI、测试与种子；工作台只对 `importable` 产品） | `multipart/form-data`：`metadata`（`{ product_id, attributes, sources[], import_key }`，必须是第一个字段）+ `content` + 可选 `report`；`attributes` 只含 `GIVEN` 属性，`MEASURED` 由 `measure_content` 量出，传 `MEASURED` 或 `PRODUCED` 即 `ITEM_ATTRIBUTE_INVALID` 422（M11，ADR-0042 §1、§7） | `201` + `Item`；同键同内容 `200` | `ITEM_CONTENT_INVALID` 422、`ITEM_REPORT_INVALID` 422（报告不合 `ReportDocument`）、`ITEM_ATTRIBUTE_INVALID` 422、`MEDIA_TYPE_NOT_ALLOWED` 422、`PRODUCT_FROZEN` 422、`IMPORT_KEY_CONFLICT` 409、`PAYLOAD_TOO_LARGE` 413（上限按产品 `media.max_bytes`，M11） | 业务唯一键 `(game_id, import_key)`，不用 `Idempotency-Key`（0009）；M2 起种子与测试要用；按产品上限、`metadata` 在前、拒收 `MEASURED` 自 M11 | C-items-07 | STATE | M2 |
| I12 | GET | `/items/{item_id}/renders` | 读取模型的渲染记录与封面 | 分页 | 记录、总数、封面 ID | `NOT_FOUND` 404 | 当前游戏 | C-items-03 | STATE | M14 |
| I13 | GET | `/items/{item_id}/renders/{render_id}/content` | 下载指定渲染原图 | 同 I6 | PNG 字节流 | `ITEM_CONTENT_MISSING` 404 | 校验所属模型 | C-items-03 | BYTES | M14 |
| I14 | PUT | `/items/{item_id}/render-cover` | 选择或取消封面 | `{ render_id: UUID 或 null }` | 204 | `VALIDATION_FAILED` 422 | 只认本模型记录 | C-items-03 | STATE | M14 |
| I15 | GET | `/render-presets` | 本游戏共享渲染预设 | — | `{ presets } + ETag` | — | 参数集合 | C-items-03 | STATE | M14 |
| I16 | PUT | `/render-presets` | 整体替换预设 | `If-Match`、`{ presets: [{ name, recipe }] }` | 更新后集合与 ETag | `PRECONDITION_*`、`VALIDATION_FAILED` | 名称唯一，旧结果不变 | C-items-03 | STATE | M14 |
| I17 | POST | `/items/{item_id}/renders` | 登记离线烘焙 | multipart，metadata 含名称、工序、收据和可选原图件 ID，content 为 PNG | 200 模型出图记录 | `VALIDATION_FAILED`、`ITEM_DELETED`、`NOT_FOUND` | 校验游戏、模型和图片摘要，同一输出重复登记返回原记录 | C-items-03 | STATE | M14 |
| I18 | PUT | `/items/{item_id}/review` | 人工选片，仅采用或淘汰 | `{ status, revision, tags?, note? }` | 204 | `NOT_FOUND` 404、`VALIDATION_FAILED`/`ITEM_REVIEW_NOT_REQUIRED`/`PRODUCT_FROZEN` 422、`ITEM_DELETED`/`ITEM_REVIEW_CONFLICT`/`ITEM_REVIEW_FINAL` 409 | 按产品和决定校验标签，版本与决策同事务更新，采用与淘汰可互相改判，参考不可变，写审计。I2/I3 按 review_status 过滤，I2/I4 返回 review 与 actions.review | C-items-11 | STATE、JUDGE | M17 |
| L1 | GET | `/grade-ladders` | 产品列表的档位来源列 | `product_id[]`、`source[]` | `Page<GradeLadder>` | — | 固定按 `product_id` 升序；逐产品读 L2 是 N+1 | C-products-04 | STATE | M5 |
| L2 | GET | `/grade-ladders/{product_id}` | 阶梯编辑、档位选择 | — | `GradeLadder` + `ETag` | — | 无阶梯返回 `source = NONE`，非 404 | C-products-04 | STATE | M2 |
| L3 | PUT | `/grade-ladders/{product_id}` | 保存（整体覆盖，同事务重判全部件含已删） | `If-Match`（取自 L2 的 `ETag`，无阶梯时同样有）；`{ grades: Grade[] }` | `200` + `GradeLadder` + 新 `ETag` | `PRECONDITION_*`、`GRADE_LADDER_INVALID` 422（`errors[]` 如 `/grades/2/groups/0/1/attribute`）、`GRADE_ID_TOMBSTONED` 422、`GRADE_ID_RESERVED` 422、`GRADE_LIMIT_EXCEEDED` 422、`GRADE_REFERENCED_BY_CURVE` 422（缺少曲线引用的档位）、`PRODUCT_FROZEN` 422 | 0023 §4；重判为单条 SQL | C-products-04 | STATE、JUDGE | M5 |
| L4 | DELETE | `/grade-ladders/{product_id}` | 回到代码默认 | `If-Match` | `200` + `GradeLadder` | `PRECONDITION_*`、`GRADE_LADDER_NOT_OVERRIDDEN` 409、`PRODUCT_FROZEN` 422（产品已离开代码或有待确认的变更，没有默认可回；M5 实施补列，M10 改名） | 同事务重判；回到默认时丢掉的运行时档位进墓碑 | C-products-04 | STATE、JUDGE | M5 |
| L5 | POST | `/grade-ladders/{product_id}:preview` | 试算 | `{ grades: Grade[], sample_limit?: int32(1–50，默认 10) }` | `{ grades: [{ id, before_count: int64, after_count: int64 }], ungraded: { before_count, after_count }, changed_samples: [{ item: ItemSummary, before, after }] }` | 同 L3 的 422 | 只算不落库 | C-products-05 | SAME、AGG | M5 |

#### 2.4 images

| 类型 | 主要字段 |
| --- | --- |
| `Evidence` | `id`、`job_id`、`root_job_id`、`media_type`、`size_bytes: int64`、`created_at`、`expires_at: string \| null`（派生值：`created_at` + 模块设置 `evidence_retention_days`，未设为 null 即永久；用户 2026-12-13：默认永久，按模块环境变量设保留天数）、`pinned`（被件的报告引用、不过期，ADR-0018 §4） |
| `ImageSettings` | `provider: ImageProvider \| null`、`default_model \| null`、`revision: int64`、`providers: [{ id: ImageProvider, title, configured: boolean, models: [{ id, title }] }]`（只读选项；`configured` = 密钥是否存在，不返回密钥） |

| # | 方法 | 路径 | 用途 | 主要请求（类型） | 主要响应（类型） | 错误码 | 备注 | 能力 | 准入 | 里程碑 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| M1 | GET | `/image-evidence` | 证据选择器（`x-ref EVIDENCE`）、Job 详情候选 | `id[]`、`job_id[]`、`root_job_id` | `Page<Evidence>` | — | 固定按 `-created_at`；过期行与对象一并清理 | C-images-05 | STATE | M4 |
| M2 | GET | `/image-evidence/{evidence_id}/content` | 查看原图 | `Range`、`If-Range` | 字节流 + `ETag: "<sha256>"`、`Accept-Ranges: bytes`；单区间 `206` + `Content-Range` | `EVIDENCE_EXPIRED` 410、`RANGE_NOT_SATISFIABLE` 416 | 区间规则同 I6；HEAD 不开流 | C-images-05 | BYTES | M4 |
| M3 | GET | `/image-settings` | 算子页生图一节 | — | `ImageSettings` + `ETag` | — | 每游戏一份；`configured` 只有服务端知道 | C-images-01 | STATE、SERVER | M4 |
| M4 | PUT | `/image-settings` | 设置供应商与默认模型 | `If-Match`；`{ provider, default_model }` | `200` + `ImageSettings` + 新 `ETag` | `PRECONDITION_*`、`IMAGE_MODEL_UNKNOWN` 422、`IMAGE_PROVIDER_NOT_CONFIGURED` 422 | 审计 before/after | C-images-01 | STATE | M4 |

#### 2.4a texts（ADR-0019 §12）

| 类型 | 主要字段 |
| --- | --- |
| `TextSettings` | 与 `ImageSettings` 同形：`provider: TextProvider \| null`、`default_model \| null`、`revision: int64`、`providers: [{ id: TextProvider, title, configured: boolean, models: [{ id, title }] }]` |

| # | 方法 | 路径 | 用途 | 主要请求（类型） | 主要响应（类型） | 错误码 | 备注 | 能力 | 准入 | 里程碑 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| X1 | GET | `/text-settings` | 算子页文本模型一节 | — | `TextSettings` + `ETag` | — | 每游戏一份；未设置时 `provider`、`default_model` 为 `null`、`revision` 0 | C-texts-01 | STATE、SERVER | M5 |
| X2 | PUT | `/text-settings` | 设置文本模型供应商与默认模型 | `If-Match`；`{ provider, default_model }` | `200` + `TextSettings` + 新 `ETag` | `PRECONDITION_*`、`TEXT_MODEL_UNKNOWN` 422、`TEXT_PROVIDER_NOT_CONFIGURED` 422 | 审计 `TEXT_SETTINGS_UPDATE` before/after | C-texts-01 | STATE | M5 |

X1、X2 为文本模型设置（ADR-0019 §12），记在 M5 名下（合同里程碑不再前移）。

#### 2.4b audio（ADR-0042 §7，M11 阶段 3）

| 类型 | 主要字段 |
| --- | --- |
| `AudioEvidence` | 与 `Evidence` 同形：`id`、`job_id`、`root_job_id`、`media_type`、`size_bytes: int64`、`created_at`、`expires_at: string \| null`（同 `Evidence`）、`pinned` |
| `AudioSettings` | 按 `type` 三对：`sfx: AudioTypeSetting`、`music: AudioTypeSetting`、`voice: AudioTypeSetting`（`{ provider: AudioProvider \| null, default_model \| null }`，三对一起保存：根 Job 受理时不知道子 Job 的类型，三对一并冻结；某一对可为空，`audio.generate` 受理时自己类型的一对为空即 `AUDIO_PROVIDER_NOT_SET`）、`revision: int64`、`providers: [{ id: AudioProvider, title, configured: boolean, models: [{ id, title, capabilities }] }]`（`models` 只读，`capabilities` 是能力字典的投影：服务的类型、参考图张数、时长、输出格式、歌词与段落、说话人与音色、提示词上限；ADR-0042 §7、§后果 ⑤） |

| `AudioWorkspace` | `directions: [{ id, name, style, cells: [{ key, brief, items: uuid[] }] }]`、`stars: uuid[]`、`combinations: [{ id, name, choices: [{ key, item_id, direction_id }], baseline?: sha256 }]`、`reviews: [{ combination_id, snapshot, scene, note }]`。单件候选只能属于一格，组合按 key 唯一，收藏与意见须引用现存对象 |
| `AudioWorkspaceInput` | `{ activation: string, workspace: AudioWorkspace }`；`activation` 为当前声音设计及交付合同的稳定摘要 |
| `AudioWorkspaceView` | `{ activation, design: AudioDesign, workspace: AudioWorkspace, eligible_ids: uuid[] }`，资格从已关联音频件及当前册位条件实时派生 |

| # | 方法 | 路径 | 用途 | 主要请求（类型） | 主要响应（类型） | 错误码 | 备注 | 能力 | 准入 | 里程碑 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| V1 | GET | `/audio-evidence` | Job 详情的音频候选、证据选择器 | `id[]`、`job_id[]`、`root_job_id` | `Page<AudioEvidence>` | — | 固定按 `-created_at`；过期行与对象一并清理；不并入 `/image-evidence`（模块归属） | C-audio-01 | STATE | M11 |
| V2 | GET | `/audio-evidence/{evidence_id}/content` | 试听原始返回 | — | 字节流 | `EVIDENCE_EXPIRED` 410 | | C-audio-01 | BYTES | M11 |
| V3 | GET | `/audio-settings` | 算子页音频一节 | — | `AudioSettings` + `ETag` | — | 每游戏一份；`configured` 只有服务端知道；带只读 `models`（各模型的能力字典投影，工作台按它渲染生成表单，ADR-0042 §7） | C-audio-01 | STATE、SERVER | M11 |
| V4 | PUT | `/audio-settings` | 设置音频供应商与默认模型 | `If-Match`；`{ sfx: { provider, default_model }, music: { provider, default_model }, voice: { provider, default_model } }` | `200` + `AudioSettings` + 新 `ETag` | `PRECONDITION_*`、`AUDIO_MODEL_UNKNOWN` 422、`AUDIO_PROVIDER_NOT_CONFIGURED` 422、`AUDIO_MODEL_UNSUPPORTED` 422（默认模型不服务该对的类型） | 审计 `AUDIO_SETTINGS_UPDATE` before/after；某一对可为 `{ provider: null, default_model: null }`；已有的两对设置行由迁移补 `voice: null` | C-audio-01 | STATE | M11 |

| V5 | GET | `/audio-workspace` | 音频矩阵及 CLI 读取设计、候选、收藏和组合 | — | `AudioWorkspaceView` + `ETag` | `NOT_FOUND` 404 | 每游戏一份，音频件资格从当前合同实时派生 | C-audio-02 | STATE | M16 |
| V6 | PUT | `/audio-workspace` | 原子保存音频矩阵、收藏与选型组合 | `If-Match`，`AudioWorkspaceInput` | `AudioWorkspaceView` + 新 `ETag` | `PRECONDITION_*`、`VALIDATION_FAILED` 422 | 校验当前激活摘要、精确用途和选用资格，引用与编辑同事务；审计 `AUDIO_WORKSPACE_SAVE` | C-audio-02 | STATE | M16 |

#### 2.5 albums（册、格、候选、分配、导出、所在册位）

| 类型 | 主要字段 |
| --- | --- |
| `AlbumFill` | `cell_count: int32`、`filled_count: int32` |
| `AlbumRow`（列表行，无 ETag） | `id`、`name`、`state`、`revision`、`slot_count`、`fill: AlbumFill`、`cover: { item_id } \| null`、`created_at`、`updated_at`（含放置）、`actions: { copy, delete }` |
| `Album`（册头，带 `ETag`） | `id`、`name`、`state`、`revision: int64`、`exporter`（交付导出器 `format`，建册时固定，M12）、`manifest: { pack, digest, contract_digest? } \| null`（清单绑定与 ERP4 算出的最后一次应用的摘要，M12）、`slots: [{ id, name, requirements: [{ product_id, count: int32 }], spec: object \| null, conditions: Condition[], state: SlotState, title: string \| null, brief: string \| null, target: string, part: string \| null, variant: int32 }]`（`spec` 起的八项 M12 与 M13，ADR-0042 §9、ADR-0044 §7：`spec` 只由 A20 写入；`target`、`part`、`variant` 由清单写入，A2 与 A6 建的册位取 `target` = 名字、`part` = null、`variant` = 1；`conditions` 由产品的 `slot_spec` 从 `spec` 现算、只读，没有 `spec` 为空数组）（顺序即位置；格数 = `count` 之和，前端求）、`published_at \| null`、`created_at`、`deleted_at \| null`、`actions: { edit, withdraw, allocate, copy, delete }`；**不含**依赖格填充的字段 |
| `Cell` | `id`、`slot_id`、`product_id`、`item: ItemSummary \| null` |
| `AlbumCells`（`/cells`，无 ETag） | `cells: Cell[]`、`actions: { publish, export }`、`problems[]`（清单里已不存在的册位与件不再满足条件的格，含原因，2b 块 8）；册位状态、填充计数、进度由前端按 `cells` 分组算出 |
| `RemovedCell` | `slot_id`、`cell_id`、`item: ItemSummary`（`:set-slots?validate_only=true` 的预览数据，不是 problem 扩展） |
| `Placement` | `album: ObjectRef`、`album_state`、`slot_id`、`slot_index: int32`、`cell_id`、`item_id` |

分配方案不设资源：方案就是分配 Job 的 `result`（`result_schema` 见 ADR-0026 §3），预览由前端组合 J2 + A11 + I2 `{ id[] }`。

`actions` 判定：已删除的册上所有动作优先返回 `ALBUM_DELETED`，所有写操作（A4–A17）同样返回 409 `ALBUM_DELETED`，下表不逐行重复（agent 裁决，M3）；其余：`edit` reason = `ALBUM_PUBLISHED`；`withdraw` = `ALBUM_NOT_PUBLISHED`；`allocate` ∈ `ALBUM_PUBLISHED` / `ALBUM_HAS_NO_CELLS`；`copy` / `delete` = `ALBUM_DELETED`；`publish` ∈ `ALBUM_NOT_FULL`（「还有 3 格未填」）/ `ALBUM_PUBLISHED`；`export` = `ALBUM_NOT_PUBLISHED`。

改结构语义（`:set-slots`）：`slots` 数组顺序即位置；带 `id` 的元素保留该册位的 id、格 id 与件，某产品的要求缩小时在该产品的格内先移除空格、不够再从末尾移除已填格（其件离开本册，ADR-0026 §2，agent 裁决，M3 审查），增大时追加新格；冻结产品（待确认变更，ADR-0043 §4）的要求只能保留或减少，新增或增大 → 422 `PRODUCT_FROZEN`；不带 `id` 的元素是新册位、生成新格；数组里缺席的已有册位连同其格被移除。

| # | 方法 | 路径 | 用途 | 主要请求（类型） | 主要响应（类型） | 错误码 | 备注 | 能力 | 准入 | 里程碑 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A1 | GET | `/albums` | 册列表、首页未填满草稿册、执行对象名称 | `id[]`（最多 200）、`state[]`、`filled: boolean`（已填满且至少一格）、`q`、`created_at_from/to`、`updated_at_from/to`；sort ∈ `updated_at`、`created_at`、`name` | `Page<AlbumRow>` | — | `fill`、`cover` 需全量格，批量算出 | C-albums-08 | STATE、AGG | M3 |
| A2 | POST | `/albums` | 新建 | `{ name, exporter, contract_digest?, slots?: [{ name, requirements[] }] }`（只选 G7 可新建的格式，ASSETS 必填 contract_digest，与 slots 互斥，服务端按合同生成独立清单。手工模板展开在前端；`exporter` 必填，平台 `zip` 也可，建册后不能改；不收 `spec`，M12） | `201` + `Album` + `ETag` | `EXPORTER_NOT_FOUND` 422（M12）、`ALBUM_LIMIT_EXCEEDED` 422、`PRODUCT_NOT_FOUND` 422、`PRODUCT_FROZEN` 422、`VALIDATION_FAILED` 422（同一册位内产品重复 `DUPLICATE`、`count < 1`） | 无幂等键 | C-albums-01 | STATE | M3 |
| A3 | GET | `/albums/{album_id}` | 册编辑册头 | — | `Album` + `ETag` | — | 已删册可读 | C-albums-01 | STATE | M3 |
| A4 | PATCH | `/albums/{album_id}` | 改名 | `If-Match`；merge-patch `{ name }` | `200` + `Album` | `PRECONDITION_*`、`ALBUM_PUBLISHED` 409 | 修订号 +1 | C-albums-01 | STATE | M3 |
| A6 | POST | `/albums/{album_id}:set-slots` | 设置册位；`validate_only=true` 为改结构前预检 | `If-Match`（`validate_only` 时可选）；查询 `validate_only?`；`{ slots: [{ id?, name, requirements[] }] }` | `200` + `Album`；`validate_only` 时 `200 { ok: true, removed: RemovedCell[] }` | `PRECONDITION_*`、`ALBUM_PUBLISHED` 409、`ALBUM_LIMIT_EXCEEDED` 422、`ALBUM_SLOT_NOT_FOUND` 422、`PRODUCT_*` 422、`VALIDATION_FAILED` 422（同 A2） | 修订号 +1；≤1000 册位 / 5000 格；缩小时同一产品内先移除空格、不够再从末尾移除已填格，预检 `removed[]` 与正式请求同一函数（ADR-0026）；冻结产品只能保留或减少（`PRODUCT_FROZEN`，M10）；不收 `spec`，按 id 保留的册位保留 `spec`、`state`、`title`、`brief`；合同册保留必需键与产品，允许增减额外单件槽并重算清单摘要。其他绑定清单的册只允许移除 `STALE` 册位，其余改动 409 `ALBUM_MANIFEST_BOUND`（M12） | C-albums-01 | STATE、SAME | M3 |
| A7 | DELETE | `/albums/{album_id}` | 删除进回收站 | `If-Match`（正式发布含未归档旧册要求精确册头 ETag） | `204` | `PRECONDITION_*`、`ALBUM_DELETED` 409 | 修订号与代次 +1 | C-albums-01 | JUDGE | M3 |
| A8 | POST | `/albums/{album_id}:publish` | 发布 | `If-Match`，正式册可带 `Idempotency-Key` | 正式册 `202` + `Job`，通用册 `200` + `Album` | `PRECONDITION_*`、`ALBUM_NOT_FULL` 409、`ALBUM_PUBLISHED` 409、`ALBUM_SPEC_UNMET` 409（`problems[]` 定位到格）、`ALBUM_SLOTS_STALE` 409、`ALBUM_ITEMS_NOT_APPROVED` 409（`problems[]` 定位到格）、`ALBUM_DELIVERY_UNMET` 409（`problems[]` 可定位到整册、槽或格，M13）、`EXPORTER_NOT_FOUND` 422（册上的导出器已不存在）（除 `ALBUM_DELIVERY_UNMET` 外 M12） | 修订号 +1；条件按格内件当前的属性现算（M12） | C-albums-03、C-albums-09 | JUDGE | M3 |
| A9 | POST | `/albums/{album_id}:withdraw` | 撤回为草稿 | `If-Match` | `200` + `Album` | `PRECONDITION_*`、`ALBUM_NOT_PUBLISHED` 409 | 修订号 +1 | C-albums-03 | JUDGE | M3 |
| A10 | POST | `/albums/{album_id}:copy` | 复制为新草稿（结构与件） | `{ name? }` | `201` + `Album` + `Location` | `ALBUM_DELETED` 409 | | C-albums-01 | STATE | M3 |
| A11 | GET | `/albums/{album_id}/cells` | 格、发布 / 导出可用性（册位地图与填充前端算） | — | `AlbumCells`（含审核时的册名、册位名、逐格非阻断提示和摘要；`problems[]` 的 `ITEM_NOT_APPROVED` 另带 `unapproved_item_ids`，指出格内未采用的件或直接来源） | — | 分页豁免（≤5000，§5.3）；无 ETag | C-albums-02、C-albums-07 | AGG、JUDGE | M3 |
| A12 | POST | `/albums/{album_id}:set-cells` | 放入 / 替换 / 移出 / 多格清空（原子），支持换件预演 | 查询 `validate_only?`，`{ changes: [{ cell_id, expected_item_id: string \| null, item_id: string \| null }] (1–200) }`，不带 `If-Match`；放入的件经 `items.lockAlive` 加锁 | `200 { cells: Cell[], sources: [{ cell_id, role, position, before_item_id, after_item_id }] }`（返回格与换件前后的直接来源，预演不写入） | `ALBUM_CELL_CONFLICT` 409（`conflicts[]`，整批不改）、`ALBUM_PUBLISHED` 409、`VALIDATION_FAILED` 422（请求内同一格两次或同一件放两格，指针 `/changes/<i>`） | 修订号不加（0009 §2）；册行 `FOR UPDATE`，锁序件 → 册行 → 格（ADR-0026 §2）；唯一性按写入后的整册状态判，同请求换位合法，件在请求之外的格 → `ITEM_ALREADY_IN_ALBUM`；冻结产品的格放件 → `PRODUCT_FROZEN`（M10）；不满足册位条件 → `CELL_SPEC_MISMATCH`（M12，条件由 items 的条件编译器判） | C-albums-02 | JUDGE | M3 |
| A14 | POST | `/albums/{album_id}:allocate` | 自动分配（对象动作 Job）；`validate_only=true` 为分配前检查 | 头 `Idempotency-Key`、`If-Match`（`validate_only` 时均可省）；查询 `validate_only?`；`{ allocator?, mode: AllocationMode, fill_unmatched?: boolean }`（`fill_unmatched` M12） | `202` + `Job`（`target = { ALBUM, id, allocate }`）；`validate_only` 时 `200 { ok: true }`，不产生 Job | `ALBUM_PUBLISHED` 409、`ALBUM_HAS_NO_CELLS` 409、`ALLOCATOR_NOT_FOUND` 422、`PRECONDITION_*`、`IDEMPOTENCY_KEY_CONFLICT` 409 | 队列按册分区（0015 §3）；`result` 即方案（ADR-0026 §3）；一个 Job 一个算子，未传时目标产品默认算子一致则用它、否则 `recommended_first`；先回放后 `If-Match`（0009）；Job 参数 = `{ album_id }` + 请求体原样，算子（按册位结构解析）与冻结的修订号进 `basis`、不进 `params`，分区键 `album_id`；执行时修订号、格、候选同一 `REPEATABLE READ READ ONLY` 事务读；候选先匹配后限量（每选择器前 T 件，T = 该产品目标格数）；输出对每个目标格恰好一条，平台规范化后写结果（ADR-0026 §3）；M12：请求体加 `fill_unmatched?: boolean`（按条件补齐的第二轮，声明了 `slot_attribute` 的产品缺省关闭）；候选按「产品 + 册位条件」分组读，每组上限 = 该产品的目标格总数；`recommended_first` 先挑 `slot_attribute` 与册位名（去掉轮换后缀 `.<n>`）相同的件，没开补齐时其余格留空并写明原因；游戏算子收到 `slots[].name` 与算出的 `conditions`，输出的件不满足格的条件即 `ALLOCATION_RESULT_INVALID`（ADR-0042 §9）；Job 失败码 `ALLOCATION_TOO_LARGE`（选择器数 × T > 5000）、`ALLOCATION_RESULT_INVALID`、`ALBUM_PUBLISHED`、`ALBUM_DELETED`（agent 裁决，M3 审查） | C-albums-04、C-production-14 | JUDGE、SAME | M3 |
| A16 | POST | `/albums/{album_id}:apply-plan` | 应用方案（原子）；`validate_only=true` 判方案是否仍可应用 | `If-Match`（`validate_only` 时可选）；查询 `validate_only?`；`{ job_id }` | `200` + `Album`（修订号 +1）；`validate_only` 时 `200 { ok: true }`，不写库 | `PRECONDITION_*`、`ALLOCATION_PLAN_STALE` 409（`conflicts[]`）、`ALLOCATION_PLAN_NOT_READY` 409（本册的分配 Job 尚未成功）、`ALBUM_PUBLISHED` 409、`ALLOCATION_PLAN_INVALID` 422（`job_id` 格式不对或不是本册的分配 Job） | 放弃方案只在前端；册行 `FOR UPDATE` 并在锁内复核状态与修订号；唯一性按应用后的整册状态判，件在本册方案未涉及的格 → `ITEM_ALREADY_IN_ALBUM`（agent 裁决，M3 审查）；件不满足格的条件 → 冲突 `CELL_SPEC_MISMATCH`（M12） | C-albums-04 | JUDGE、SAME | M3 |
| A17 | POST | `/albums/{album_id}:export` | 导出（Job） | 头 `Idempotency-Key`；`{ format? }`（不填用册上的交付导出器，正式册只允许归档格式，通用册可选非正式投影；`asset-pack` 为平台导出器，所有游戏可用，M13） A17 的 `asset-pack` 导出可选 `image_export`（`slot_id`、`format` 为 `JPEG` 或 `WEBP`、`quality: 1–100`）。本次任务只处理指定册位内的单帧 PNG，保留像素尺寸与锚点。透明图指定 JPEG 时报告对应格。派生包保留册修订与源件 ID，以成品更新文件名、媒体类型、字节数和摘要。未传该字段沿用原格式。 | `202` + `Job`（`target = { ALBUM, id, export }`） | `ALBUM_NOT_PUBLISHED` 409、`EXPORTER_NOT_FOUND` 422 | 受理时冻结册修订号；成功 `result.files[]`；拒绝 = FAILED `ALBUM_EXPORT_REJECTED` + `failure.problems[]`；执行开始的快照事务里修订号不符或已撤回 = FAILED `ALBUM_CHANGED`；超过 512 MB = FAILED `ALBUM_EXPORT_TOO_LARGE`（M12 起同一上限分别管载入的件字节与导出器输出的文件；导出器声明 `needs_source_bytes: false` 时不载入来源件字节）；导出不核对册位条件（M12，只在放件与发布时核对）；原件缺失 = FAILED `ITEM_CONTENT_MISSING`；文件名或 ZIP 条目路径不合格 = FAILED `EXPORT_OUTPUT_INVALID`；Job 参数 `{ album_id, format? }`；交付导出器写 `pack.json`（含清单摘要与各文件的 `attributes`，M12，格式见 ADR-0042 §10）；字节相同的范围是同一修订号且件数据未变（以上 agent 裁决，M3 审查）；防重回放先于对象状态检查（0014 §3） | C-exports-01、C-exports-02、C-exports-03、C-exports-05 | BYTES | M3 |
| A18 | GET | `/album-placements` | 件详情「所在册位」 | `item_id`（必填） | `Page<Placement>` | — | 固定按册 id；排除已删除的册（agent 裁决，M3）；归 albums（items 不能依赖 albums，0012）；册状态前端本地筛 | C-items-03 | AGG | M3 |
| A19 | POST | `/albums/{album_id}/candidates:search` | 册格候选 | `ItemQuery`（`product_id` 必填；`sort` 缺省 `["-recommended", "-created_at"]`，业务挑选序）；可选 `slot_id`：叠加该册位的条件，产品声明了 `slot_attribute` 时同名件排前（M12） | `Page<ItemRow>` | 同 I2 | 只读 POST；albums 调 items 服务（带排除集的候选查询与计数）并排除本册已放的件，分页与 `total` 必须服务端算；冻结产品不出候选，返回空页（ADR-0043 §4） | C-albums-02 | AGG | M3 |
| A20 | POST | `/albums:apply-manifest` | 按槽位清单建册或更新册位（CLI 上传游戏仓库导出的清单） | 查询 `validate_only?`；`{ exporter, base_digest?, manifest: { format: "erp4.slot-manifest/1", game_id, pack, contract_digest?, slots: [{ name, renamed_from?, target?, part?, variant?, product_id, title?, brief?, spec }] (≤1000) } }`；与 A2 同样要求 G7 中可新建的格式，ASSETS 须提供登记合同的摘要。预检和写入同样校验。不用 `If-Match`，前置条件只有 `base_digest`（已存在的册必带，`validate_only` 时可省）；`game_id` 必须等于路径上的游戏，`spec` 按产品的 `slot_spec.schema` 校验；摘要由服务端算（ADR-0042 §10） | `200 { album: Album, digest, diff: { added[], updated[], renamed[], stale[], revived[], product_changed[], conflicts[] } }` + `ETag`；新建 `201`；`validate_only` 时 `200` 同一份 `diff` 与 `digest`，不写库 | `PRECONDITION_REQUIRED` 428（已存在的册缺 `base_digest`）、`ALBUM_EXPORTER_MISMATCH` 409、`ALBUM_DELETED` 409（绑定的册在回收站）、`ALBUM_PUBLISHED` 409、`ALBUM_MANIFEST_DIGEST_MISMATCH` 409（`base_digest` 不符）、`EXPORTER_NOT_FOUND` 422、`PRODUCT_NOT_FOUND` 422、`PRODUCT_FROZEN` 422、`ALBUM_LIMIT_EXCEEDED` 422、`VALIDATION_FAILED` 422（槽名重复或不合规、产品没有 `slot_spec`、`spec` 不合 schema，指针到 `/manifest/slots/<i>`） | `(game_id, pack)` 全表唯一（含已删除的册），没有就建草稿册（名称 = 包键）；差异是同一个纯函数，`validate_only` 与正式结果相同；`renamed_from` 幂等，组合变化记为改名加其余各类；换产品的槽移出旧格、建新空格；冲突只列出、不移出；合同必需位置缺席直接拒绝，其他缺席的槽不删、标 `STALE`（格里的件保留到册位被移除），重新出现即恢复；差异为空不写库，否则修订号 +1；审计 `ALBUM_APPLY_MANIFEST` 写差异（ADR-0042 §10） | C-albums-10 | JUDGE、SAME | M12 |

#### 2.6 schedules

`Schedule`：`id`、`name`、`origin`、`rule`（`{ kind: ONCE, at }` \| `{ kind: RECURRING, cron, timezone }`）、`job: { type, params }`、`condition: { kind: ITEMS_STOCK_BELOW, product_id, grade?, threshold: int32 } \| null`、`state`、`pause_reason: { reason: SchedulePauseReason, detail? } \| null`、`next_run_at \| null`、`consecutive_failures: int32`、`last_run: { outcome, at, job: JobSummary \| null } \| null`（列表行摘要字段）、`health: { last_round_at, last_success_at, overdue: boolean } \| null`（仅 `SYSTEM`）、`created_at`、`updated_at`、`actions: { edit, pause, resume, trigger, delete }`。

`ScheduleRun`：`id`、`due_at`、`outcome`、`manual: boolean`、`job: JobSummary \| null`、`detail \| null`。

`actions` 判定：系统定时 `edit` / `delete` reason = `SCHEDULE_SYSTEM_READONLY`；`DONE` / `EXPIRED` 只允许 `delete`（其余 reason = `SCHEDULE_FINISHED`）；`pause` = `SCHEDULE_ALREADY_PAUSED`；`resume` = `SCHEDULE_NOT_PAUSED`；`trigger` = `SCHEDULE_DEFINITION_INVALID`。

未来几次触发时间不设接口：前端用与服务端同一精确版本的 croner 计算，契约测试比对（ADR-0017 §4）。

| # | 方法 | 路径 | 用途 | 主要请求（类型） | 主要响应（类型） | 错误码 | 备注 | 能力 | 准入 | 里程碑 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| S1 | GET | `/schedules` | 定时生产页、首页暂停数、系统定时健康 | `scope: Scope`（默认 `GAME`）、`origin[]`、`state[]`（缺省不含 `DONE`）、`job_type[]`、`q`；sort ∈ `next_run_at`、`created_at`、`name` | `Page<Schedule>` | — | `last_run.job` 内嵌，免逐行读 | C-schedules-01、C-schedules-04 | STATE | M5 |
| S2 | GET | `/schedules/{schedule_id}` | 详情抽屉 | — | `Schedule` | — | | C-schedules-01 | STATE | M5 |
| S3 | POST | `/schedules` | 新建生产「执行方式」；`validate_only=true` 为建定时前检查 | 查询 `validate_only?`；`{ name, rule, job: { type, params }, condition? }` | `201` + `Schedule`；`validate_only` 时 `200 { ok: true }` | `SCHEDULE_JOB_TYPE_NOT_SCHEDULABLE` 422、`SCHEDULE_RULE_INVALID` 422、`SCHEDULE_CONDITION_INVALID` 422、`VALIDATION_FAILED` 422（`/job/params/...`） | 无幂等键 | C-schedules-01 | STATE、SAME | M5 |
| S6 | PUT | `/schedules/{schedule_id}` | 修改（整体替换）；`validate_only=true` 为修改前检查 | 查询 `validate_only?`；同 S3 体 | `200` + `Schedule`；`validate_only` 时 `200 { ok: true }` | 同 S3；`SCHEDULE_SYSTEM_READONLY` 409、`SCHEDULE_FINISHED` 409 | 两种 `200` 用 `oneOf` + `ok` 区分（0008 §4） | C-schedules-01 | STATE、SAME | M5 |
| S7 | DELETE | `/schedules/{schedule_id}` | 删除 | — | `204` | `SCHEDULE_SYSTEM_READONLY` 409 | 响铃记录随之删除；Job 仍可按 `source_ref_id` 查 | C-schedules-01 | STATE | M5 |
| S8 | POST | `/schedules/{schedule_id}:pause` | 暂停 | — | `200` + `Schedule`（`MANUAL`） | `SCHEDULE_ALREADY_PAUSED` 409、`SCHEDULE_FINISHED` 409 | | C-schedules-02 | JUDGE | M5 |
| S9 | POST | `/schedules/{schedule_id}:resume` | 恢复（清零失败计数） | — | `200` + `Schedule` | `SCHEDULE_NOT_PAUSED` 409、`SCHEDULE_DEFINITION_INVALID` 422 | | C-schedules-02 | JUDGE | M5 |
| S10 | POST | `/schedules/{schedule_id}:trigger` | 立即执行一次 | 头 `Idempotency-Key`（可选） | `202` + `Job` | `SCHEDULE_DEFINITION_INVALID` 422、`SCHEDULE_FINISHED` 409、`IDEMPOTENCY_KEY_CONFLICT` 409 | 不检查条件、不查不叠加、不计连续失败；暂停中也允许；以 `source = SCHEDULE` 受理；记一条 `manual = true` 的响铃（ADR-0017 §4） | C-schedules-01 | JUDGE | M5 |
| S11 | GET | `/schedules/{schedule_id}/runs` | 响铃记录 | `outcome[]`、`due_at_from/to`；sort ∈ `due_at` | `Page<ScheduleRun>` | — | | C-schedules-02 | STATE | M5 |

#### 2.7 play（工作台 + 局域网网关）

`PlayShare`：`id`、`item: ItemSummary`、`player_id`、`purpose: PlayerUse`、`state: PlayShareState`、`created_at`、`expires_at`、`revoked_at \| null`、`actions: { revoke }`；创建响应另含 `token`（只此一次）、`play_url`（本机绝对地址 `${ERP4_API_URL}/players/<game_id>/<entry>#token=<令牌>`，后端拼好；ADR-0029 §3，agent 裁决，M4）与 `lan_url \| null`（局域网地址，未开启局域网监听时为空，二维码用它）。`play_url` / `lan_url` 含只有服务端知道的公开地址，按 ADR-0041 §4 第 3 条例外保留（审计曾建议删 `play_url`，主 agent 仲裁保留）。

`actions.revoke` reason ∈ `PLAY_SHARE_ALREADY_REVOKED` / `PLAY_SHARE_EXPIRED`。

| # | 方法 | 路径 | 用途 | 主要请求（类型） | 主要响应（类型） | 错误码 | 备注 | 能力 | 准入 | 里程碑 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| P1 | POST | `/play-shares` | 试玩分享 / 预览会话 | `{ item_id, player_id, purpose: PlayerUse, ttl_hours?: int32(1–720，默认 168) }`；`PREVIEW` 固定 10 分钟、不接受 `ttl_hours` | `201` + `PlayShare`（含 `token`、`play_url`、`lan_url`）；不带 `Location`（agent 裁决，M5） | `PLAYER_NOT_FOUND` 422、`PLAYER_PRODUCT_MISMATCH` 422、`PLAYER_USE_MISMATCH` 422、`ITEM_DELETED` 409 | 工作台试玩 `ttl_hours = 2`；令牌只存哈希 | C-play-01、C-play-02 | SERVER | M4 |
| P2 | GET | `/play-shares` | 试玩分享页 | `state[]`、`purpose[]`（缺省只 `PLAY`）、`item_id`、`player_id`、`created_at_from/to`；sort ∈ `created_at`、`expires_at` | `Page<PlayShare>`（无 `token`） | — | `state` 读时算且可筛 | C-play-03 | STATE | M4 |
| P3 | POST | `/play-shares/{share_id}:revoke` | 撤销 | — | `200` + `PlayShare` | `PLAY_SHARE_ALREADY_REVOKED` 409、`PLAY_SHARE_EXPIRED` 409 | | C-play-03 | JUDGE | M4 |
| W1 | GET | `/api/play/share` | 试玩器启动取数 | 头 `Authorization: Bearer <令牌>` | `{ share: { id, player_id, purpose, expires_at }, game: { id, title }, product: Product, item: { id, title, attributes, content: { media_type, size_bytes } }, sources: [{ role, position: int32 \| null, item_id, media_type }] }` | `PLAY_SHARE_NOT_FOUND` 404（含过期 / 撤销）、`PLAY_ITEM_DELETED` 410 | tag `play-gateway`；本机监听始终可用；局域网监听校验 `Host` = `ERP4_PLAY_PUBLIC_HOST`；CORS 只放行 `Origin: null`；不许加展示字段 | C-play-01 | SERVER | M4 |
| W2 | GET | `/api/play/content` | 件原件 | 同上 | 字节流 + `ETag` | 同 W1 | `Cache-Control: private, no-store`、`Vary: Authorization`；读 `ETag` 需 `Access-Control-Expose-Headers`（ADR-0029 §3，agent 裁决，M4 审查） | C-play-01 | BYTES | M4 |
| W3 | GET | `/api/play/sources/{role}` | 来源件原件 | 同上；`position: int32`（默认 0） | 字节流 | 同 W1；`PLAY_SOURCE_NOT_FOUND` 404 | 同 W2 的缓存头（agent 裁决，M4 审查） | C-play-01 | BYTES | M4 |

试玩器静态资源 `GET /players/{game_id}/**` 由本机监听与局域网监听托管，不进 OpenAPI。

#### 2.8 trash

`TrashEntry`：`kind: TrashKind`、`id`、`title`、`thumbnail: { item_id, render_id? } \| null`、`deleted_at`、`deletion_generation: int32`、`actions: { restore, purge }`（reason ∈ `TRASH_SOURCE_MISSING` / `TRASH_SOURCE_PURGED`（M11） / `ITEM_HAS_HOLDERS`）。抽屉直接读 `GET /items/{id}` 或 `GET /albums/{id}`；删除代次只在本表示上出现。

| # | 方法 | 路径 | 用途 | 主要请求（类型） | 主要响应（类型） | 错误码 | 备注 | 能力 | 准入 | 里程碑 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T1 | GET | `/trash-entries` | 回收站列表 | `kind[]`、`q`、`deleted_at_from/to`；sort ∈ `deleted_at` | `Page<TrashEntry>` | — | 按删除时间归并各种类 | C-trash-01 | AGG | M5 |
| T2 | POST | `/trash-entries:batch-restore` | 批量恢复 | `{ entries: [{ kind, id, deletion_generation: int32 }] (1–100) }` | `207 BatchResult<RestoreOutput>` | 每项：`TRASH_GENERATION_MISMATCH` 409、`TRASH_SOURCE_MISSING` 409、`TRASH_SOURCE_PURGED` 409（恢复必需的来源已清除，M11）、`TRASH_NOT_DELETED` 409 | 先来源后产物、先件后册；已发布册恢复为草稿 | C-trash-01 | JUDGE | M5 |
| T3 | POST | `/trash-entries:batch-purge` | 批量永久清除 | 同 T2 体 | `207 BatchResult` | 每项：`TRASH_GENERATION_MISMATCH` 409、`TRASH_NOT_DELETED` 409、`ITEM_HAS_HOLDERS` 409 | 顺序相反；确认文字只在前端 | C-trash-01 | JUDGE | M5 |

#### 2.9 audit

`AuditRecord`：`id`、`occurred_at`、`action: AuditAction`、`object: ObjectRef`、`source: RequestSource`、`request_id`、`job_id \| null`、`changes: [{ path（JSON Pointer）, before, after }]`（读时由快照算出）。`AuditSettings`：`retention_days: int32 \| null`（`null` = 永久；7–3650）。

| # | 方法 | 路径 | 用途 | 主要请求（类型） | 主要响应（类型） | 错误码 | 备注 | 能力 | 准入 | 里程碑 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| U1 | GET | `/audit-records` | 操作记录页、对象详情「操作记录」节 | `scope: Scope`（默认 `GAME`）、`occurred_at_from/to`、`object_kind[]`、`object_id`、`action[]`、`source[]`、`request_id`、`job_id`；sort ∈ `occurred_at` | `Page<AuditRecord>` | — | M2 起每个写操作即写审计，M5 开放查询 | C-audit-01 | STATE | M5 |
| U2 | GET | `/audit-records/export` | 导出 | 同 U1 筛选（无分页）+ `format: AuditExportFormat` | 字节流 + `Content-Disposition` | `AUDIT_EXPORT_TOO_LARGE` 422 | 下载 GET（§5.4）：数据库流式生成、有上限、无 CPU 重活，按 ADR-0010 导出判据不走 Job；CSV 防注入 | C-audit-01 | BYTES | M5 |
| U3 | GET | `/audit-settings` | 保留期 | — | `AuditSettings` | — | 每游戏一份 | C-audit-01 | STATE | M5 |
| U4 | PUT | `/audit-settings` | 修改保留期 | `AuditSettings` | `200` + `AuditSettings` | `INVALID_REQUEST` 400（`retention_days` 不在 7–3650，由平台统一的 schema 校验报出，带 `errors[]`；M5 实施对齐） | 末写覆盖，无 ETag | C-audit-01 | STATE | M5 |

#### 2.10 system

| # | 方法 | 路径 | 用途 | 主要请求（类型） | 主要响应（类型） | 错误码 | 备注 | 能力 | 准入 | 里程碑 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Y1 | GET | `/api/system-status` | 系统状态、`./run.sh status` 就绪 | — | `{ database: { status: ComponentStatus, migration_version }, object_storage: { status }, worker: { status, last_heartbeat_at }（心跳由 `jobs` 每分钟定时写入）, play_gateway: { status, address \| null }（局域网监听；`DISABLED` = 未开启） }`；不含配置问题（原 `config_issues` 无来源，删除，agent 裁决，M5） | — | 下游故障仍 200；前端 10 秒轮询 | C-system-01 | SERVER | M1 |
| Y2 | GET | `/config-issues` | 游戏级配置问题（首页、游戏接入、系统状态） | — | `Page<{ code, title, detail \| null, object: ObjectRef \| null }>` | — | 读时由登记的 `configCheckers` 算出（0013），固定按 `code`；按对象种类筛前端做；配置问题只有这一个出口，游戏级问题全部归这里（agent 裁决，M5） | C-games-04、C-system-01 | SERVER | M5 |
| Y3 | GET | `/api/openapi.json` | 合同本身（CLI `erp4 openapi`、AI 助手） | — | OpenAPI 3.1 | — | 非业务资源，规则测试豁免 | C-cli-01 | SERVER | M1 |

系统定时健康读 `GET /schedules?origin=SYSTEM` 的 `health`，不进 Y1。

#### 2.11 dev（tag `dev`）

| # | 方法 | 路径 | 用途 | 主要请求（类型） | 主要响应（类型） | 错误码 | 备注 | 能力 | 准入 | 里程碑 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| D1 | POST | `/items:clear` | CLI `erp4 dev clear-items`：物理清空某产品全部件 | 头 `X-Client: CLI`；`{ product_id, confirm: "<产品 id>" }` | `200 { deleted: int64 }` | `DEV_CONFIRMATION_MISMATCH` 422、`ITEM_HAS_HOLDERS` 409（`holders[]`） | 有任何持有者整体拒绝，不部分清空（agent 裁决，M5）；离线导出的 OpenAPI 一律包含，运行时仅 `ERP4_DEV_ENDPOINTS=true` 时注册（否则 404）；审计 `source = DEV` | C-items-09 | STATE | M5 |

种子（`erp4 dev seed`）经普通接口（`items:import`、`POST /jobs`、`POST /albums`）完成，不另设端点。

#### 2.12 端点数与里程碑分组

不另列：每个端点的模块与里程碑就是上面各表的行，数量与分组从表里数（能推出的不存）。端点按里程碑累计进入 OpenAPI，由 `tooling/test/contract/openapi-rules.test.ts` 与 `openapi.json` 双向比对（ADR-0041 §5）。G6、G7 计在 games tag，路由由 `albums` 模块提供（§2.1）。M6–M8 未新增接口，M9 的 G10、G11 编号接续；M11 新增 V1–V4，并改 I11 与音频相关字段；M12 新增 A20，并改 A2、A3（`Album`）、A6、A8、A12、A14（`fill_unmatched`）、A16、A17、A19 与 `Product`（`slot_attribute`、`slot_spec`、`media.nine_slice`）的字段；M10 新增 G12–G15，`Product` 去掉 `deactivated_at`、加 `pending`，`PRODUCT_DEACTIVATED` 改为 `PRODUCT_FROZEN`（ADR-0043）（ADR-0042 §14、§19：音频 3a 先于册 2b，用户 2026-12-13）。

### 3. 页面 → 接口

注册数据（`products`、`job-types`、`presets`、`players`、`allocators`、`exporters`、`error-codes`）前端按游戏一页取全并缓存、本地筛选，下表只在首次用到处列出。件的一切列表读取用 `POST /items:search`（下表简写为 `items:search {…}`）。

| 页 / 抽屉 | 读 | 写 / 动作 | 轮询 |
| --- | --- | --- | --- |
| 首页 | `GET /jobs?state=FAILED&handled=false&root_only=true&page_size=1`（`total`）、`GET /albums?state=DRAFT&filled=false&page_size=1`、`GET /config-issues?page_size=1`、`GET /schedules?state=PAUSED&page_size=1`、`GET /jobs?state=QUEUED&state=RUNNING&root_only=true&page_size=5&sort=-created_at`、`items:search { sort: ["-created_at"], page_size: 12 }`、`GET /presets`、`GET /albums/{album_id}`（继续上次的册，id 存前端） | — | 进行中块 2 秒 |
| 新建生产 | `GET /products`、`GET /job-types`、`GET /presets`、`items:search`（选件器）、`GET /grade-ladders/{product_id}`（档位引用）、`GET /image-evidence`（证据引用）、`GET /jobs/{id}` / `GET /items/{id}`（预填） | `POST /jobs?validate_only=true`（防抖检查）、`POST /jobs`、`POST /schedules?validate_only=true`、`POST /schedules`；未来几次时间前端用 croner 算 | — |
| 生产记录 | `GET /jobs`（`root_only`；展开用 `parent_job_id`） | `:retry`、`:cancel`、`PATCH /jobs/{id}`、`jobs:batch-retry`、`jobs:batch-cancel`；批量标记已处理 = 前端受限并发（≤5）逐个 `PATCH /jobs/{id}` | 有未结束行时 2 秒 |
| Job 详情（抽屉） | `GET /jobs/{id}`、`GET /jobs/{id}/attempts`、`GET /jobs?root_job_id=&page_size=200`（子树）、`items:search { id[] }`（输入件与产出对比）、`items:search { producer_job_id }`、`GET /image-evidence?root_job_id=`、`GET /jobs?type=&created_at_to=&sort=-created_at&page_size=1`（上次对比）、`GET /audit-records?object_kind=JOB&object_id=`；失败建议用 `failure.hint` | `:retry`、`:cancel`、`PATCH`；「以此参数再生产」读 `actions.rerun` 后跳新建生产；导出结果 `GET /jobs/{id}/files/{name}` | 未终态 2 秒 |
| 定时生产 | `GET /schedules`（系统定时 `origin=SYSTEM` 折叠在页末） | `:pause`、`:resume`、`:trigger`、`DELETE` | `next_run_at` 在 1 分钟内或最近 Job 未结束时 2 秒 |
| 定时详情（抽屉） | `GET /schedules/{id}`、`GET /schedules/{id}/runs`、`GET /audit-records?object_kind=SCHEDULE&object_id=` | `PUT /schedules/{id}`（与新建同一表单，配 `PUT …?validate_only=true`；预览前端算）、`:pause`、`:resume`、`:trigger`、`DELETE` | 同上 |
| 素材库 | `items:search`、`POST /items:count`（`PRODUCT` 页签、`GRADE` 档位）、`items:search { id[] }`（并排对比 2–4 件）、`GET /items/{id}/content`（缩略图） | `items:batch-delete`、`items:export`（原件 ZIP，Job 完成后 `GET /jobs/{id}/files/{name}`）、`items:import`（只对 `importable` 产品，M11）；属性表 CSV 前端用 `items:search { id[] }` + `GET /products` 生成 | 导出 Job 未结束时 2 秒 |
| 件详情（抽屉） | `GET /items/{id}`、`/content`、`/report`、`/lineage`、`items:search { source_item_id }`（派生件）、`GET /album-placements?item_id=`、`GET /jobs/{producer_job_id}`（候选排名）、`GET /jobs?input_ref_kind=ITEM&input_ref_id=`、`GET /audit-records?object_kind=ITEM&object_id=` | `DELETE /items/{id}`、`POST /play-shares`（试玩 / 预览）；下载 = `<a href=content>`；「用它生产」按注册数据判定后跳转 | — |
| 册 | `GET /albums` | `POST /albums`、`:copy`、`DELETE /albums/{id}`（需 `If-Match`：先读册头） | — |
| 册编辑 | `GET /albums/{id}`、`GET /albums/{id}/cells`（册位地图、红黄绿、进度前端算）、`POST /albums/{id}/candidates:search`（候选）、`GET /allocators`、`GET /exporters`、`GET /jobs?target_kind=ALBUM&target_id=&target_action=allocate&state=SUCCEEDED&sort=-created_at&page_size=1`（找回方案）、方案预览 = `GET /jobs/{job_id}`（`result.assignments`）+ `/cells` + `items:search { id[] }`（分批） | `PATCH`（改名）、`:set-slots?validate_only=true`（预检，`removed[]`）、`:set-slots`、`:set-cells`、`:publish`、`:withdraw`、`:allocate?validate_only=true`、`:allocate`、`:apply-plan?validate_only=true`（方案是否仍可应用）、`:apply-plan`、`:export` + `GET /jobs/{id}`（拒绝时 `failure.problems[]` 定位格）+ `GET /jobs/{id}/files/{name}`、`POST /play-shares` | 分配 / 导出 Job 未结束时 2 秒 |
| 产品与档位 | `GET /products`、`GET /grade-ladders` | — | — |
| 产品详情（抽屉） | `GET /grade-ladders/{product_id}`、`POST /items:count { product_id, group_by: GRADE }`、`GET /job-types`（上下游）、`GET /players`、`GET /audit-records?object_kind=GRADE_LADDER&object_id=` | `PUT /grade-ladders/{product_id}`、`DELETE`（回到默认）、`:preview` | — |
| 算子 | `GET /job-types`（内嵌偏好；「用于哪里」前端按 Job 类型反推）、`GET /allocators`、`GET /image-settings`、`GET /text-settings`、`GET /audio-settings`（M11） | `PUT /image-settings`、`PUT /text-settings`、`PUT /audio-settings`（M11） | — |
| 游戏接入 | `GET /api/games`、`GET /products`、`/job-types`、`/presets`、`/players`、`/exporters`、`/error-codes`（各类数量取 `total`）、`GET /config-issues`、`GET /schedules?origin=SYSTEM` | — | — |
| Job 类型说明书（抽屉） | `GET /job-types`（缓存）、`GET /error-codes`、`GET /presets`、`GET /jobs?type=&page_size=5` | 跳转「用它生产」「看它的 Job」 | — |
| 试玩分享 | `GET /play-shares` | `:revoke` | — |
| 回收站 | `GET /trash-entries`；抽屉 `GET /items/{id}` / `GET /albums/{id}` | `trash-entries:batch-restore`、`:batch-purge`（单行 = 1 项批量） | — |
| 操作记录 | `GET /audit-records`、`GET /audit-settings`（动作中文来自前端字典） | `GET /audit-records/export`（下载）、`PUT /audit-settings` | — |
| 系统状态 | `GET /api/system-status`、`GET /schedules?origin=SYSTEM`、`GET /config-issues` | — | 10 秒 |
| 试玩宿主（件、卡片、Job 产出、册格） | 件 `actions.play`、`GET /players` | `POST /play-shares`（`PLAY` 2 小时 / `PREVIEW` 10 分钟）；iframe `src = play_url`，二维码用 `lan_url`（为空时提示开启局域网监听） | — |

### 4. 刻意不设的接口

| 不设 | 用什么代替 |
| --- | --- |
| 注册数据单对象 GET（含 `/products/{id}`、`/job-types/{type}`、`/api/games/{id}`）与注册数据列表的筛选、搜索、排序参数 | 列表即全量（≤200），前端缓存并本地筛选、按 id 查找 |
| 每个工具一个端点、工具单对象 GET（`/tools/{name}`）、`erp4 tool …` 命令 | G10 列表即全量；G11 一个调用端点；CLI 用 `erp4 api` 与 `erp4 mcp`（增删工具不改合同，ADR-0027 §8） |
| `GET /preferences` | 内嵌在 `JobType.preferences.allowed`（`Preference[]`）；算子页「用于哪里」前端按 Job 类型反推 |
| 游戏信息聚合（注册数量） | 各注册列表 `total` |
| `/curves` | 曲线只服务自动分配，经分配结果体现（需求 §9） |
| 首页概览聚合接口 | 各块独立请求列表 `page_size=1` 的 `total` |
| `GET /play-shares/{id}` | 列表；创建响应已含全部字段 |
| `:preview-session` | `POST /play-shares { purpose: PREVIEW }` |
| 证据的供应商原始响应下载 | 无页面需求 |
| `/jobs/{id}/children`、子树接口、「上次运行」接口 | `GET /jobs?parent_job_id=` / `root_job_id=` / `type=&created_at_to=` |
| `GET /items`（普通筛选列表）、`/items/{id}/derived`、`/items/{id}/jobs`、`/items/{id}/albums`、件详情内联产出 Job 与排名 | `items:search { id[] / source_item_id / producer_job_id }`、`GET /jobs?input_ref_*`、`GET /album-placements`、`GET /jobs/{producer_job_id}` |
| 并排对比接口、缩略图接口；`items:search` 的册排除参数 | `items:search { id[] }`、`GET /items/{id}/content`；册格候选归 albums（A19） |
| 独立检查端点 `jobs:validate`、`schedules:validate`、`:validate-structure`、`:validate-allocate` | 正式端点加 `validate_only=true`（ADR-0008 §4） |
| `schedules:preview`（未来几次时间） | 前端 croner，与服务端同一精确版本，契约测试比对（ADR-0017 §4）；规则合法性由 `validate_only` 判 |
| `jobs:batch-set-handled` | 前端对选中行受限并发（≤5）逐个 `PATCH /jobs/{id}`（需求只明列批量重试、取消；若用户要求「一键清零」须原子完成，再按门槛加回） |
| `GET /albums/{id}/allocation-plans/{job_id}`（读方案）与 `actions.apply` | 方案 = 分配 Job `result`（ADR-0026 §3）；预览前端组合 `GET /jobs/{id}` + `/cells` + `items:search { id[] }`；能否应用用 `:apply-plan?validate_only=true` 或直接应用得 409 |
| `GET /audit-actions` 动作目录 | `AuditAction` 枚举 + 前端字典 |
| `/albums/{id}/progress`、`/cells` 里的册位状态与填充计数 | 前端按 `/cells` 的全部格分组计算 |
| `POST /items:download`、`:export-attributes`、`items:export` 的 CSV 格式 | 原件 ZIP 走 `items:export`（Job）；属性表 CSV 前端生成（ADR-0010 导出判据） |
| `GET /albums/{id}/export?format=` 同步导出 | `:export` Job + `GET /jobs/{id}/files/{name}`（需读原件打包或调游戏导出器，ADR-0010） |
| `ui_schema`、属性的 render / format / width、报告布局 DSL、调用关系图接口、通用 `/registry?kind=` | 前端显式代码（ADR-0011、0033） |
| Job `ETag` / 304 | 2 秒轮询当前页，单用户可忽略 |
| 费用合计、按类型统计（`jobs:count`） | P2 搁置，做时先改 ADR-0007 |
| 外部回调、调用链 | 需求 §9 不做 / 降为 P2 |

### 5. 偏差与白名单（规则测试据此放行）

#### 5.1 自定义方法与 `validate_only`

| 模块 | 方法 |
| --- | --- |
| games | `tools/{tool_name}:call`、`products/{product_id}:apply`、`products/{product_id}:recheck`（M10）、`game-retirements/{game_id}:apply`（M16） |
| jobs | `jobs/{id}:retry`、`jobs/{id}:cancel`、`jobs:batch-retry`、`jobs:batch-cancel` |
| items | `items:search`、`items:count`、`items:batch-delete`、`items:export`、`items:import`、`items:clear`（dev）、`grade-ladders/{product_id}:preview` |
| albums | `albums:apply-manifest`（M12）、`candidates:search`、`:set-slots`、`:publish`、`:withdraw`、`:copy`、`:set-cells`、`:allocate`、`:apply-plan`、`:export` |
| schedules | `:pause`、`:resume`、`:trigger` |
| play | `play-shares/{id}:revoke` |
| trash | `trash-entries:batch-restore`、`trash-entries:batch-purge` |

只读 POST：`items:search`、`items:count`、`candidates:search`、`grade-ladders/{product_id}:preview`、`tools/{tool_name}:call`。

接受 `validate_only` 查询参数的端点（穷举）：`POST /jobs`、`POST /schedules`、`PUT /schedules/{schedule_id}`、`POST /albums/{album_id}:set-slots`、`POST /albums/{album_id}:set-cells`、`POST /albums/{album_id}:allocate`、`POST /albums/{album_id}:apply-plan`、`POST /albums:apply-manifest`（M12）。

#### 5.2 tag 级放行

| tag | 放行 |
| --- | --- |
| `play-gateway` | 不要求 `/api/games/{game_id}/` 前缀，路径为 `/api/play/...`；不要求 `X-Client`；认证用 Bearer 令牌；始终挂在本机监听，局域网监听可选；CORS 只在 W 组的封装作用域生效，只放行 `Origin: null`、`GET`、`Authorization` 头（ADR-0029 §3，agent 裁决，M4） |
| `dev` | 仅 `ERP4_DEV_ENDPOINTS=true` 时注册；必须要求 `X-Client: CLI` 与请求体确认字段；单独计数 |

#### 5.3 分页豁免

`GET /albums/{album_id}/cells`：一次返回全部格（≤5000，由每册上限保证），响应顶层为 `cells` 而非 `items`；唯一豁免。

#### 5.4 下载 GET

返回字节流、不分页、不套 JSON、不要求 `X-Client`：`/items/{id}/content`、`/items/{id}/report`、`/image-evidence/{id}/content`、`/audio-evidence/{id}/content`（M11）、`/jobs/{id}/files/{name}`、`/audit-records/export`、网关 `/api/play/content`、`/api/play/sources/{role}`。`/audit-records/export` 与 `/audit-records/{id}` 不冲突（不设单条 GET）。同步下载还是 Job 按 ADR-0010 导出判据。

#### 5.5 无游戏前缀与单例路径（穷举）

- 无游戏前缀：`/api/games`、`/api/game-retirements`、`/api/game-retirements/*`（G16–G17，下线的游戏不在代码里，没有游戏前缀可用）、`/api/system-status`、`/api/openapi.json`、`/api/play/*`（W1–W3）。
- 单例路径（不是集合，豁免「集合复数」与分页）：`/items/{id}/renders/{id}/content`、`/items/{id}/render-cover`、`/items/{id}/review`（M17，单件的人工审核决定）、`/audio-workspace`（M16，整个游戏的音频矩阵编辑状态）、`/render-presets`（M14，整个游戏的预设设置）、`/items/{id}/lineage`、`/items/{id}/content`、`/items/{id}/report`、`/image-evidence/{id}/content`、`/image-settings`、`/text-settings`、`/audio-evidence/{id}/content`、`/audio-settings`（后两项 M11）、`/audit-settings`、`/product-plan`（M10）、`/audit-records/export`、`/albums/{id}/cells`、`/api/system-status`、`/api/openapi.json`、`/api/play/share`、`/api/play/content`。
- 注册数据的标识（产品、Job 类型、预设、偏好、分配算子、导出器 `format`、试玩器、档位）是游戏声明的 slug（kebab-case 或 snake_case），不是 UUIDv7（ADR-0006 偏差）。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 手写完整 OpenAPI 作为清单 | 与生成的合同两张皮（ADR-0005） |
| 每页一个聚合接口 | 用户：「不想每个功能都写一个接口」；列表组合已足够 |
| 列表 `actions` 只给乐观值 | 批量查询可精确算出，前端不必区分「粗判」与「细判」 |
| 导出一律同步返回文件 | 册与原件打包要读对象存储、可能调游戏导出器，耗时；按 ADR-0010 判据只有数据库可流式生成且有上限的（审计导出）走同步 GET |
| 每个写操作配一个 `:validate` 检查端点 | 同体同校验的副本，违反 ADR-0041 §4「先给已有端点加通用参数」；改用 AIP-163 `validate_only` |
| 为方案预览、cron 预览、批量标记已处理各设端点 | 前端用已有接口与同版本库即可得到同样结果，不满足 ADR-0041 §3 任一硬判据 |

## 后果

- 前后端按本清单并行实现；新增或改动接口先改本 ADR 再改代码，规则测试与 `openapi.json` diff 兜底。
- 写操作集中在 jobs、albums、schedules，另有产品生命周期的 G13、G14（ADR-0043）；注册数据列表只读，不接受筛选与排序。
- 每行的能力、准入、里程碑三列由 `tooling/test/contract/openapi-rules.test.ts` 与 `openapi.json` 双向比对（ADR-0041 §5）。
- 前端承担的派生与组合（定时预览、方案预览、批量标记已处理、属性表 CSV、册位状态）集中登记在 ADR-0031 §4。
- 需求 §9 要求另做一份可按模块、按页面切换的私有审阅网页，仓库以本 ADR 为准。

## 依据

- 前端角色需求清单、后端角色接口盘点、主 agent 仲裁记录（2026-11-28，本轮协商产物）。
- 需求基线 §2、§3、§6.5、§7、§9；ADR-0005～0039、ADR-0041。
- 第三轮准入审计（2026-11-28，逐端点 KEEP / MERGE / DROP / NARROW 结论与里程碑划分）；Google AIP-163。

A20 的 manifest 可显式提供 contract_digest（小写 SHA-256），仅限该游戏已登记的 asset-pack 合同。首次应用绑定，后续不可切换。A3 返回同一摘要。复制合同册保留合同并生成独立包键。
A11 整册级合同问题不携带 slot_index，编辑器直接展示原因。单格问题仍定位册位与格。

### 正式交付册审核（2026-12-23）

A3 返回 release_formats 与当前修订的 archives。A11 一致快照返回 review_album、cells 与 review_digest。A8 对有正式交付格式的册要求 If-Match 携带双引号包裹的该次审核摘要，返回 202 Job，成功后再读 A3。通用册要求册头 ETag，返回 200 Album。A17 仅允许已归档的正式格式，历史任务下载同样检查发布资格。见 ADR-0026。

### 正式产物口径

G3 的 JobType.product_ids 列出该方式的正式产品，工具与对象操作为空数组。相同生产方式下的任务共享 `production_method`，包括入口、批量类型、主产品和用途。未分组的任务此字段为 null。

可选的 `production_method.route` 提供游戏内唯一编号 `code` 和分类 `family`。直接落件的方式可声明 `output`，按主产品的一个枚举属性与取值关联卡片。同一产品使用同一属性且取值互斥。卡片展示登记的入口类型，任务实例仍由 `producer_job_id` 追溯。编排父任务不冒充落件工艺。

J1 支持中性 output_type 和 output_type_known，筛选受理时写在 basis.output_types 的输出类型范围。没有记录范围的任务不命中具体类型。计数、排序和分页使用相同条件。任务引擎不解释游戏产品。结果仍读实际提交的引用。
