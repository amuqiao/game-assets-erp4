# @erp4/mod-images

生图子 Job、证据、供应商与每游戏供应商设置、只买一次台账、购买熔断（细节层）。规则与理由以 [ADR-0019](../../docs/adr/0019-images-and-cost.md)、[ADR-0018](../../docs/adr/0018-files-and-storage.md) §4、[ADR-0014](../../docs/adr/0014-job-engine-core.md) §4 与 [ADR-0040](../../docs/adr/0040-api-inventory.md) §2.4 为准。

> 状态：M5 完成（2026-11-30）。`images.generate`、假供应商与 OpenAI 适配器、M1–M4、`ImagesService`、清理用例均已实现（M4）。M5 2D：配置检查器 `IMAGE_PROVIDER_NOT_SET`（见下「配置检查器」）。M5 2E：清理按游戏执行（`purge(gameId)`），维护 Job 类型 `images.purge_evidence`（`INTERNAL`）包装它，系统定时 `PURGE_EVIDENCE_SCHEDULE`（每游戏、每日）写在模块定义里，由 api 启动同步（M5 第 3 步）。

## 入口

| 子路径 | 内容 | 谁能用 |
| --- | --- | --- |
| `@erp4/mod-images` | 模块 id、`IMAGES_ERRORS`、`IMAGES_GENERATE_JOB_TYPE`、`IMAGES_MATCH_JOB_TYPE`、`IMAGE_PROVIDER_TIMEOUT_MS`（180 s：SDK `timeout`、停机等待上限、PM2 worker `kill_timeout` 的下限）、资源 schema（`Evidence`、`ImageSettings`、`ImageProviderOption`、`ImageModel`）、枚举 `ImageProvider`；服务接口 `ImagesService`（`frozenProvider`、`lockEvidence`、`readEvidence`） | host、`production`（第 3 步） |
| `@erp4/mod-images/module` | `imagesModule`（静态声明：名字、依赖、错误码；未绑定就构建会抛错）、`imagesModuleWith(options)`（绑定进程选项后的模块）、`imagesParts`（装配好的 Job 类型、路由、服务、清理用例 `purge`，测试同用）、`createImageSends`（进程的在途发送表）、`createFakeProvider`、`createClipMatcher`（本机 CLIP 匹配器）与 `CLIP_MODEL`、`clipModelDir`、`createFakeMatcher`（假匹配器）、类型 `ImagesModuleOptions`、`ImageMatcher`、`Failpoint`（`OpenAIAccount` 在 `@erp4/platform/openai`） | 只有 host 与本模块测试 |
| `@erp4/mod-images/tables` | `images` schema 的表 | 只有迁移 |

依赖：`jobs`（`images.generate` 在引擎上运行，用平台叶子合同 `ctx.guard(tx)`、`ctx.recordCost(tx, …)`、`ctx.deadline_ms` 与根受理钩子 `rootAdmit`；清理用 jobs 服务的 `inputHolders`、`readJob`）。运行时依赖 `openai` 7.57.0（OpenAI 适配器；客户端构造与错误分类在 `@erp4/platform/openai`，与 `texts` 共用，ADR-0019 §8）、`@huggingface/transformers` 4.3.2（本机 CLIP，`images.match`，ADR-0004「可读性依赖」）。

**进程选项**（主 agent 裁决）：模块不读环境变量。host 构建时注入 `ImagesModuleOptions`：`openai: { apiKey, baseUrl } | null`（来自平台配置 `ERP4_OPENAI_API_KEY` / `ERP4_OPENAI_BASE_URL`，`apps/server/host/process.ts` 的 `openaiAccount`），`configured` 只看它是否为 null；`sends` 是本进程的在途发送表（worker 停机时先 `sends.stop(IMAGE_PROVIDER_TIMEOUT_MS)` 再关引擎）。`matcher` 必填：api、worker 与合同导出注入 `createClipMatcher({ root: <仓库>/var/models })`（只在第一次匹配时加载模型），测试注入 `createFakeMatcher()`。测试另可注入 `providers`（脚本化的假供应商）、`failpoint`（崩溃窗口暂停点）、`delay`、`now`（与引擎同一个测试时钟）。

