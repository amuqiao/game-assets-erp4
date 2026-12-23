# @erp4/mod-albums

册、册位、格、发布、复制、候选、自动分配、导出与件所在册位（细节层）。规则与理由以 [ADR-0026](../../docs/adr/0026-albums-allocation-export.md)、[ADR-0012](../../docs/adr/0012-module-map.md)、[ADR-0027](../../docs/adr/0027-game-sdk.md) 与 [ADR-0040](../../docs/adr/0040-api-inventory.md) §1.5、§2.1、§2.5 为准。

> 状态：M5 完成（2026-11-30）。A1–A4、A6–A12、A14、A16–A19、G6、G7 全部实现（M3）；登记了 items 的引用检查器、三个对象动作 Job 类型（`albums.allocate`、`albums.publish`、`albums.export`）与它们的分区队列。M5：回收站种类 `ALBUM`（2B，见下「回收站种类」），清除后仍在跑的册 Job 按 `ALBUM_DELETED` 失败；确定性 ZIP 与线程池任务移到 `@erp4/platform`。

## 入口

| 子路径 | 内容 | 谁能用 |
| --- | --- | --- |
| `@erp4/mod-albums` | 模块 id、`ALBUMS_ERRORS`、`ALBUM_LIMITS`（1000 册位、5000 格）、资源 schema（`Album`、`AlbumRow`、`AlbumFill`、`Slot`、`SlotRequirement`、`Cell`、`AlbumCells`、`RemovedCell`、`Placement`、`Allocator`、`Exporter`、`EmptyReason`、`AllocationResult`）、枚举 `AlbumState` / `AllocationMode` | host、其他模块（M5 回收站复用 `Album`） |
| `@erp4/mod-albums/module` | `albumsModule`（`depends: ["jobs", "games", "items"]`）、`albumsParts`（测试与 host 同一装配）、`AlbumsJobs`（用到的引擎部分：`admit`、`validate`、`readJob`） | 只有 host |
| `@erp4/mod-albums/tables` | `albums` schema 的表 | 只有迁移 |

依赖：`items`（候选查询与计数、分配候选 `selectCandidates`、`lockAlive`、`summaries`、导出快照 `snapshotItems`、直接来源件 `directSources`、`readBlob`）、`games`（已离开代码的产品，判 `PRODUCT_DEACTIVATED`）、`jobs`（分配与导出是对象动作 Job；`:apply-plan` 读分配 Job）。导出的确定性 ZIP 与线程池任务在 `@erp4/platform`（`zipInPool`，与件导出共用，M5 移出本包）；本包的测试仍用 `fflate` 解包校验。

装配时检查：游戏的分配算子 id 不能是 `recommended_first`、导出格式不能是 `zip`（平台项占用），一次列出全部冲突。


## 查看册内素材

点击格内缩略图可打开大图预览，点击格名可选中该格。「选中的格」显示完整资源 ID，可复制或点击进入素材详情。资源 ID 对应格内的件，缩略图可使用另一件素材作为封面。

## 从合同组册

