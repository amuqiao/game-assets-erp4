# @erp4/mod-images

生图子 Job、证据、供应商与每游戏供应商设置、只买一次台账、购买熔断（细节层）。规则与理由以 [ADR-0019](../../docs/adr/0019-images-and-cost.md)、[ADR-0018](../../docs/adr/0018-files-and-storage.md) §4、[ADR-0014](../../docs/adr/0014-job-engine-core.md) §4 与 [ADR-0040](../../docs/adr/0040-api-inventory.md) §2.4 为准。

> 状态：M4 第 1 步（仅 `m4` 分支）。合同、路由声明、错误码与表已就位；M1–M4 的处理函数先返回 `501 NOT_IMPLEMENTED`（仅 m4 分支，合入前删除），`images.generate`、服务与用例在第 2A 步实现。

## 入口

| 子路径 | 内容 | 谁能用 |
| --- | --- | --- |
| `@erp4/mod-images` | 模块 id、`IMAGES_ERRORS`、`IMAGES_GENERATE_JOB_TYPE`、`IMAGE_PROVIDER_TIMEOUT_MS`（180 s：SDK `timeout`、停机等待上限、PM2 worker `kill_timeout` 的下限）、资源 schema（`Evidence`、`ImageSettings`、`ImageProviderOption`、`ImageModel`）、枚举 `ImageProvider`；服务接口 `ImagesService`（`frozenProvider`、`lockEvidence`、`readEvidence`） | host、`production`（第 3 步） |
| `@erp4/mod-images/module` | `imagesModule`（`depends: ["jobs"]`） | 只有 host |
| `@erp4/mod-images/tables` | `images` schema 的表 | 只有迁移 |

依赖：`jobs`（`images.generate` 在引擎上运行，用平台叶子合同 `ctx.guard(tx)`、`ctx.recordCost(tx, …)`、`ctx.deadline_ms`）。运行时依赖 `openai` 7.57.0（OpenAI 适配器，第 2A 步；构造约束见 ADR-0019 §2）。进程配置 `ERP4_OPENAI_API_KEY`、`ERP4_OPENAI_BASE_URL` 在平台配置里（`@erp4/platform` `loadConfig`），交给本模块的方式在第 2A 步定。

## 接口（ADR-0040 §2.4）

| # | 路径 | 实现步骤 |
| --- | --- | --- |
| M1 | `GET /image-evidence`（`id[]`、`job_id[]`、`root_job_id`；固定按 `-created_at`） | 2A |
| M2 | `GET /image-evidence/{evidence_id}/content`（过期 `410 EVIDENCE_EXPIRED`） | 2A |
| M3 | `GET /image-settings`（`ImageSettings` + `ETag`；未设置时 `provider`、`default_model` 为 `null`、`revision` 为 0） | 2A |
| M4 | `PUT /image-settings`（`If-Match`；`{ provider, default_model }`；`IMAGE_MODEL_UNKNOWN`、`IMAGE_PROVIDER_NOT_CONFIGURED`） | 2A |

`If-Match` 在 schema 里可选：缺失由用例判 `428`。模型是否属于供应商、供应商是否配置了密钥都是 `422`，由用例判。

## 错误码

端点与受理：`IMAGE_PROVIDER_NOT_SET` 422、`IMAGE_MODEL_UNKNOWN` 422、`IMAGE_PROVIDER_NOT_CONFIGURED` 422、`EVIDENCE_EXPIRED` 410（兼作 Job 失败码）。`images.generate` 的失败码（`status` 为空）：`IMAGE_IN_FLIGHT`（可重试）、`IMAGE_LOST`、`IMAGE_SEND_DEFERRED`（可重试）、`IMAGE_CORRUPT`、`IMAGE_PURCHASE_HALTED`。`COST_UNKNOWN`、`JOB_TIMEOUT` 是引擎的。

## 表（迁移 `migrations/sql/0008_images.sql`）