## 接口（ADR-0040 §2.4）

| # | 路径 | 实现步骤 |
| --- | --- | --- |
| M1 | `GET /image-evidence`（`id[]`、`job_id[]`、`root_job_id`；固定按 `-created_at`） | 2A |
| M2 | `GET /image-evidence/{evidence_id}/content`（过期 `410 EVIDENCE_EXPIRED`） | 2A |
| M3 | `GET /image-settings`（`ImageSettings` + `ETag`；未设置时 `provider`、`default_model` 为 `null`、`revision` 为 0） | 2A |
| M4 | `PUT /image-settings`（`If-Match`；`{ provider, default_model }`；`IMAGE_MODEL_UNKNOWN`、`IMAGE_PROVIDER_NOT_CONFIGURED`） | 2A |

`If-Match` 在 schema 里可选：缺失由用例判 `428`。模型是否属于供应商、供应商是否配置了密钥都是 `422`，由用例判。

## 错误码

端点与受理：`IMAGE_PROVIDER_NOT_SET` 422、`IMAGE_MODEL_UNKNOWN` 422、`IMAGE_PROVIDER_NOT_CONFIGURED` 422（也作受理与执行时的失败码：冻结的供应商在本进程没有账号）、`IMAGE_MODEL_UNSUPPORTED` 422、`IMAGE_REFERENCE_NOT_GRANTED` 422（受理拒绝，子 Job 被拒时父以同码失败）、`IMAGE_REFERENCE_MEDIA_TYPE` 422（生产根受理：并入的参考件不是 PNG）、`IMAGE_REFERENCE_MISSING`（执行失败码，不可重试）、`EVIDENCE_EXPIRED` 410（兼作 Job 失败码）。`images.generate` 的失败码（`status` 为空）：`IMAGE_PROVIDER_REJECTED`（供应商明确拒绝，未花钱，可重试；第 2A 步补，ADR-0019 §7 未列，待主 agent 补 ADR）、`IMAGE_IN_FLIGHT`（可重试）、`IMAGE_LOST`、`IMAGE_SEND_DEFERRED`（可重试）、`IMAGE_CORRUPT`、`IMAGE_PURCHASE_HALTED`。`COST_UNKNOWN`、`JOB_TIMEOUT` 是引擎的。`images.match` 的失败码：`IMAGE_MATCH_INPUT_INVALID`（图或标签不合法，不可重试）、`IMAGE_MATCHER_UNAVAILABLE`（本机没有模型或加载失败，可重试，提示运行 `./run.sh models`）。

## `images.generate`

**参考图（M11，ADR-0042 §6）**：`references: [{ sha256 }]`（1–16 张）。子 Job 的受理钩子只放行根依据 `image_references`（`IMAGE_REFERENCES_BASIS_KEY`，生产或批量受理时写入的 `{ item_id, sha256 }`）里的摘要，否则 `IMAGE_REFERENCE_NOT_GRANTED`；并按冻结的模型核对能力（参考张数、透明），不支持 `IMAGE_MODEL_UNSUPPORTED`。执行时只有决定发送的那次尝试才读参考：判定为发送后先不标记，出事务按 `blobKey(sha256)` 读对象存储并核对摘要，再重新判定一次后标记发送；缺失即 `IMAGE_REFERENCE_MISSING`（台账行停在 `OPENED`、不付费）；接手、等待与交付已付费的图都不读参考。证据列 `references`（jsonb，按请求顺序的 `{ item_id, sha256 }`，迁移 `0017_evidence_references.sql`）。模型字典 `domain/models.ts` 的能力标记：OpenAI 两个模型最多 16 张、原生透明（OpenAI SDK 7.57 `images.edit` 的说明）；`fake-flat` 16 张，`fake-multi` 不收参考（测「不支持即拒」）。OpenAI 带参考走 `images.edit`（参考按顺序作 PNG 文件），否则 `images.generate`；假供应商把参考摘要并进配色哈希。服务方法 `checkModel(frozen, needs)` 供生产在根受理时核对；`images.custom` 受理核对透明。

