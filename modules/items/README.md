# @erp4/mod-items

件、原件、来源、档位（细节层）。规则与理由以 [ADR-0012](../../docs/adr/0012-module-map.md)、[ADR-0023](../../docs/adr/0023-products-attributes-grades.md)、[ADR-0024](../../docs/adr/0024-items-lineage-thumbnails.md) 与 [ADR-0040](../../docs/adr/0040-api-inventory.md) §1.3、§2.3 为准。

> 状态：M2 第 1 步（合同先行）。路由与 schema 已声明，处理函数一律返回 501 `NOT_IMPLEMENTED`；表、用例、服务在 M2 第 2 步。

## 入口

| 子路径 | 内容 | 谁能用 |
| --- | --- | --- |
| `@erp4/mod-items` | 共享 schema：`ItemSummary`、`ItemRow`、`ItemQuery`（及 `itemFilters`）、`Condition`、`AttributeValue`、`SortOrder` | host、其他模块（Job 产出、册格候选等复用同一组件） |
| `@erp4/mod-items/module` | `itemsModule`（`depends: []`） | 只有 host |

## 接口

| # | 路径 | 说明 |
| --- | --- | --- |
| I2 | `POST /api/games/{game_id}/items:search` | `ItemQuery` → `Page<ItemRow>`（只读 POST） |
| I3 | `POST /api/games/{game_id}/items:count` | `ItemCountQuery`（筛选 + `group_by`）→ `ItemCounts` |
| I4 | `GET /api/games/{game_id}/items/{item_id}` | `Item` |
| I5 | `GET /api/games/{game_id}/items/{item_id}/lineage` | `ItemLineage` |
| I6 | `GET /api/games/{game_id}/items/{item_id}/content` | 字节流（`*/*`），`If-None-Match` → `304` |
| I7 | `GET /api/games/{game_id}/items/{item_id}/report` | 字节流；`application/vnd.erp4.report+json` 时为 `ReportDocument` |
| I11 | `POST /api/games/{game_id}/items:import` | `multipart/form-data`（`metadata` + `content` + 可选 `report`）→ `201` / `200` + `Item` |
| L2 | `GET /api/games/{game_id}/grade-ladders/{product_id}` | `GradeLadder` |

schema 约定：`ItemSummary` 按 `purged` 判别，永久清除的件只剩 `id`；`Condition` 按 `op` 判别（`EXISTS` 无 `value`，`EQ` / `CONTAINS` 标量，`IN` / `NOT_IN` 非空数组，`RANGE` / `LENGTH` 为 `{ min?, max? }`，至少给一个）；`ItemQuery.sort` 是枚举数组，同一字段只能出现一次。

## 测试

- `apps/server/test/http/api.test.ts`：路由已注册、请求按 schema 校验、处理函数返回 501（第 2 步实现时改为真实断言）。