### `images.calls`（只买一次台账，ADR-0019 §3）

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `job_id` | `uuid` | 主键 `(job_id, seq)`；以 Job 为单位，人工重试的新尝试读到同一行；跨模块只存 id |
| `seq` | `integer` | 本 Job 的第几次调用，从 0 起；`CHECK >= 0` |
| `game_id` | `text` | 跨模块只存 id |
| `root_job_id` | `uuid` | 熔断按根判定；跨模块只存 id |
| `state` | `text` | `OPENED` / `SENDING` / `RECEIVED` / `RECORDED` / `REJECTED` / `UNKNOWN`（`CHECK`） |
| `provider`、`model` | `text` | 建行时从根的 `basis` 冻结 |
| `sent_by_attempt` | `integer` 可空 | 决定发送的尝试号；费用记给它；`CHECK >= 1` |
| `sender_boot_id` | `uuid` 可空 | 发送者 worker 进程的 `boot_id`；判「在途」与熔断用它，不看尝试状态 |
| `usage`、`cost` | `jsonb` 可空 | 收到图时记供应商用量与按静态价格表算出的费用（第 3 步，同事务经 `recordCost` 记到尝试） |
| `sha256` | `text` 可空 | 收到的图的摘要（hex）；`CHECK` 形如 64 位小写十六进制 |
| `image_key`、`response_key` | `text` 可空 | 原图与供应商原始响应的对象键 |
| `created_at`、`updated_at` | `timestamptz` | |
| `expires_at` | `timestamptz` | 建行 + 7 天；清理「不是 `RECORDED` 且所属 Job 已终态」的过期行与对象（ADR-0018 §4） |

约束：`calls_sender`（`OPENED` 之外的状态必须有 `sent_by_attempt` 与 `sender_boot_id`）、`calls_received`（`RECEIVED` / `RECORDED` 必须有 `sha256` 与 `cost`）。索引：部分索引 `calls_root_inflight_idx (root_job_id) WHERE state IN ('SENDING', 'UNKNOWN')`（熔断只读它）；`calls_expires_idx (expires_at) WHERE state <> 'RECORDED'`（清理）。

### `images.evidence`（证据，ADR-0019 §5）

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `uuid` PK | UUIDv7 |
| `game_id` | `text` | 跨模块只存 id |
| `job_id`、`seq` | `uuid`、`integer` | 同模块外键 `evidence_call_fk` → `images.calls (job_id, seq)`，唯一 `evidence_call`（一次调用至多一份证据）；台账进入 `RECEIVED` 时建 |
| `root_job_id` | `uuid` | 「Job 详情候选」与清理时判断根是否结束 |
| `media_type` | `text` | |
| `size_bytes` | `bigint` | `CHECK >= 0` |
| `sha256` | `text` | 64 位小写十六进制 |
| `object_key` | `text` | `evidence/<game_id>/<id>`（ADR-0018 §1） |
| `created_at` | `timestamptz` | |
| `expires_at` | `timestamptz` | 创建 + 7 天；`CHECK > created_at` |

索引：`evidence_game_created_idx (game_id, created_at)`（M1）、`evidence_root_idx (root_job_id)`、`evidence_expires_idx (expires_at)`（清理）。Job 受理时对 `x-ref EVIDENCE` 的证据 `FOR SHARE`（`ImagesService.lockEvidence`），与清理的 `FOR UPDATE SKIP LOCKED` 互斥。

### `images.settings`（每游戏供应商设置，ADR-0019 §2）

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `game_id` | `text` PK | 跨模块只存 id；首次设置前没有行（合同里 `revision` 为 0） |
| `provider` | `text` | `OPENAI` / `FAKE`（`CHECK`） |
| `default_model` | `text` | |
| `revision` | `bigint` | 每次保存 +1，即 `ETag`；`CHECK >= 1` |
| `updated_at` | `timestamptz` | |