在 G7 查询游戏的素材合同。用 A2 选择合同建册时，服务端用 A20 的规格校验生成必需槽。A6 只能增减储备槽，G7 的 `products` 列出可手工添加的直出产品。必需位置按 `contracts[].slots` 选一件成品，组合件通过 `outputs` 展开为多个文件。同键共用原件，联动换件用一次 A12。A20 预检与写入都拒绝缺失必需位置、储备组合件和抢占输出键。储备件随包进入 `entries`，不进入 `selections`。A10 复制选件和结构，分配独立包键。A8 检查覆盖、配套和烘焙凭据，按合同确定图片编码。A17 读取固定归档。错误包含册位和格号，缺槽错误在册级展示。见 [ADR-0042 §9.1](../../docs/adr/0042-content-products-and-delivery-albums.md#91-同一游戏合同下的独立素材册)。

## 审核与正式发布

A3 的 `release_formats` 非空时，A11 的 `review_album`、`cells` 和 `review_digest` 共同构成本次审核。其中 `review_album.notes` 按格返回产品提供的非阻断提醒，通过 `cell_id` 对应同一快照里的 `cells[].id`，选件和来源由审核摘要固定。A8 用带双引号的摘要作为 If-Match，返回 202 和发布任务。调用示例见[命令行说明](../../apps/cli/README.md#审核并发布正式册)。任务成功后才有当前修订的 `archives`，每个格式各有大小和 SHA-256。A9 按当前册头 ETag 撤回，旧下载立即失去资格。旧正式发布无归档时禁止撤回、导出或重新编码补档。可复制后重审，或按精确册头 ETag 走 A7 回收。恢复后为草稿。

合同素材册由平台确定单包规则。游戏自定义导出器在 `release` 声明组内格式和版本。同组导出器须声明相同顺序、版本和适用产品。改变导出规则须提升组版本。迁移 0033 新增草稿内容序号和独立发布记录，归档不在任务临时文件目录。未采用的候选不授予访问权。撤回删除该修订的发布记录；归档由台账 `albums.archives` 与定时 `albums.reclaim_archives` 回收（ADR-0026「正式发布与撤回」）。

## 导出指定图片格式

正式册的发布任务、通用册的导出任务用只读一致性快照读取册修订、册格和原件引用。原件读取、转码、打包及写文件均在快照事务结束后执行。

未绑定合同的已发布册选择「素材包」，开启「压缩指定图片册位」，再选择册位、JPEG 或 WebP 以及质量。生成的 ZIP 保留同一册修订、图片尺寸和锚点，源件仍由该册追溯。JPEG 只接收不透明 PNG。此入口用于单帧图片，帧网格、分层和九宫格沿用原件交付。用 A17 的 `image_export: { slot_id, format, quality }` 可执行同一操作。

## 目录

```
domain/          structure.ts（结构检查、展开、:set-slots 协调；预检 removed[] 与正式请求同一函数）、rules.ts（actions 与用例共用的判定）、cell-changes.ts（:set-cells 请求内重复、逐格冲突）、allocation.ts（目标格、recommended_first、算子输出检查、规范化、应用后唯一性、读取量）、plan.ts（:apply-plan 逐格核对与应用后唯一性）、export.ts（512 MB、规范化清单、下载文件名）
application/     ports.ts（AlbumStore）、deps.ts（写操作共同步骤：404 → 锁册行 → ALBUM_DELETED → If-Match）、views.ts、queries.ts（A1、A3、A11、A18、A19、引用检查器）、asset-pack.ts（平台导出器 `asset-pack`：交付映射 → 条目 → 包；提前拒绝与发布预跑 `deliveryProblems`）、media.ts（从 WAV 头读 `sample_frames`，按摘要记住）、operators.ts（G6 / G7 列表、默认算子规则、平台算子与导出器）、allocation.ts（A14 前置检查、受理钩子、执行）、export.ts（A17 前置检查、受理钩子、执行）、commands/（一个写操作一个文件，含 apply-plan.ts）
infrastructure/  album-store.ts（SQL；排序键在册行锁内重写；可延迟唯一约束的切换与 23505 映射；`snapshot` = REPEATABLE READ READ ONLY）、tables.ts
interface/       routes.ts（解析、拒绝未知游戏、开事务、ETag / Location / Idempotency-Replayed 头）、jobs.ts（分配、发布和导出任务及各自的分区队列、对象动作提交）
```

## 规则落地（ADR-0026 §2）

| 事项 | 做法 |
| --- | --- |
| 写操作顺序 | 找册（404）→ 册行 `FOR UPDATE` → 已删除先报 `ALBUM_DELETED` → `If-Match`（缺 428、不符 412；`validate_only` 可省）→ 操作自己的规则。`ETag` = 册 id + 修订号 |
| `:set-cells` | 锁序：要放的件 `lockAlive`（`FOR SHARE`，按 id）→ 册行 `FOR UPDATE` → 涉及的格 `FOR UPDATE`。先判已删除 / 已发布，再判请求内重复（422，`/changes/<i>`），再逐格判冲突并一次列全：`CELL_NOT_FOUND` → `CELL_ITEM_CHANGED` → 件不在库（已删除 `ITEM_DELETED`，不存在或别的游戏 `ITEM_NOT_ELIGIBLE`）→ `PRODUCT_MISMATCH` → `PRODUCT_DEACTIVATED`（清空不判后三条）。都过后 `SET CONSTRAINTS albums.cells_album_item DEFERRED`、写入，再在保存点内切回 `IMMEDIATE`：23505 → 查出重复的件 → 409 `ALBUM_CELL_CONFLICT`（`ITEM_ALREADY_IN_ALBUM`），同请求换位合法。修订号不加，`updated_at` 更新 |
| `:set-slots` | 只锁册行（只会移出件或加空格，不锁件）。检查顺序：形状（`VALIDATION_FAILED`）→ 册位 id 属于本册（`ALBUM_SLOT_NOT_FOUND`）→ 产品存在（`PRODUCT_NOT_FOUND`）→ 停用产品只能保留或减少（`PRODUCT_DEACTIVATED`）→ 上限（`ALBUM_LIMIT_EXCEEDED`）。协调：缩小时同产品内先移除空格（从末尾），不够再从末尾移除已填格，幸存格重排 `ordinal`；增大追加；缺席册位连格移除；`position` 按数组重写 |
| 复制 | 先不加锁读源册修订号与件 → `lockAlive` → 源册 `FOR SHARE` → 复核修订号未变、格里没有未锁的件；变了就回滚本次尝试的保存点（连同其锁）重来，最多 3 次，仍不稳定报 409 `ALBUM_CELL_CONFLICT`（`conflicts` 为空）。已不在库的件复制成空格 |
| 发布 | 正式册先审核快照，执行后按产品、件、册的顺序加锁复核并登记归档。通用册持册行锁检查填满。 |
| 归档台账 | `albums.archives(sha256, size_bytes, unreferenced_since)`，SQL 在 `infrastructure/archive-ledger.ts`，用例顺序在 `application/release.ts`。发布：`prepareRelease` 每写一个对象前先在独立小事务里 `register`，成功事务 `commitRelease` 在册之后 `claim`（锁行置空）再 `recordRelease`。撤回与回收站：`revokeRelease` 删当前修订的发布记录（含选件保护），册改完后 `unreferenceArchives` 锁行统计引用，再无引用才记时刻。`unreferenced_since` 为空即有引用，没有 `withdrawn_at` 列。回收：系统定时 `albums.reclaim_archives`（每天、平台级，`interface/jobs.ts`），`application/reclaim-archives.ts` 在事务内锁无引用满 1 天的行（`SKIP LOCKED`）、复核无引用、删对象再删行；台账说无引用而发布记录仍引用时抛错，不删。验证：`test/unit/archive-ledger-flow.test.ts`（顺序、共享归档、批处理）与 `test/integration/archive-ledger.test.ts`（SQL、行锁竞态，需迁移含 `albums.archives`） |
| 候选 A19 | 册存在即可（已删除的册也答）；停用产品返回空页；排除集 = 本册已放的件（不加锁读） |
| 引用检查器 | `ITEM`：未删除的册持有的件，以及历次正式发布登记的选件和必要来源，普通读、不加锁；只需 `tx`，写在模块静态声明上（M5） |
| 回收站种类 | `ALBUM`（`restoreAfter: ["ITEM"]`，`interface/trash-kind.ts` → `application/trash.ts`，SQL 在 `infrastructure/trash-store.ts`，M5 2B）：`list` 已删册按 `deleted_at` 取前 `limit` 条，标题 = 册名，缩略图 = 第一个有件的格的件，`actions` 恒可恢复、可清除；`order` 恢复时先 `items.lockAlive` 本批册格里的件、再按 id 锁册行 `FOR UPDATE`，清除只锁册行，执行顺序 = 请求顺序；`restore`：404 → `TRASH_NOT_DELETED` → `TRASH_GENERATION_MISMATCH` → 格里不在库的件（已删或已清除；同批先恢复的件算在库）清空并按册内顺序列进 `cleared_cells` → 恢复为草稿（清 `published_at`）、修订号 +1 → `ALBUM_RESTORE`；`purge`：同三项判定 → 删格、册位、册行 → `ALBUM_PURGE`。清除后仍在跑的分配与导出读不到册行 → `ALBUM_DELETED` |

## 分配、应用与导出（ADR-0026 §3、§5）

| 事项 | 做法 |
| --- | --- |
| Job 类型与队列 | `albums.allocate`、`albums.publish`、`albums.export`：`kind = OBJECT_ACTION`、`PUBLIC`、叶子；各在自己的队列（同名），`partitionConcurrency = 1`，分区键 `album_id`。参数 = 路径的 `album_id` + 请求体原样；受理钩子解析出的进 `basis`（分配：`allocator`、`album_revision`；导出：`album_revision`） |
| A14 受理 | 防重回放 → 参数 → 前置检查（册行 `FOR SHARE`：404 → `ALBUM_DELETED` → `If-Match`（`validate_only` 可省）→ `ALBUM_PUBLISHED` / `ALBUM_HAS_NO_CELLS`）→ 受理钩子（按册位结构解析算子：指定的不存在为 `ALLOCATOR_NOT_FOUND`；未指定时在用产品的默认算子都相同则用它，否则 `recommended_first`） |
| A14 执行 | 一个 `REPEATABLE READ READ ONLY` 事务读册（已删除 → `ALBUM_DELETED`，非草稿 → `ALBUM_PUBLISHED`，均不可重试）、格、停用产品与候选。目标格 = 在用产品的格（`EMPTY_ONLY` 只空格）；所选算子填它覆盖的产品，其余目标由 `recommended_first` 填。选择器：曲线算子用 SDK `allocationSelectors`，其余每产品前 T 件；`Σ limit > 5000` → `ALLOCATION_TOO_LARGE`；`EMPTY_ONLY` 排除本册已放的件。事务外跑算子 → 逐个检查输出（`ALLOCATION_RESULT_INVALID`）→ 合并 → 规范化（保留原件不进方案；`ALL` 下 `null` 且原件未被分走 = 保留；空格留空保留原因；停用产品的空格写 `PRODUCT_DEACTIVATED`）→ 应用后唯一性 → 结果 = `AllocationResult` |
| A16 | Job 须是本游戏本册的 `albums.allocate`（否则 422 `ALLOCATION_PLAN_INVALID`），已成功（否则 409 `ALLOCATION_PLAN_NOT_READY`）。锁序：方案里的件 `lockAlive` → 册行 `FOR UPDATE`（404 → `ALBUM_DELETED` → `If-Match`）→ 草稿 → 读全部格。修订号不等或任一条目冲突（`CELL_NOT_FOUND` → `CELL_ITEM_CHANGED` → `ITEM_DELETED` → `PRODUCT_MISMATCH` → `PRODUCT_DEACTIVATED`，再判应用后唯一性 `ITEM_ALREADY_IN_ALBUM`；双空条目不核对、不写）→ 409 `ALLOCATION_PLAN_STALE` + `conflicts[]`。写入时延迟唯一约束、保存点内切回检查（23505 → 同一 409）；修订号 +1；审计 `ALBUM_APPLY_PLAN`（含 `job_id` 与改动的格）。`validate_only` 同一检查、不写 |
| A17 受理 | 防重回放 → 前置检查（册行 `FOR SHARE`：404 → `ALBUM_DELETED` / `ALBUM_NOT_PUBLISHED`）→ 受理钩子（格式不存在 `EXPORTER_NOT_FOUND`；冻结修订号） |
| A17 正式交付 | 受理、同键重放、任务执行及每次打开文件均按原修订授权。读取固定归档并验证 SHA-256 与大小，禁止重新编码。 |
| A17 通用导出 | 快照事务（`REPEATABLE READ READ ONLY`）读册：已永久清除 → `ALBUM_DELETED`；比对冻结修订号与已发布状态（不符 `ALBUM_CHANGED`）、读格的件与直接来源件（不在 → `ITEM_CONTENT_MISSING`）、按 `size_bytes`（同一摘要只算一次）判 512 MB（`ALBUM_EXPORT_TOO_LARGE`）；事务外读字节并校验摘要（缺失或不符 → `ITEM_CONTENT_MISSING`，一次列全）。通用 ZIP（`zip`）：`manifest.json`（键逐层排序、两格缩进、末尾换行）+ `items/<item_id>.<扩展名>`；游戏导出器：拒绝 → `ALBUM_EXPORT_REJECTED` + `problems[]`（全部、定位到格），文件按 `exportFileProblems` 校验后放在 ZIP 根。条目路径逐段 `zipEntryProblems`（不合格 `EXPORT_OUTPUT_INVALID`）。打包在线程池（`ctx.compute`，取消与截止时间终止线程，中止后不写文件、不写库；打好的 ZIP 经平台任务的 `moveResult` 由引擎转回主线程，不复制）；游戏导出器是闭包，仍在叶子步骤里同进程运行。ZIP 一份，`ctx.writeFile`：`<册名>.zip` / `<册名>.<格式>.zip`（册名里的 `/ \ .` 与控制字符换成 `_`，≤100 字符） |
| ZIP 确定性 | fflate `zipSync`：条目按路径排序，固定 `mtime = new Date(1980, 0, 1)`（本地构造，换 TZ 字节不变），压缩级别固定（已压缩媒体 0，其余 6）；线程池里打包同样不受进程 TZ 影响（线程启动时取进程时区） |

## 接口（ADR-0040 §2.5；G6、G7 的 OpenAPI tag 为 `games`）

| # | 路径 | 实现步骤 |
| --- | --- | --- |
| A1 | `GET /albums`（`fill` / `cover` / `slot_count` 按页批量算；`cover` = 册序第一个已填格的件；默认 `-updated_at`，id 兜底） | 2 |
| A2 | `POST /albums` | 2 |
| A3 / A4 / A7 | `GET` / `PATCH`（`application/merge-patch+json`）/ `DELETE /albums/{album_id}` | 2 |
| A6 | `POST /albums/{album_id}:set-slots`（`validate_only` → `SlotsCheck { ok, removed[] }`） | 2 |
| A8 / A9 / A10 | `:publish`、`:withdraw`、`:copy` | 2 |
| A11 | `GET /albums/{album_id}/cells`（分页豁免） | 2 |
| A12 | `POST /albums/{album_id}:set-cells` | 2 |
| A14 | `POST /albums/{album_id}:allocate`（`validate_only` → `{ ok: true }`；`Idempotency-Key`、`If-Match`；202 + Job，同键重放 200 + `Idempotency-Replayed`） | 4 |
| A16 | `POST /albums/{album_id}:apply-plan`（`validate_only`；成功返回册头与新 `ETag`） | 4 |
| A17 | `POST /albums/{album_id}:export`（`Idempotency-Key`；202 + Job） | 4 |
| A18 | `GET /album-placements?item_id=` | 2 |
| A19 | `POST /albums/{album_id}/candidates:search`（`CandidateQuery`：`ItemQuery` + 必填 `product_id`，`sort` 缺省 `["-recommended", "-created_at"]`） | 2 |
| G6 / G7 | `GET /allocators`、`GET /exporters`（只读注册数据，不开事务；平台项在前，游戏项按声明顺序） | 4 |

`If-Match` 在 schema 里可选：缺失由用例判 `428`（`validate_only` 时可省）。`count < 1`、同一册位内产品重复、超过上限都是 `422`，由用例判，zod 只管形状（否则会变成 `400`）。

## 表（迁移 `migrations/sql/0006_albums.sql`、手写 `0007_albums_cells_deferrable.sql`）

### `albums.albums`

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `uuid` PK | UUIDv7，应用生成 |
| `game_id` | `text` | 跨模块只存 id |
| `name` | `text` | |
| `state` | `text` | `DRAFT` / `PUBLISHED`（`CHECK`） |
| `content_version` | `bigint` 默认 0 | 每次写草稿前进，换件后再换回也使旧审核失效 |
| `revision` | `bigint` 默认 0 | 改名、改结构、发布、撤回、删除、恢复、应用方案 +1；放置不加；`CHECK >= 0` |
| `published_at` | `timestamptz` 可空 | |
| `contract_digest` | `text` 可空 | 迁移 0031，锁定游戏注册的素材合同，与每册自己的清单摘要分开 |
| `created_at`、`updated_at` | `timestamptz` | `updated_at` 含放置（列表排序用） |
| `deleted_at` | `timestamptz` 可空 | 软删除 |
| `deletion_generation` | `integer` 默认 0 | 删除代次（回收站，M5） |

索引：`albums_game_updated_idx (game_id, updated_at)`。

### `albums.releases`、`albums.archives`

发布记录 `releases`（每修订一行，含选件 `item_ids`）撤回即删除；归档台账 `archives` 的列与顺序见上文「归档台账」。

### `albums.slots`

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `uuid` PK | |
| `album_id` | `uuid` | → `albums.albums(id)`（同模块外键，不级联） |
| `name` | `text` | |
| `position` | `integer` | **仓储内部排序键**：不进合同（合同里的位置由顺序推出）、**不设唯一约束**，由仓储在册行锁内整体重写；`CHECK >= 0` |

约束与索引：`slots_id_album UNIQUE (id, album_id)`（供格的复合外键引用）；`slots_album_position_idx (album_id, position)`。

### `albums.cells`

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `uuid` PK | |
| `album_id` | `uuid` | **冗余列**，等于所在册位的 `album_id`，由复合外键保证；只是存储列，不进合同 |
| `slot_id` | `uuid` | 复合外键 `cells_slot_album_fk (slot_id, album_id)` → `albums.slots(id, album_id)` |
| `product_id` | `text` | 跨模块只存 id |
| `item_id` | `uuid` 可空 | 跨模块只存 id；空格为 `NULL` |
| `ordinal` | `integer` | **仓储内部排序键**：格的顺序为 `(slot.position, product_id, ordinal)`；**不设唯一约束**，由仓储在册行锁内重写；`CHECK >= 0` |

约束与索引：
- `cells_album_item UNIQUE (album_id, item_id) DEFERRABLE INITIALLY IMMEDIATE`：「同册一件只占一格」的存储兜底；`NULL`（空格）互不冲突。**drizzle-kit 0.31 不支持可延迟约束**，所以它不在 `infrastructure/tables.ts`，而在手写迁移 `0007_albums_cells_deferrable.sql`（`drizzle-kit generate` 不会碰它）。`:set-cells` 与 `:apply-plan` 在事务内 `SET CONSTRAINTS albums.cells_album_item DEFERRED`，写完后在保存点内切回 `IMMEDIATE` 触发检查，23505 映射为 409（原因码 `ITEM_ALREADY_IN_ALBUM`）。约束的索引同时服务按册读格。
- `cells_slot_idx (slot_id, product_id, ordinal)`；`cells_item_idx (item_id) WHERE item_id IS NOT NULL`（所在册位 A18、M5 的引用检查器）。

测试：`test/unit`（结构、规则、格变更、分配规范化与输出检查、方案核对、导出清单与路径、ZIP 确定性与换 TZ）、`test/http`（路由与假用例，含 A14、A16、A17、G6、G7）、`test/integration/cells-constraint.test.ts`、`test/integration/snapshot.test.ts`（快照读一致、只读）、`test/integration/export-pool.test.ts`（真实引擎与线程池、items 用替身：取消打断打包且不写文件、同修订号两次字节相同、换 TZ 的线程字节相同、小条目与共用缓冲转移不报错且原字节不变、ZIP 经 `move` 转回、游戏导出器的文件进池打包；共用的装配在 `export-harness.ts`）、`test/perf/export-memory.test.ts`（接近 512 MB 的内存峰值粗测，只记录，约数 GB、数秒，放 perf 层逐文件串行）；跨模块的 integration（真实 items / games 服务与 worker）在 `apps/server/test/integration/albums*.test.ts`（`albums-allocation`、`albums-export`、`albums-changed`），card-lab 曲线分配与 example 拒绝导出走真实 host（`card-lab.test.ts`、`example-game.test.ts`），因为模块测试不能引用别的模块的装配（依赖规则）。

`test/integration/cells-constraint.test.ts` 证明：延迟后同事务换位通过；不延迟时换位的中间状态立即 23505；延迟后切回 `IMMEDIATE` 在保存点内报 23505；空格不冲突、同一件可在另一本册；复合外键拒绝与册位不一致的 `album_id`。

锁序（ADR-0026 §2）：件（`items.lockAlive`，按 id，`FOR SHARE`）→ 册行（多格写一律 `FOR UPDATE`）→ 格。