内部可见、叶子、队列 `images.generate`（`globalConcurrency: 4`），`timeout_ms` 10 分钟；参数 `{ prompt, size, quality, background?, references?, model? }`（尺寸使用 `WIDTHxHEIGHT`。宽高均为 16 的正整数倍，最长边不超过 3840，宽高比在 1∶3 至 3∶1 之间，总像素为 655360 至 8294400。保留常用尺寸 `1024x1024` / `1536x1024` / `1024x1536` / `1536x1536`，质量 `low` / `medium` / `high`），结果 `{ evidence_id, model }`（`model` 为实际调用的模型）。一个 Job 只买一张图（台账 `seq` 恒为 0）。

- **受理**：根受理钩子 `rootAdmit`：凡调用闭包（根类型自身及沿 `childTypes` 的全部后代）含本类型的根，受理时（含 `validate_only`）读本游戏设置，未设置 → `IMAGE_PROVIDER_NOT_SET`，OpenAI 没账号 → `IMAGE_PROVIDER_NOT_CONFIGURED`；通过则把 `image_provider: { provider, model }` 冻结进根的 `basis`，子 Job 继承，冻结值优先于参数 `model?`。
- **执行**（`application/generate.ts`，ADR-0019 §3 的六步）：① 一个事务：`ctx.guard(tx)` → 同根 `pg_advisory_xact_lock(hashtext(root_job_id))` → `FOR UPDATE` 锁调用行（没有就建为 `OPENED`）→ `domain/ledger.ts` 的 `decide`；要发送时依次判剩余截止（`deadline_ms − now < 180 s + 30 s` → `JOB_TIMEOUT`）、是否停机（`IMAGE_SEND_DEFERRED`）、熔断（`IMAGE_PURCHASE_HALTED`），通过则 `SENDING` + `sent_by_attempt` + `sender_boot_id`，提交后登记进在途表；② 调供应商（不接取消信号）；③ 一个事务：先 `guard`（只为锁序；尝试已关闭也照记）→ 记 `usage`、`cost`、`sha256`、对象键（仍 `SENDING`）→ 非免费时 `recordCost` 记给 `sent_by_attempt`，键 `images:<job_id>:0`；④ 写供应商响应与原图对象（瞬时错误共试 3 次，仍失败 → `IMAGE_LOST`）；⑤ 一个事务：`RECEIVED` + 证据行；⑥ 成功写入钩子改 `RECORDED`。尝试在 ③ 时已关闭：仍走到 ⑤ 建证据（可凭证据重选），之后以「已关闭」结束。
- **读到 `SENDING`**：本进程在途且同一尝试 → 等它的结果；本进程在途、别的尝试 → `IMAGE_IN_FLIGHT`；不在途、哈希未记 → 同事务改 `UNKNOWN` 后 `COST_UNKNOWN`；不在途、哈希已记、对象齐 → 接管（核对摘要与 PNG，不再记费）；对象缺 → `IMAGE_LOST`；响应里没有图（`image_key` 为空）→ `IMAGE_CORRUPT`。
- **结果分类**：明确拒绝 → `REJECTED` + `IMAGE_PROVIDER_REJECTED`（之后的尝试可从该行重发）；结果未知 → `UNKNOWN` + `COST_UNKNOWN`（引擎把尝试费用标 PENDING）；收到的图不是合法 PNG、尺寸不符、没有图 → `IMAGE_CORRUPT`（费用已在 ③ 记下）。
- **熔断**：只读 `images.calls`：同根有别的调用为 `UNKNOWN`，或 `SENDING`、哈希未记、`sender_boot_id` 不是本进程。
- **停机**：`sends.stop(ms)` 先让 ① 拒绝新发送，再等在途表清空，上限 `ms`；返回是否清空。

