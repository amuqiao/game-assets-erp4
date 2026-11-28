# ADR-0026：槽位册、自动分配、曲线与导出

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

用户对册的裁定（需求 §2.11、§4.1 #11–#17）：多本、可复制、改册位数、册位要求「产品 × 数量」可组合、填满才能发布、没有版本只有草稿与发布、一件可入多册但同册只占一格、册只记顺序不记位置。自动分配：「分配算子和槽位完全解耦……只有在点击使用分配算子的时候才执行 job 帮忙填充」「先预览，确认后写入」「自动分配只是一份方案,执行后就是 job 的结果……如果册子改了,如果应用失败也是正常的」。本轮裁定曲线「只负责自动填充……是否打标这些可以不做」，导出拒绝「一次列出全部问题」（需求 §9）。

## 决定

### 1. 模型

- 册：`id`、`name`、`state: DRAFT | PUBLISHED`、`revision`、删除字段。
- 册位：有序（位置由顺序推出，不存）；`{ id, name, requirements: [{ product_id, count }] }`；要求无序，按默认规则（产品 id、再要求顺序）展开成格。
- 格：`{ id, slot_id, product_id, item_id | null }`；一格一件。
- 册位状态（空 / 部分 / 满，红 / 黄 / 绿）、填充计数、进度由前端按已返回的全部格分组算出，不进接口、不设枚举（ADR-0041 §3：由已取数据推导的展示）。
- 读取分两块：册头 `GET /albums/{album_id}` 只含名称、状态、册位结构与不依赖格填充的 `actions`，带 `ETag`；`GET /albums/{album_id}/cells` 一次返回全部格（≤5000，分页豁免）与依赖格填充的业务判定 `actions.publish`、`actions.export`（不挂 `ETag`，ADR-0009）。册位的格数由 `requirements[].count` 求和，不另给字段。

### 2. 规则

- 同册一件只占一格；件须在库且是该格要求的产品（放置事务调用 `items.lockAlive`，与删件互斥，ADR-0012）；并发放置一胜一败。
- 多格修改原子，带期望值（`:set-cells`，ADR-0009）。
- 只有填满的草稿（至少一格且每格有件）能发布；发布后只读，改前先撤回。
- 复制：结构和件都复制成新草稿。
- 改结构 `:set-slots`（`If-Match`，体 `{ slots: [{ id?, name, requirements }] }`，数组顺序即位置）：带 `id` 的册位保留其 id、格 id 与件，要求缩小时按展开顺序移除多余格，增大时追加新格；不带 `id` 的是新册位、生成新格；缺席的已有册位连同其格移除。预检用同一端点 `:set-slots?validate_only=true`（同体，`If-Match` 可选，ADR-0008 §4）返回 `200 { ok: true, removed: [{ slot_id, cell_id, item: ItemSummary }] }` 列出将被移出的件——缩小时丢哪些格是业务规则，前端不复刻；每本最多 1000 册位、5000 格。
- 修订号：改名、改结构、发布、撤回、删除、恢复、应用方案加 1；放置不加。
- 候选：某格的候选 = 该产品、不在本册的在库件，推荐优先再最新，可按档位与属性筛：`POST /albums/{album_id}/candidates:search`（请求体同 `items:search` 的筛选与排序），由 `albums` 调 `items` 服务并传入本册已放件作排除集；`items` 不认识册。

### 3. 自动分配（对象动作 Job）

- `POST /albums/{album_id}:allocate`（`If-Match`）→ 202 + Job；参数 `{ allocator?, mode: EMPTY_ONLY | ALL }`，`allocator` 默认来自游戏声明，平台自带「推荐优先」。先检查用 `:allocate?validate_only=true`（`200 { ok: true }`，不产生 Job、不要幂等键）。
- 分配算子是游戏声明的纯函数：输入册结构、各格当前件、候选件（含属性与档位），输出每格分配的件与留空原因。
- **方案 = Job 结果**：不写册，不设方案资源。分配 Job 类型的 `result_schema`：

```text
{
  album_revision: int64,                 // 执行时读到的册修订号
  mode: EMPTY_ONLY | ALL,
  allocator: string,                     // 实际使用的分配算子 id
  assignments: [{
    cell_id: string,
    from_item_id: string | null,         // 执行时格内的件（apply-plan 逐格核对用）
    item_id: string | null,              // 分配的件；null = 留空
    empty_reason: { code, message } | null   // 留空原因，业务判定文案（ADR-0041 准入第 3 条例外）
  }]
}
```

  只列算子会改动的格；`EMPTY_ONLY` 下已有件的格不出现。`from_item_id` 是 apply-plan 判定 `CELL_ITEM_CHANGED` 的依据，必须随结果冻结。
