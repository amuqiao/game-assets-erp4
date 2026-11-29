# @erp4/mod-albums

册、册位、格、发布、复制、候选、自动分配、导出与件所在册位（细节层）。规则与理由以 [ADR-0026](../../docs/adr/0026-albums-allocation-export.md)、[ADR-0012](../../docs/adr/0012-module-map.md)、[ADR-0027](../../docs/adr/0027-game-sdk.md) 与 [ADR-0040](../../docs/adr/0040-api-inventory.md) §1.5、§2.1、§2.5 为准。

> 状态：M3 第 1 步（骨架，仅 `m3` 分支）。错误码、合同 schema、19 个路由声明（A1–A4、A6–A12、A14、A16–A19、G6、G7）与三张表的迁移已就位；处理函数在校验请求、拒绝未知游戏之后一律返回 `501 NOT_IMPLEMENTED`。第 2 步补册与格的用例、A19 与 A18，第 4 步补分配、应用、导出与 G6 / G7。

## 入口

| 子路径 | 内容 | 谁能用 |
| --- | --- | --- |
| `@erp4/mod-albums` | 模块 id、`ALBUMS_ERRORS`、`ALBUM_LIMITS`（1000 册位、5000 格）、资源 schema（`Album`、`AlbumRow`、`AlbumFill`、`Slot`、`SlotRequirement`、`Cell`、`AlbumCells`、`RemovedCell`、`Placement`、`Allocator`、`Exporter`、`EmptyReason`、`AllocationResult`）、枚举 `AlbumState` / `AllocationMode` | host、其他模块（M5 回收站复用 `Album`） |
| `@erp4/mod-albums/module` | `albumsModule`（`depends: ["jobs", "games", "items"]`） | 只有 host |
| `@erp4/mod-albums/tables` | `albums` schema 的表 | 只有迁移 |

依赖：`items`（候选查询与计数、`lockAlive`、`summaries`、导出快照与直接来源件）、`games`（已离开代码的产品，判 `PRODUCT_DEACTIVATED`）、`jobs`（分配与导出是对象动作 Job）。运行时依赖 `fflate` 0.8.3（导出的确定性 ZIP，第 4 步使用；放在本包而非 `apps/server`，因为打包代码在本模块，依赖规则要求在使用方的 `package.json` 声明）。

## 接口（ADR-0040 §2.5；G6、G7 的 OpenAPI tag 为 `games`）

| # | 路径 | 实现步骤 |
| --- | --- | --- |
| A1 | `GET /albums` | 2 |
| A2 | `POST /albums` | 2 |
| A3 / A4 / A7 | `GET` / `PATCH`（`application/merge-patch+json`）/ `DELETE /albums/{album_id}` | 2 |
| A6 | `POST /albums/{album_id}:set-slots`（`validate_only` → `SlotsCheck { ok, removed[] }`） | 2 |
| A8 / A9 / A10 | `:publish`、`:withdraw`、`:copy` | 2 |
| A11 | `GET /albums/{album_id}/cells`（分页豁免） | 2 |
| A12 | `POST /albums/{album_id}:set-cells` | 2 |
| A14 | `POST /albums/{album_id}:allocate`（`validate_only`；`Idempotency-Key`、`If-Match`） | 4 |
| A16 | `POST /albums/{album_id}:apply-plan`（`validate_only`） | 4 |
| A17 | `POST /albums/{album_id}:export`（`Idempotency-Key`） | 4 |
| A18 | `GET /album-placements?item_id=` | 2 |
| A19 | `POST /albums/{album_id}/candidates:search`（`CandidateQuery`：`ItemQuery` + 必填 `product_id`，`sort` 缺省 `["-recommended", "-created_at"]`） | 2 |
| G6 / G7 | `GET /allocators`、`GET /exporters` | 4 |

`If-Match` 在 schema 里可选：缺失由用例判 `428`（`validate_only` 时可省）。`count < 1`、同一册位内产品重复、超过上限都是 `422`，由用例判，zod 只管形状（否则会变成 `400`）。

## 表（迁移 `migrations/sql/0006_albums.sql`、手写 `0007_albums_cells_deferrable.sql`）

### `albums.albums`

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `uuid` PK | UUIDv7，应用生成 |
| `game_id` | `text` | 跨模块只存 id |
| `name` | `text` | |
| `state` | `text` | `DRAFT` / `PUBLISHED`（`CHECK`） |
| `revision` | `bigint` 默认 0 | 改名、改结构、发布、撤回、删除、恢复、应用方案 +1；放置不加；`CHECK >= 0` |
| `published_at` | `timestamptz` 可空 | |
| `created_at`、`updated_at` | `timestamptz` | `updated_at` 含放置（列表排序用） |
| `deleted_at` | `timestamptz` 可空 | 软删除 |
| `deletion_generation` | `integer` 默认 0 | 删除代次（回收站，M5） |

索引：`albums_game_updated_idx (game_id, updated_at)`。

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

`test/integration/cells-constraint.test.ts` 证明：延迟后同事务换位通过；不延迟时换位的中间状态立即 23505；延迟后切回 `IMMEDIATE` 在保存点内报 23505；空格不冲突、同一件可在另一本册；复合外键拒绝与册位不一致的 `album_id`。

锁序（ADR-0026 §2）：件（`items.lockAlive`，按 id，`FOR SHARE`）→ 册行（多格写一律 `FOR UPDATE`）→ 格。