## 供应商与费用

| 供应商 | 模型（首个为默认） | 说明 |
| --- | --- | --- |
| `OPENAI` | `gpt-image-2.5-flare`、`gpt-image-2.5-sunburst` | `infrastructure/openai-provider.ts`，客户端由 `@erp4/platform/openai` 的 `createOpenAIClient` 构造：显式 `apiKey` / `baseURL` / `logLevel: "off"`，`organization`、`project`、`webhookSecret`、`adminAPIKey` 为 `null`；`OPENAI_CUSTOM_HEADERS` 设着时构造即抛错；`fetch: (u, i) => globalThis.fetch(u, i)`；`maxRetries: 0`；`timeout` 180 s；响应 zod 解析（`data[0].b64_json`、`usage` 分开解析：收到响应即算已花钱，没有用量 → PENDING）；4xx（408 除外）为拒绝，408 / 5xx / 连接错误 / 超时 / 调用方中止 / 响应不是 JSON 为结果未知（超时与中止分开归类与记日志）。原始响应（去掉图片数据）另存为对象 |
| `FAKE` | `fake-flat` | 免费、确定性：请求尺寸的平涂「图标」PNG——白底，中间 80% 见方分三条横带，三种颜色的色相取提示词 sha256 的前 2 字节、彼此相差 120°（饱和度、明度固定，低于白底阈值），使要像素化准入的游戏（Pixel Bus 要求至少 2 色）能用假供应商跑通整条链路（M4 第 4 步，原为纯色图，Pixel Bus 准入必然拒绝）；免费调用台账记 `{ CONFIRMED, {} }`，不记到尝试（免费 Job 没有 `cost`） |
| `FAKE` | `fake-multi` | 免费、确定性：纯白背景 + 居中椭圆主体，按扇形等分成 N 色（N 读提示词里的「N colors」，夹到 1–12，没写取哈希 3–8），主体占比取哈希（30%–60%），供多色画作的端到端测试用（ADR-0019 §2，agent 裁决，B2） |

价格表 `domain/pricing.ts`（USD / 百万 token = USD micros / token，整数运算）：文本输入 5、图片输入 8、输出 30（两个模型相同，2026-11-24 核对官方模型页，与 ERP3 同表）。价格变动单独提交。

PNG：一律用 `@erp4/sdk/png`。假供应商的图由 `encodePng` 写（RGB8、固定 zlib 级别，同参数同字节）；收到的每张图交 `infrastructure/png.ts` 的 `pngSize`，即 `decodePng`（逐块预检、限量解压后再解码像素），被它拒绝（`PngError`）即不是合法 PNG（`IMAGE_CORRUPT`），尺寸取解码结果。

## 证据、设置与服务

