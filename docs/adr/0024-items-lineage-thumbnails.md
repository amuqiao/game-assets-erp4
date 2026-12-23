# ADR-0024：件、来源与缩略图

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

用户：「产件的原料只有是产品的时候,才继承属性……只记录自己的属性,需要用的时候联表查询,所以需要记录来源产品」；「缩略图 很简单,默认用默认图填充」（原件是图用自己，否则沿来源找最近一张图）；「一件产品可以放入多册,但是在同册中,就不能放多个册位了」；界面导入后改为「只对声明可导入的产品开放」（需求 §9，2026-12-12，ADR-0042 §12）。

## 决定

组合件的角色绑定随件固定。复用原图不转移其生产证据。新组合对叶子的引用与其他来源引用一样阻止误删。

### 1. 件

- 字段：`id`、`game_id`、`product_id`、`attributes`（按产品声明类型）、`content`（原件引用）、`report?`、`grade`、`recommended`、`producer_job_id`、`created_at`、删除字段（ADR-0020）。
- 只由产件 Job 成功结果创建（经 `items` 服务的 `createItems(tx, …)`），或由导入接口创建（CLI 与测试可导入任意产品；工作台只对 `importable` 产品给入口，ADR-0042 §12）。
- 建件时（结果事务内）：校验属性类型与约束、媒体类型；判档；写来源关系；upsert 原件台账（ADR-0018）。`validate_content` 与 `measure_content` 在事务之前的步骤里执行：`MEASURED` 属性由服务端量出写入，客户端传了即拒（ADR-0023 §2、ADR-0042 §1）。

### 2. 来源

- `item_sources(item_id, role, position, source_item_id)`：主键 `(item_id, role, position)`；按角色有序，多件角色 `position` 从 0 起，单件角色存 0（接口里映射为 `null`）。`item_id` 外键指向本件（`ON DELETE CASCADE`）；`source_item_id` 不建外键，只存 id，来源已被永久清除即联表为空，摘要返回 `{ id, purged: true }`。
- 来源只记 id 与角色，不复制属性；需要来源属性时联表（档位条件路径、详情展示）。
- 来源被永久清除后，件上该来源标记「缺失」；凡引用已清除件的摘要都是 `ItemSummary { id, purged: true }`（ADR-0020）。
- 查询：来源链（最上游 → … → 本件）、派生件（谁用我作来源）、产出它的 Job（候选排名在该 Job 结果里）、用它作输入的 Job（经 `job_inputs`）；所在册位由 `albums` 提供（`GET /album-placements?item_id=`，`items` 不依赖 `albums`）。

### 3. 推荐

产件声明偏好时，排名前 `recommend` 件标记推荐；建件后不变。

### 4. 缩略图

- 读时计算、不存：原件媒体类型是图片 → 自身；否则沿来源链找最近一张图（如关卡用画作）；都没有 → 前端默认图。同层有多张图时按（层级、角色声明顺序、`position`）取第一张，结果稳定；原件媒体类型作为件上的列，便于递归查询过滤。
- 列表与详情返回 `thumbnail: { item_id, render_id? } | null`。普通件用 I6 读原件。[模型封面](0045-model-asset-lifecycle.md) 以用户选定的持久渲染记录为准，携带 `render_id` 时用 I13 取 PNG。来源候选和封面分别批量查询，封面不写入来源链。

### 5. 接口要点

`POST /items:search`（件的一切列表读取，含按 id 批量读 `id[]`、派生件 `source_item_id`、某 Job 产出 `producer_job_id`）、`POST /items:count`、`GET /items/{id}`（含直接来源与 `actions: { delete, play }`）、`/lineage`、`/content`、`/report`、`DELETE /items/{id}`、`POST /items:batch-delete`、`POST /items:export`（原件 ZIP；是 Job，经 Job 临时文件下载；属性表 CSV 由前端用 `items:search { id[] }` 生成并防注入，ADR-0010）、`POST /items:import`（multipart 要求 `metadata` 在前，上限按产品；工作台只对 `importable` 产品开放）。并排对比 2–4 件由前端用 `items:search { id[] }` 完成，不开专用接口。完整清单见 ADR-0040 §2.3。

### 6. 原型期清空

开发命令 `erp4 dev clear-items --game --product`：清空某游戏某产品的全部件（改属性后旧件成废数据，不写兼容），需二次确认；经开发端点 `POST /items:clear`（tag `dev`，仅 `ERP4_DEV_ENDPOINTS=true` 时注册，请求体带确认字段）。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 来源属性复制到件上 | 用户裁定只记来源、联表查询 |
| 缩略图预生成存储 | 需求「读时计算」，且来源图变化时要失效 |

## 后果

- 来源链查询用递归 CTE，深度上限 4 层用于条件，展示不限。
- 件列表分页稳定：排序末尾总追加 `id`（UUIDv7）作决胜键；按属性排序显式 `NULLS LAST`（缺值排最后）；按标题排序只在给定 `product_id` 时允许（各产品标题属性名不同）。

## 依据

- 需求基线 §2.4、§4.1 #3、#31；ERP3 items README。