- 方案预览由前端组装，不设读方案接口：`GET /jobs/{job_id}` 取 `result` 与 `state`；`GET /albums/{album_id}/cells` 取格与当前件；`POST /items:search { id[] }` 按 `assignments[].item_id` 分批（每批 ≤200，上限 5000 格即 25 批）取 `ItemSummary`，以「幽灵件」叠在格上。找回最近一份方案用 `GET /jobs?target_kind=ALBUM&target_id=&target_action=allocate&state=SUCCEEDED&sort=-created_at&page_size=1`。
- `POST /albums/{album_id}:apply-plan`（`If-Match` + `job_id`）：同一事务内校验 Job 是本册的成功分配 Job（否则 409 `ALLOCATION_PLAN_NOT_READY`）、册仍是草稿、修订号未变，且逐格校验：格内件仍是 `from_item_id`（`CELL_ITEM_CHANGED`）、格仍存在（`CELL_NOT_FOUND`）、分配的件仍在库（`ITEM_DELETED`）、未被放进本册其他格（`ITEM_ALREADY_IN_ALBUM`）；任一不过整份作废（409 `ALLOCATION_PLAN_STALE`，`conflicts[]` 带原因码）；通过则原子写入。
- 「方案还能否应用」不设 `actions.apply`：前端带 `validate_only=true` 调 `:apply-plan`（`200 { ok: true }` 或同一 409，不写库），或直接应用得 409 `conflicts[]`；册变了就提示重算。
- `ALL` 模式换下的件只离开本册；未分配的格保留原件。同一本册同时只算一份方案（队列按册分区）。
- 前端：方案以「幽灵件」叠在格上预览，整份应用或放弃（放弃只在前端）。

### 4. 难度曲线

- 曲线是游戏代码：`{ product, initial: Row[], cycle: Row[] }`，册里该产品第 k 个条目对应第 k 行，超出 `initial` 按 `cycle` 循环；`Row = { key, match: 档位 | 属性等值, ranges? }`。曲线不单独登记（`defineGame` 没有 `curves`），而是作为分配算子与导出器的参数；按档位匹配时引用的档位须在 `default_grades` 中（ADR-0023）。
- SDK 提供曲线纯函数：行匹配（第 k 个条目对应哪一行）与达标判定，分配算子与游戏导出器共用同一实现；另提供「曲线分配」辅助：按行匹配、达标优先、再推荐、再最新，不重复用件，缺货留空并写明缺什么。
- **只服务自动分配**：不做格旁达标标签、册位地图角标、整册走势图。

### 5. 导出

- 只限已发布的册。
- 通用格式：清单 + 原件的 ZIP（册名、修订号、发布时间、按顺序的册位 → 格 → 件：产品、属性、档位、摘要、媒体类型、文件名）；同一快照字节相同；上限 512 MB。
- 游戏导出器：游戏声明 `{ format, title, export(snapshot) → { files } | { problems: [{ slot_index?, cell_id?, code, message }] } }`，纯函数、确定，收集全部问题再返回（不在第一个问题处抛出）；快照含原件与**直接**来源件的字节，各附 `sha256`。
- 导出是 Job（`POST /albums/{album_id}:export` → 202，参数 `format`）：受理时冻结册修订号，执行时修订号不一致或册已不是已发布 → FAILED `ALBUM_CHANGED`（不可重试：重试沿用冻结的修订号必然再失败，前端引导重新导出）；成功时 `result.files[]`，经 `GET /jobs/{job_id}/files/{name}` 下载（24 小时后删除，ADR-0018）；导出器拒绝时 Job 为 FAILED，`failure.code = ALBUM_EXPORT_REJECTED`（不可重试），`failure.problems[]` 列出**全部问题**，册编辑页按问题定位到格。
- 交付只做下载 ZIP。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 册版本快照 | 用户维持「没有版本」 |
| 分配直接写册 | 用户裁定先预览后写入 |
| 曲线评估视图 | 用户本轮裁定不做 |
| 导出同步返回 | 大册打包耗时，Job 可看进度与失败原因 |

## 后果

- 册编辑页有两条写路径（改册头、改格）与一条方案路径，语义清楚。
- 改结构前预检与应用方案前检查复用正式端点的 `validate_only`，不另设检查端点（ADR-0008 §4）。
- 方案预览是前端组合三次读取，分配 Job 的 `result_schema` 即方案合同，改它按 ADR-0040 门槛走。

## 依据

- 需求基线 §2.11–§2.13、§4.1、§9；ERP3 album README、ADR-0025。