- M1 只列活着的证据（未过期，或被件的报告钉住；过期未钉、未清理的 M2 答 410），视图带 `pinned`；id 不是 uuid 的筛选值不匹配任何行。M2：行不存在 404，已过期或对象已删 410；`ETag` 为 sha256。
- M3 / M4：`ETag` = `etagOf("image-settings", game_id, revision)`；写入先取每游戏的事务级咨询锁（首次保存没有行可锁）再 `FOR UPDATE`，`If-Match` 缺失 428、不符 412；模型不属于供应商 `IMAGE_MODEL_UNKNOWN`，OpenAI 没账号 `IMAGE_PROVIDER_NOT_CONFIGURED`；修订号 +1，审计 `IMAGE_SETTINGS_UPDATE`（`IMAGE_SETTINGS` 对象，before / after 为 `{ provider, default_model, revision }`）。
- `ImagesService`：`frozenProvider(tx, gameId)`（同 `rootAdmit` 的判定）、`lockEvidence(tx, gameId, ids)`（`FOR SHARE` 锁未过期的证据，返回找到的 id）、`pinEvidence(tx, gameId, itemId, ids)`（产件与导入件的事务里钉住报告引用的证据：`FOR SHARE` 锁存在的行、不看过期，写钉，返回找不到的 id，由调用方决定失败码）、`unpinItems(tx, itemIds)`（件永久清除、开发期清库时删钉）、`readEvidence(gameId, id)`（不看过期：未结束 Job 持有的证据过期也保留；行或对象缺失 → `EVIDENCE_EXPIRED`；摘要不符 → 内部错误，不伪装成过期）。
- 清理 `purge(gameId)`（`application/cleanup.ts`）：只处理该游戏的行；每批一个事务，直到某批什么也没删。每批 ① `FOR UPDATE SKIP LOCKED` 锁一批过期、没被钉住的证据（钉住的不进批次，批次不会被永久保留的证据占满）② `inputHolders(IMAGE_EVIDENCE)` 与根 Job 状态（`readJob`）判断，不再被引用的删对象（原图与响应）与行；再锁过期、不是 `RECORDED` 的台账行，所属 Job 已终态且没有证据的删对象与行。`RECORDED` 行保留（购买记录）。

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
| `sha256` | `text` 可空 | 收到的图的摘要（hex；响应里没有图时为原始响应的摘要）；`CHECK` 形如 64 位小写十六进制 |
| `image_key`、`response_key` | `text` 可空 | 原图与供应商原始响应的对象键：`evidence/<game_id>/<evidence_id>` 与其后加 `.response.json`（证据 id 在 ③ 生成，由键推出，不另存）；响应里没有图时 `image_key` 为空 |
| `created_at`、`updated_at` | `timestamptz` | |
| `expires_at` | `timestamptz` | 已删除：到期按「创建时间 + 模块设置」判断；清理「不是 `RECORDED` 且所属 Job 已终态」的过期行与对象（ADR-0018 §4） |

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
| `expires_at` | `timestamptz` | 已删除：到期按「创建时间 + 模块设置 `evidence_retention_days`」判断，不设永久 |

索引：`evidence_game_created_idx (game_id, created_at)`（M1）、`evidence_root_idx (root_job_id)`、`evidence_expires_idx (expires_at)`（清理）。

### `images.evidence_pins`（证据的钉，ADR-0018 §4，用户 2026-12-06）

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `evidence_id` | `uuid` | 同模块外键 `evidence_pins_evidence_fk` → `images.evidence (id)` |
| `item_id` | `uuid` | 报告引用这份证据的件（`items` 模块的 id，不建外键） |

主键 `(evidence_id, item_id)`；索引 `evidence_pins_item_idx (item_id)`（解钉）。有钉的证据不过期；最后一个钉删掉后，已过期的证据下一次清理时删除。Job 受理时对 `x-ref IMAGE_EVIDENCE` 的证据 `FOR SHARE`（`ImagesService.lockEvidence`），与清理的 `FOR UPDATE SKIP LOCKED` 互斥。

### `images.settings`（每游戏供应商设置，ADR-0019 §2）

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `game_id` | `text` PK | 跨模块只存 id；首次设置前没有行（合同里 `revision` 为 0） |
| `provider` | `text` | `OPENAI` / `FAKE`（`CHECK`） |
| `default_model` | `text` | |
| `revision` | `bigint` | 每次保存 +1，即 `ETag`；`CHECK >= 1` |
| `updated_at` | `timestamptz` | |

## `images.custom`（ADR-0019 §1）

