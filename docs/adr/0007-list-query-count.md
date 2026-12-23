# ADR-0007：列表、查询、计数与分页

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

ERP3 自造了一套列表协议（kernel 约 1.3k 行 + 前端约 2.5k 行）：令牌分页只能往后翻，antd `Table` 只能关掉分页、自写「上一页」；`count_by` 支持复合维度、只能首页用；`where` 是 JSON 文本；`none` 字面量表示空。相当于为一个前端造了小型 OData。

难点是真实存在的：件的属性由游戏在运行时声明（Pixel Bus 关卡有 `cars`、`columns`，卡牌有 `rarity`），素材库与册的候选要按属性条件筛选，静态 GET 参数表达不了。

## 决定

### 1. 普通列表（字段固定的资源）

```http
GET /api/games/{game_id}/jobs?page=1&page_size=50&sort=-created_at&sort=state&state=FAILED&state=CANCELED&created_at_from=…
```

- `page` 从 1 起；`page_size` 1–200，默认 50；`sort` 是枚举数组，用重复参数传，先出现的优先；每个可排序字段的升序与 `-` 降序各是一个枚举值（ADR-0006）。
- 筛选参数就是字段：多值重复参数、范围用 `<字段>_from` / `<字段>_to`（闭开区间），布尔、整数、日期按真实类型声明。
- 搜索用 `q`（名称包含或短码后缀）；没有搜索能力的资源不提供 `q`。
- 只接受资源自身字段或中性引用（如 `input_ref_*`）作筛选参数，不接受页面概念（ADR-0041 §4 第 2 条）。
- 注册数据列表（产品、Job 类型、预设、分配算子、导出器、试玩器、错误码）不接受筛选、`q` 与 `sort`，按声明顺序返回，前端一页取全后本地筛选（ADR-0040 §1.2）。
- 响应：

```json
{ "items": [ … ], "total": 1234, "page": 1, "page_size": 50 }
```

前端适配：`{ current, pageSize }` ↔ `{ page, page_size }`，`total` 原样给表格。

### 2. 按游戏属性查询（`:search`）

```http
POST /api/games/{game_id}/items:search
{
  "product_id": "level",
  "grade": ["hard"],
  "recommended": true,
  "conditions": [
    { "attribute": "cars", "op": "RANGE", "value": { "min": 8, "max": 12 } },
    { "attribute": "role", "op": "IN", "value": ["TEACH", "REST"] }
  ],
  "q": "入门",
  "page": 1, "page_size": 50, "sort": ["-created_at"],
  "sort_attribute": { "attribute": "cars", "order": "ASC" }
}
```

- 只有属性由游戏声明的资源提供 `:search`：件 `POST /items:search`（件的一切列表读取都走它，不设 `GET /items`）；册格候选 `POST /albums/{album_id}/candidates:search`（请求体同 `items:search` 的筛选与排序，由 `albums` 调 `items` 服务并排除本册已放的件，`items` 不认识册）。其余资源一律用 GET。
- `conditions` 是**条件结构**：`op` 固定枚举 `EXISTS / EQ / IN / NOT_IN / RANGE / CONTAINS / LENGTH`，`value` 按 `op` 判别联合；组内为「且」。**与档位阶梯的约束是同一个 zod schema**（ADR-0023），前端同一个条件构建器。
- 属性是所选产品的属性，或经来源角色的路径（如 `lead.rarity`，≤4 层，不经多件角色），与档位阶梯同一校验；有 `conditions`、`grade` 或 `sort_attribute` 时必须给且只给一个 `product_id`。服务端按产品声明校验属性名、类型与值，非法返回 422 `VALIDATION_FAILED` 与字段级错误。
- 排序：`sort: string[]`，元素取固定枚举（`created_at`、`recommended`、`title`、`grade` 及其 `-` 形式；`title`、`grade` 须给一个 `product_id`；`grade` 按该产品阶梯里的位置排，`-grade` 高档在前，未分档与待分档总在最后，用户裁定 2026-12-04）；按属性排序用 `sort_attribute: { attribute, order: ASC | DESC }`（该产品的标量属性，非 `LIST`；缺值排最后），`sort` 作次序（用户裁定支持按属性排序，需求 §9）。
- 不接受字符串表达式、不接受任意 JSON。

### 3. 计数

- 默认用列表的 `total`。
- 需要按维度分组时：`POST /items:count`，请求体与 `:search` 相同的筛选结构加 `group_by`，`group_by` 是固定枚举（`PRODUCT / GRADE`），不接受属性名；响应 `{ "groups": [{ "key": "hard", "count": 12 }], "total": 40 }`；`key` 一律是字符串。
- 计数应用除被分组维度外的全部筛选（产品页签计数不受所选产品影响，档位计数受属性条件影响）。
- 其他资源若需分组计数，按同一形状在该资源下加 `:count`，`group_by` 同样固定枚举，先写进接口清单。

### 4. 按 id 批量读

`POST /items:search { "id": ["…", "…"] }`（最多 200 个），与其他筛选同一请求体；不单独开接口。其他资源按 id 读单个用单对象 GET，列表不再接受 `id[]`（ADR-0040 第三轮精简），注册数据前端已缓存全量。

### 5. 规模假设

单用户、件在十万级以内；`total` 用精确计数。超过规模时再引入估算计数，先改本 ADR。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 游标 / 令牌分页 | 表格组件要页码与总数；ERP3 的教训 |
| 按产品生成静态路由与参数 | OpenAPI 随游戏膨胀；通用页面本来就拿不到每个产品的静态类型 |
| `filter` 字符串表达式（AIP-160、OData） | 需要解析器与前端拼接，回到自定查询语言 |
| GraphQL | 为一个前端引入第二套接口范式 |

## 后果

- 前端列表只需一个分页适配函数；条件构建器与档位编辑器复用。
- `:search` 是唯一的查询偏差，范围限定在属性由游戏声明的资源（件与册格候选）。

## 依据

- ERP3：`packages/kernel/src/list-query.ts`（863 行）、`apps/board/src/data/list/page-trail.ts`、ADR-0031 ④。
- antd Table 分页约定（`current` / `pageSize` / `total`）。
