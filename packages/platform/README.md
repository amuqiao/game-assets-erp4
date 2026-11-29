# @erp4/platform

通用技术底座（细节层）。规则与理由以 ADR 为准，本文只说明入口与用法。

## 入口

| 子路径 | 内容 | 谁能用 |
| --- | --- | --- |
| `@erp4/platform` | 配置、`Tx` / `transaction` / `savepoint`、错误注册表与 problem+json、HTTP 辅助与 Fastify 插件、日志与请求上下文、对象存储、操作记录端口、`defineModule` 与登记项类型、平台枚举与共享 schema | 模块、`packages/jobs`、host |
| `@erp4/platform/connection` | `connOf(tx)` → `{ db, client }` | 只有模块 `infrastructure/` 与 `packages/jobs`（dependency-cruiser） |
| `@erp4/platform/tables` | 平台表（`audit.records`） | 只有迁移 |

## 各部分

| 目录 | 内容 | ADR |
| --- | --- | --- |
| `config/` | `loadConfig(env, modules)`：zod 严格解析 `process.env` 快照；缺项、非法值、未知 `ERP4_*` 一次报全（`ConfigError.problems`），消息不含取值；模块配置读 `ERP4_<模块>_<键>`。OpenAI：`ERP4_OPENAI_API_KEY`、可选 `ERP4_OPENAI_BASE_URL`；设着 `OPENAI_CUSTOM_HEADERS` 拒绝启动；厂商自己的 `OPENAI_API_KEY` 不读取也不报告；不阻止启动的配置问题是游戏级的，由配置检查器经 Y2 报出（M5 起没有进程级配置问题管道）。局域网试玩：`ERP4_PLAY_HOST` 只许私网地址（`net.BlockList`：10/8、172.16/12、192.168/16、fc00::/7；拒绝通配、回环、链路本地、IPv4 映射与公网），`ERP4_PLAY_PUBLIC_HOST` 必须是 `host:port`（IPv6 加方括号），`isPublicHost` 比对 `Host` 不区分大小写 | 0019、0022、0029、0039 |
| `db/`、`connection/` | `createDatabase` → `Database.transaction(fn)`（只给入口）；`Tx` 是不透明品牌类型；`savepoint` / `eachInSavepoint` 给逐项独立的批量；事务里的 Drizzle 去掉了 `transaction` 与 `$client`；借出期间监听连接的 `error` 事件（PostgreSQL 在两次查询之间结束会话时 pg 发出，否则无人接住会让进程崩溃），事务以该错误失败、连接丢弃不回池 | 0016、0009 |
| `errors/` | `ErrorDefinition { code, status \| null, title, hint?, retryable }`、`PLATFORM_ERRORS`、`AppError`、`problemOf`（只允许 `PROBLEM_EXTENSIONS` 里 `in: "PROBLEM"` 的扩展成员；`in: "FAILURE"` 的成员只出现在 Job 失败记录上，引擎用 `FAILURE_EXTENSIONS` 校验）、`fieldErrorsFromZod`（zod → `errors[]`） | 0008、0040 §1.4–1.5 |
| `http/` | `createHttpServer`（fastify-zod-openapi 校验 + 下列插件 + `@fastify/multipart` 解析器，不自动挂载请求体；`application/merge-patch+json` 按 JSON 解析，供 `PATCH`）；`multipartBody(maxBytes)`（路由的 `preValidation`：按该路由的上限读表单，字段保留文本、文件部分变成 `{ bytes, media_type }`，再由 zod 校验；超限与部分数超限一律 `413 PAYLOAD_TOO_LARGE`）；`requestContextPlugin`（`X-Request-Id`、`X-Client` → 来源、`game_id`、完成日志）；`localAccessPlugin`（`Host` 只许回环、写请求必须 `X-Client`；CORS 预检——带 `Access-Control-Request-Method` 的 `OPTIONS`——不要求 `X-Client`，交给路由：只有试玩网关组的作用域有预检路由）；`problemsPlugin`；`pageParams` / `sortParam` / `arrayParam` / `booleanParam`（`z.preprocess`）；`pageOf`；`validateOnlyParam` / `validateOnlyResponses`；`etagOf` / `checkIfMatch`；`idempotencyKeyHeader`（拒绝保留前缀 `schedule:`，`PATTERN_MISMATCH`）；批量（`batch.ts`）：`batchItems(item, limit)`、`checkBatchLimit`（超出 400 `BATCH_LIMIT_EXCEEDED`）、`BatchResult` / `batchResultOf(output, id)`、`batchResults(ids, outcomes, …)`（`eachInSavepoint` 的结果 → 207 逐项结果，业务错误转 problem，其他错误整体抛出） | 0006、0007、0008 §4、0009、0039 |
| `context/`、`logging/` | AsyncLocalStorage 上下文（`request_id`、`source`、`game_id`、`job_id`、`attempt`、`job_type`、`module`）；pino 用 `mixin` 自动带上下文、`redact` 脱敏 | 0021 §2、0022 §2 |
| `storage/` | S3 适配：`putIfAbsent`（`If-None-Match: *`）、`putBlob`（`blobs/sha256/<2>/<hash>`）、`openStream`、`readBytes`、`delete`、`ensureBucket` | 0018 |
| `audit/` | `createAudit().record(tx, { object, action, before?, after? })`，来源与请求号取自上下文；查询函数 `listAuditRecords`、`countAuditRecords`、`auditRecordsAfter`（键集分批，游标为记录 id）、`deleteAuditRecordsBefore`（只删某游戏的，平台记录不删），供 `modules/audit` 用（表列 `created_at` 即 `occurred_at`） | 0021 |
| `module/` | `defineModule` 与登记项类型（路由、Job 类型、队列、系统定时、引用检查器（只需 `tx`，写在模块静态声明上）、回收站种类（`list` 带筛选与总数、`order`、带代次的 `restore` / `purge`）、配置检查器（`code` 须是已登记错误码））；`createPlatformRegistries`：装配前建、冻结后可调用的 `references.holders`、`trash`、配置问题汇总（host 在 `engine.freeze` 同处冻结，冻结前调用抛错）；`PlatformBase`（进程打开的部分）与 `PlatformServices`（再加上述注册表）；路由可带 `group`（`defineRoute({ group, … })`，url 仍写全路径），由 host 放进该组带专用 prefix 的封装作用域；Job 相关类型是装配所需的最小形状，由 `packages/jobs` 补全 | 0013 |
| `zip/` | 确定性 ZIP（`deterministicZip`、线程任务文件 `zip.ts` 的 `packZip`）与线程池任务 `ZIP_TASK`（`moveResult`，条目复制成长度精确的独立缓冲后转移）、`zipTaskInput`、`zipInPool`；册导出与件导出共用（ADR-0012 §1，M5）。依赖 fflate 0.8.3 | 0026 §5 |
| `files/` | `sourceDigests(base, dirs)`：源码树每个文件的 sha256（跳过 `node_modules`、`dist`，遇符号链接报错）；`changedSources(built, now)`。试玩器构建写清单、api 启动比对（ADR-0029 §1） | 0029 |

## 实现约定

- 非请求体部分的字段错误 `pointer` 以所在部分开头：`/query/<参数>`、`/path/<参数>`、`/headers/<头>`；请求体的 `pointer` 相对请求体。
- 非法 `Host`、缺失或非法 `X-Client`、非法 `X-Request-Id` 都是 `400 INVALID_REQUEST` 并带字段错误。
- 字段缺失一律报 `REQUIRED`：zod 对缺失的枚举 / 字面量字段报 `invalid_value`、对缺失的自定义字段报 `custom`，映射时按「该位置没有值」归为 `REQUIRED`。
- id 用 Node 内置 `crypto.randomUUIDv7()`。

## 测试

`test/unit`（配置、错误映射、参数辅助、ETag、日志）、`test/http`（`fastify.inject`）、`test/integration`（事务与保存点、事务中途会话被终止、对象存储、操作记录写入；容器来自 `@erp4/testkit`）。