公开、编排、默认队列；「自定义生图」：参数 `{ prompt, size, quality = low, background?, count = 1（1–4）}`，提交 `image_1` … `image_<count>` 必需子 Job `images.generate`（同一份请求），结果 `{ images: [{ evidence_id, model }] }`。任一张失败即 `JOB_CHILD_FAILED`，已买到的图仍是证据。调研与试验用，CLI `erp4 image generate` 提交并下载原图。测试：`test/integration/custom.test.ts`。

## `images.match`（ADR-0019 §16）

内部可见、叶子、队列 `images.match`（`globalConcurrency: 1`），`timeout_ms` 2 分钟；免费、本机推理，不碰台账、证据、熔断与设置。参数 `{ image, labels }`：`image` 是 PNG 的 base64（不超过 64 KB、宽高不超过 512），`labels` 2–64 条、可打印 ASCII、不重复；结果 `{ model, probabilities }`，概率与 `labels` 同序、和为 1。

- 预处理（`application/match.ts`，纯函数）：透明处按 `#808080` 合成 → 最近邻整数倍放大到最长边不超过 448 → 灰底补成正方形，再交给匹配器（模型处理器缩到 224）。
- 本机 CLIP（`infrastructure/clip-matcher.ts`）：Transformers.js 官方零样本图像分类 pipeline + `Xenova/clip-vit-base-patch32` 固定修订号的合并模型（q8），按绝对目录加载、不联网、单线程；标签超过 77 个 token 判不合法，不截断。模型由 `./run.sh models`（`scripts/fetch-clip.ts`）下载到 `var/models/`，`up` 不下载；`pnpm --filter @erp4/mod-images clip:check` 用真模型做冒烟检查。
- 用途与边界：开发期的内部参考读数（如 pixel-bus 的画作可读性评审：只记录，不参与准入与挑选）；模型卡把部署用途列为范围外，不用于拦截或对外结论（ADR-0019 §16）。

## 测试

- `test/unit`：台账决定矩阵（每个状态 × 在途 / 不在途 × 本进程 / 他进程，含哈希已记与否）与熔断谓词、价格、假供应商与 PNG 检查、在途表与停机、OpenAI 适配器（不读 `OPENAI_*`、`OPENAI_CUSTOM_HEADERS` 拒绝、一次请求不重试、拒绝与结果未知的分类、响应解析）。适配器测试用 msw 应答，且每个用例都先构造适配器、再启动 msw：`fetch` 若在构造时取走，请求会绕过拦截（msw 对未处理的请求报错），由此证明 `fetch` 是请求时取的。
- `test/http`：M1–M4 的校验、状态码与头。
- `test/unit/match.test.ts`：预处理（合成、放大倍数、补方位置）与输入校验（超限、坏 PNG、匹配器输出形状）。`test/integration/match.test.ts`：经引擎跑 `images.match`（假匹配器）、参数校验与两种失败码。
- `test/integration`（`harness.ts`：真实引擎 + 脚本化假供应商 + 按 boot id 武装的暂停点）：`generate.test.ts`（受理预检与冻结、免费与付费、拒绝后重试、三种坏图、结果未知、截止门、同根并发熔断上限、他进程的 `SENDING` 触发熔断、成功写入超时后人工重试不重买不重记、清理与持有、清理与受理互斥、停机）；`crash.test.ts`（子进程 worker 在第 2、3、4、5 步各窗口被 SIGKILL，新 boot id 的 worker 恢复：`UNKNOWN` 进熔断、`IMAGE_LOST` 不进熔断、接管、交付，各只买一次、只记一次）。

## 配置检查器（M5 2D）

`IMAGE_PROVIDER_NOT_SET`（`interface/config-checker.ts`）：游戏的某个 Job 类型沿 `child_types` 能到达 `images.generate`、且本游戏没有生图设置时，Y2 报一条，对象为该游戏的 `IMAGE_SETTINGS`。只沿游戏自己声明的类型走（平台模块类型目前都不提交 `images.generate`）。

