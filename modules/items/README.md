# @erp4/mod-items

件、原件、来源、档位（细节层）。规则与理由以 [ADR-0012](../../docs/adr/0012-module-map.md)、[ADR-0018](../../docs/adr/0018-files-and-storage.md)、[ADR-0023](../../docs/adr/0023-products-attributes-grades.md)、[ADR-0024](../../docs/adr/0024-items-lineage-thumbnails.md) 与 [ADR-0040](../../docs/adr/0040-api-inventory.md) §1.3、§2.3 为准。

**烘焙件交付**　导入时将游戏定义的交付参数写入渲染记录。按选件读取 `snapshotItems` 时返回对应原件的 `bake_output`，同一原件的凭据冲突会阻止交付。历史来源的归属检查见迁移 `0032_product_bake_output.sql`。

> 状态：M5 完成（2026-11-30）。I2–I11、L1–L5、D1 全部实现。M2：表、用例、服务与 I2–I7、I11、L2。M5：件删除 I8 / I9 与回收站种类 `ITEM`（2B，见下「回收站种类」）；档位阶梯编辑 L1、L3–L5、墓碑与配置检查器 `GRADE_LADDER_INVALID`（2C；阶梯表的 `RUNTIME` / `code_digest` / `invalid` / `updated_at` 与 `items.grade_tombstones`，迁移 `0012_grade_ladders_runtime.sql`；判档一条语句、关 JIT，十万件 L3 / L5 达标）；服务方法 `countStock`（2A：`application/stock.ts` 判定、`infrastructure/stock-query.ts` 一条语句读件数与 PENDING）；I10（`items:export`：`items.export` Job，见下「Job 类型」）、D1（`erp4 dev clear-items`）与原件回收的维护 Job `items.reclaim_blobs`（2E，系统定时由 api 启动同步）。M3 第 2 步实现了给 `albums` 的四个服务方法（`searchCandidates`、`selectCandidates`、`snapshotItems`、`directSources`，`test/integration/candidates.test.ts`）。

## 音频矩阵与选型

V5、V6 的 `/audio-workspace` 保存游戏的设计方向、按用途关联的候选、共享收藏、混搭组合和试听意见。源文件分别在 [严格输入](contract/audio-workspace.ts)、[用例](application/audio-workspace.ts)、[仓储](infrastructure/audio-workspace-store.ts)。GET 从当前游戏声明返回设计与激活摘要，依正式音频产品的册位条件实时求可选件。

PUT 同时核对合同激活摘要和 `If-Match`，锁产品、候选件、编辑行后一次写入资料与引用表。已关联候选允许待加工，组合只接收用途准确且符合当前交付规格的件。无变化提交不增加修订。候选被工作台持有期间不能移到回收站，删除候选关联会在同一事务释放引用。正式册仍负责选件发布与导出。

验证使用 `test/unit/audio-workspace.test.ts`、`test/http/audio-workspace.test.ts` 与 `test/integration/audio-workspace.test.ts`，分别覆盖关系和资格、请求与并发头、实际事务回滚及引用保护。迁移 `0035_modern_quicksilver.sql` 新建编辑行和引用表，游戏清除按既有生命周期一并清除本游戏工作台。

## 模型渲染记录与预设

I10 省略 `model_export` 沿用原件 ZIP。选图和交接见 [model-export.ts](application/model-export.ts) 与 [ADR-0047](../../docs/adr/0047-on-demand-export.md)。工作台、CLI 和 Job 在受理与执行时使用同一套选择校验。执行入口在短事务内读取原件或渲染引用，事务结束后再读取对象、打包和写出。

M14 的 I12–I17 由 [模型接口](interface/model-render-routes.ts) 提供。生产通过 ItemsService.saveRender 登记不可变图及实际参数，ItemsService.rendersByIds 按游戏查询指定记录。封面引用携带 item_id 与 render_id，消费者使用渲染下载接口。

[离线烘焙](application/import-bake.ts)接收固定工序的 PNG 和收据，导入步骤见 [CLI](../../apps/cli/README.md#登记离线烘焙图)。普通配方只供相机任务和共享预设使用。离线记录用独立编号，工序、源码摘要、镜像和输出摘要相同的请求在模型写锁内去重。可选原图件编号仅用于核对登记时的来源，不能据此阻止原件回收或伪造生产任务。模型持有图片，可独立预览、设封面和导出。回归用例在 [模型集成测试](../../apps/server/test/integration/pixel-bus-models.test.ts)。

渲染图片参与原件账本的持有检查。模型软删除仍保留渲染记录，最终清除和开发清库先收集附属图摘要再删除，待全部模型及普通件都不持有才计入回收。预设在游戏内按 ETag 整体替换，修改不会改变历史结果。定向验证运行 `pnpm exec vitest run modules/items/test/unit/model-renders.test.ts` 以及 `pnpm exec vitest run --project integration modules/items/test/integration/model-renders.test.ts`。

## 入口

| 子路径 | 内容 | 谁能用 |
| --- | --- | --- |
| `@erp4/mod-items` | 共享 schema（`ItemSummary`、`ItemRow`、`ItemQuery`、`CandidateQuery`、`itemFilters`、`Condition`、`AttributeValue`、`SortOrder`）；服务接口 `ItemsService` 与它的类型（`CreateItemsInput`、`NewItem`、`ItemSourceInput`、`AliveItem`、`GradeLadderSnapshot`、`FrozenGrade`、`MatchGradeInput`、`GradeMatch`、`LadderSyncReport`、`CandidateSelection`、`CandidateFacts`、`SnapshotItem`、`DirectSource`） | host、其他模块 |
| `@erp4/mod-items/module` | `itemsModule`（`depends: ["games", "jobs", "images"]`，设置 `ERP4_ITEMS_IMPORT_MAX_BYTES`：没声明 `media.max_bytes` 的产品的原件上限与导入报告上限，默认 32 MiB）；`itemsParts`（同一套装配，供测试） | 只有 host 与本模块测试 |
| `@erp4/mod-items/tables` | `items` schema 的表 | 只有迁移 |

依赖 `games`：已离开代码的产品，其件仍要显示标题、按属性类型读取，声明取自 `GamesService.deactivatedProducts`（最后一次同步的声明）。依赖 `images`：导入件时钉住报告（`IMAGES` 块）引用的证据，找不到 → 422 `ITEM_REPORT_INVALID`；永久清除与开发期清库在同一事务里解钉（ADR-0018 §4）。

## 服务（`ItemsService`，host 注入给依赖 `items` 的模块）

| 方法 | 用途 |
| --- | --- |
| `createItems(tx, input)` | 产件结果事务内建件，返回件 id（按输入顺序）。锁序固定：阶梯行 `FOR SHARE` → 插入件与来源 → 台账置空 `unreferenced_since`；档位从锁住的阶梯行读规则；来源件不再加锁（受理时已锁）。错误：`PRODUCT_NOT_FOUND` / `PRODUCT_DEACTIVATED`、`ITEM_ATTRIBUTE_INVALID`、`MEDIA_TYPE_NOT_ALLOWED`、`VALIDATION_FAILED`（来源，指针 `/items/<i>/sources/<j>/…`）、`ITEM_CONTENT_MISSING`（台账行已被回收：重跑步骤） |
| `contentMaxBytes(game_id, product_id)` | 产品原件上限：声明的 `media.max_bytes`，否则设置值；导入与产件同一值（ADR-0042 §7） |
| `registerBlob(tx, { sha256, size_bytes })` | 步骤在独立小事务里登记台账并提交，之后再写对象：新行 `unreferenced_since = now()`，无引用的行刷新时间，有引用的行保持空 |
| `putBlob(bytes, media_type)` | 登记之后写对象（已存在则不写，幂等） |
| `facts(tx, game_id, ids)` | 按输入顺序返回存在的件（含已删除）的产品、属性与原件引用，不加锁；不存在、已清除或格式不对的 id 不返回（受理校验引用、读输入件用） |
| `readBlob(file)` | 读原件字节，对象不在时为 `null`；不校验摘要（调用方校验） |
| `lockAlive(tx, game_id, ids)` | `SELECT … FOR SHARE`（按 id 排序），返回在库（未删）的件 `{ id, product_id }`；不在的不返回 |
| `gradeLadderSnapshot(tx, game_id, product_id)` | 当前生效规则（不加锁），供受理时冻结进 Job 依据；纯 JSON |
| `matchGrade(tx, { snapshot, target_grade, item_ids })` | 用冻结快照判定一批件是否命中目标档位，与判档同一编译器（`SELECT id, (CASE …) = target`） |
| `summaries(tx, game_id, ids)` | 按输入顺序的 `ItemSummary`，已清除的为 `{ id, purged: true }` |
| `searchCandidates(tx, game_id, query, exclude)` | 册格候选（A19）：`CandidateQuery`（必填 `product_id`），只含在库件，排除 `exclude`（本册已放的件，由 `albums` 传入，`items` 不认识册）；分页与 `total` 按排除后计算；带 `id` 也不返回已删除的件；问题同 `items:search` |
| `selectCandidates(tx, game_id, selectors, exclude)` | 分配候选（ADR-0026 §3）：每个选择器 `{ product_id, grade?, conditions, limit }` 按输入顺序返回前 `limit` 件在库件（推荐优先、再最新、再 id 降序），条件经同一编译器在 SQL 里先匹配后限量；未知产品 `PRODUCT_NOT_FOUND`，条件不合产品 `VALIDATION_FAILED`（指针 `/selectors/<i>/conditions/…`） |
| `snapshotItems(tx, game_id, ids)` | 导出快照读件（含已删除）：标题、档位、推荐、属性、原件引用；按输入顺序，未知 id 略去 |
| `directSources(tx, game_id, ids)` | 直接来源关系（一层）：`{ item_id, role, position, source_item_id }`，按输入的件顺序、角色、序号排；单件角色的 `position` 为 null |
| `syncGradeLadders(tx, { regrade })` | 启动任务：给每个声明的产品补齐阶梯行；`regrade: true`（只有 api）时逐行 `FOR UPDATE`，代码默认的摘要不同才写新快照并单条 `UPDATE … CASE` 重判该产品全部件（含已删除）；按 `(game, product)` 顺序加锁 |

## 接口

| # | 路径 | 说明 |
| --- | --- | --- |
| I2 | `POST /api/games/{game_id}/items:search` | `ItemQuery` → `Page<ItemRow>`；不带 `id[]` 时排除已删件，带 `id[]` 时含已删件；默认排序 `-created_at`，末尾追加 `id` 决胜（方向随 `created_at`）；按属性排序 `NULLS LAST`（缺值与类型不符的值排最后），ENUM 按声明顺序；按标题排序须给 `product_id`；`q` 匹配标题属性（不分大小写，`%`、`_` 按字面）或 ≥6 位十六进制的 id 后缀 |
| I3 | `POST /api/games/{game_id}/items:count` | `group_by = PRODUCT` 忽略 `product_id`、不得带 `conditions` / `grade`；`GRADE` 须给 `product_id`，忽略 `grade`；`total` 为各组之和 |
| I4 | `GET /api/games/{game_id}/items/{item_id}` | `Item`；直接来源按角色声明顺序与 `position` 排；已清除的来源为 `{ id, purged: true }` 且 `missing = true` |
| I5 | `GET /api/games/{game_id}/items/{item_id}/lineage` | 递归 CTE，不限层数；单件角色 `position` 为 `null` |
| I6 / I7 | `…/content`、`…/report` | 经对象存储流式转发；`ETag: "<sha256>"`、`Cache-Control: private, max-age=31536000, immutable`、`Content-Disposition`（「件-<名称>-<短码>.<扩展名>」，报告名带「-报告」，GLB 使用 `.glb`，未知媒体类型扩展名为 `bin`）；`If-None-Match`（弱比较，`*` 亦可）命中 → `304`；对象不在 → `404 ITEM_CONTENT_MISSING`；无报告 → `404 ITEM_HAS_NO_REPORT` |
| I11 | `POST /api/games/{game_id}/items:import` | `multipart/form-data`：`metadata`（JSON 字段）、`content`、可选 `report`（文件部分，部分的 `Content-Type` 即媒体类型）。顺序：登记台账（独立事务）→ 写对象 → 建件事务（导入键 advisory lock → 同键同内容 `200`、异内容 `409 IMPORT_KEY_CONFLICT` → 阶梯行 `FOR SHARE` → 来源件 `FOR SHARE` → 建件）；`metadata` 须在文件之前（否则 `400 INVALID_REQUEST`，指针 `/metadata`，不读剩下的请求体并关连接）；原件上限按产品 `media.max_bytes`，缺省与报告上限为设置值，超过 `413`；`MEASURED` 属性不能传（`422 ITEM_ATTRIBUTE_INVALID`，`NOT_ALLOWED`），声明了 `measure_content` 的产品由服务端量出写入，量出值不合约束 `422 ITEM_CONTENT_INVALID`；没有 `measure_content` 却有必填 `MEASURED` 属性的产品不能导入（只由产件给出）；导入键比对只比给出的属性、来源与文件，不比量出值；`validate_content` 在登记前执行；记操作记录 `ITEM_IMPORT`（ADR-0042 §1、§7） |
| L2 | `GET /api/games/{game_id}/grade-ladders/{product_id}` | `GradeLadder` + `ETag`（修订号、代码默认摘要与规则摘要）；无规则 `source = NONE`；`tombstones = []`、`updated_at = null`（运行时保存在 M5） |
| I8 | `DELETE /api/games/{game_id}/items/{item_id}` | 件行 `FOR UPDATE` → 不存在 404、已删 `ITEM_DELETED` → 持有者（本模块的未删派生件 + 平台 `references.holders`：未删的册、未完成 Job 的原料）→ 有则 409 `ITEM_HAS_HOLDERS` + `holders[]`（每个持有者一次，派生件在前）→ `deleted_at = now()`、代次 +1、`ITEM_DELETE`（M5 2B，`application/delete-items.ts`） |
| I9 | `POST /api/games/{game_id}/items:batch-delete` | 一个事务：先按 id 一次 `FOR UPDATE` 锁全本批件，再按本批内的来源关系排成「产物在前」（同级保持请求顺序），每项一个保存点，207 按请求顺序；每项同 I8 |

`actions`：`delete` 与删除同一判定（`heldIds`：未删派生件 + `references.holders`，每页每检查器一次查询）与已删。`play` 看游戏是否有声明该产品、用途含 `PLAY` 的试玩器。

## 回收站种类 `ITEM`（M5 2B，`interface/trash-kind.ts` → `application/trash-items.ts`，SQL 在 `infrastructure/trash-store.ts`）

| 成员 | 说明 |
| --- | --- |
| `list` | 已删件按 `deleted_at`（同时刻按 id，同向）取前 `limit` 条与总数；`q` 同 `items:search`（标题属性或 ≥6 位 id 后缀）；`actions.restore` 声明了 `required_on_restore` 的来源角色里有已清除的来源 → `TRASH_SOURCE_PURGED`，直接来源有在回收站的 → `TRASH_SOURCE_MISSING`，`actions.purge` 有持有者 → `ITEM_HAS_HOLDERS` |
| `order` | 锁序 阶梯行 → 件 → 册行 → 格：清除先读本批件与其全部后代（递归，含已删）所在产品，按 `(game_id, product_id)` 对阶梯行 `FOR SHARE`（再读一次后代，有新产品再补锁，直到不变），再按 id `FOR UPDATE` 本批件；恢复只锁件。恢复「来源在前」，清除「产物在前」 |
| `restore` | 不存在 404 → 不在回收站 `TRASH_NOT_DELETED` → 代次不符 `TRASH_GENERATION_MISMATCH` → `required_on_restore` 角色的来源已清除 `TRASH_SOURCE_PURGED`（ADR-0042 §3）→ 直接来源在回收站（行在且已删）`TRASH_SOURCE_MISSING`（已清除的来源不挡）→ `deleted_at = NULL`（代次不变）、`ITEM_RESTORE` |
| `purge` | 同上三项判定 → 持有者 `ITEM_HAS_HOLDERS` + `holders[]` → 删行（自己的来源链接随之删除，指向它的链接保留，读出 `{ id, purged: true }`）→ 同事务按各自阶梯重判它的全部后代（条件可经来源路径读它的属性）→ 原件与报告若已无任何件行引用，台账记 `unreferenced_since = now()` → `ITEM_PURGE`（前快照含属性） |

## 表（迁移 `migrations/sql/0003_items.sql`、`0004_items_fillfactor.sql`）

### `items.items`

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `uuid` PK | UUIDv7，应用生成 |
| `game_id`、`product_id` | `text` | 跨模块只存 id |
| `attributes` | `jsonb` | 按声明类型；可选属性缺值时不写键（不存 JSON `null`）；`CHECK jsonb_typeof = 'object'` |
| `content_sha256`、`content_size_bytes`、`media_type` | `text`、`bigint`、`text` | 原件引用；`media_type` 是原件媒体类型的列（缩略图递归按它过滤） |
| `report_sha256`、`report_size_bytes`、`report_media_type` | 可空 | 三者同空同有（`CHECK`） |
| `grade` | `text` | 档位 id 或保留值 `UNGRADED` / `PENDING` |
| `recommended` | `boolean` | 建件后不变 |
| `producer_job_id` | `uuid` 可空 | 只用于来源链与件详情；Job 产出只认 `jobs.job_outputs` |
| `import_key` | `text` 可空 | 导入业务键，`(game_id, import_key)` 唯一 |
| `created_at` | `timestamptz` | 建件事务时间 |
| `deleted_at`、`deletion_generation` | | 软删除（ADR-0020，M5） |

索引：`(game_id, product_id, created_at)`、`(game_id, created_at, id)`、`attributes` GIN（`jsonb_path_ops`：条件只用 `@>`，`EQ / IN` 编译为它）、`content_sha256`；稀疏列用部分索引（无值的行不进索引，重判与导入少写索引）：`producer_job_id`、`report_sha256`、唯一 `(game_id, import_key)`。`grade` 刻意不进任何索引、表 `fillfactor = 50`（手写迁移 0004）：重判的 `UPDATE` 走堆内更新（HOT），不重写索引项，十万件重判从约 2.5 秒降到约 1.5 秒（本机单跑）；按档位筛选与计数走 `(game_id, product_id, created_at)` 后在行上过滤，十万级以内可接受。

### `items.item_sources`

主键 `(item_id, role, position)`；`position ≥ 0`，单件角色存 0；`item_id` → `items.items`（`ON DELETE CASCADE`）；`source_item_id` 不建外键（清除后摘要为 `{ id, purged: true }`）；索引 `source_item_id`（派生件、持有者）。

### `items.blobs`（原件台账）

`sha256` PK（不含媒体类型，`CHECK` 64 位小写十六进制）、`size_bytes`、`unreferenced_since`（有引用为空）；部分索引 `unreferenced_since IS NOT NULL`。回收：`FOR UPDATE SKIP LOCKED` 锁过期行 → 删对象 → 删行 → 提交（`application/reclaim-blobs.ts`），由维护 Job `items.reclaim_blobs` 每批 500 行一个事务地调用。

## Job 类型与系统定时（M5 2E，`interface/jobs.ts`）

| 类型 | 说明 |
| --- | --- |
| `items.export`（`PUBLIC`、`PLAIN`、叶子、`files: true`，队列 `items.export` `workerConcurrency: 1`） | I10。受理：同一幂等键先重放；端点的预检与类型受理钩子同一判定（`checkExportIds`），每个不是本游戏未删件的 id 一条 `REF_NOT_FOUND`（I10 指针 `/item_ids/<i>`，经 `POST /jobs` 为 `/params/item_ids/<i>`）。执行：读行 → 按存储大小判 512 MB（`ITEM_EXPORT_TOO_LARGE`，读字节之前）→ 每个不同原件读一次并核对摘要（`ITEM_CONTENT_MISSING`，列出全部；受理后被清除的件同此）→ 条目名 `<item_id>.<扩展名>` 按文件约定校验（`EXPORT_OUTPUT_INVALID`）→ 平台 ZIP 线程池打包（确定性：同一组件不论顺序字节相同）→ 临时文件 `items.zip`，结果 `{ item_count }` |
| `items.reclaim_blobs`（`INTERNAL`，`jobs.default`） | 参数 `retention_days`；截止 = 受理时刻 − 天数（重跑同一截止）；每批 500 行一个事务，直到某批不满。系统定时 `RECLAIM_SCHEDULE`：平台级、每日 03:30、`retention_days: 30`，由 api 启动同步（M5 第 3 步） |

D1（`application/clear-items.ts`，SQL 在 `infrastructure/clear-store.ts`）：`confirm` 必须等于产品 id（`DEV_CONFIRMATION_MISMATCH`），产品不在目录 404；锁序同清除（该产品与其派生件产品的阶梯行 `FOR SHARE` → 该产品全部件含已删 `FOR UPDATE`）；产品之外的任何持有者（他产品的在库派生件、册、未完成 Job）整体拒绝 409 `ITEM_HAS_HOLDERS` + `holders[]`；删除后同事务重判派生件、台账记无引用；一条 `ITEM_CLEAR` 审计（对象 `PRODUCT`，来源 `DEV`）。

### `items.grade_ladders`

主键 `(game_id, product_id)`；`source`（`CODE` / `NONE`，M5 加 `RUNTIME`）、`grades`（生效规则快照，`Grade[]`）、`digest`（`{ source, grades }` 的规范 JSON SHA-256）、`revision`（规则每变一次加 1）。建件 `FOR SHARE`、启动重判（与 M5 保存）`FOR UPDATE`。

## 条件编译（`infrastructure/sql/conditions.ts`）

查询、建件判档、启动重判与 `matched` 共用：一切转换放在 `CASE WHEN jsonb_typeof(…)` 守卫内（INTEGER 另要求整值），类型不符按缺失；`EQ / IN / NOT_IN` 用 jsonb 包含比较（`1` 与 `1.0` 相等，`"1"` 不等于 `1`）；缺失不满足任何条件（含 `NOT_IN`）；来源路径经单件角色联 `item_sources`，同一路径的条件在同一个来源件上判定（一个 `EXISTS`）；字符串长度按码点（`char_length`），与属性校验一致。

## 测试

- `test/unit`：属性校验、条件的路径解析与 op / value 校验、来源校验、缩略图平局、摘要、下载文件名。
- `test/http`：路由（伪造用例与对象存储）的成功、校验失败、`304`、`ETag`、`Location`、导入表单与 `413`。
- `test/integration`：条件类型矩阵（每种类型 × 每种 op、缺失、旧件类型不符、DECIMAL 边界、LIST、ENUM、来源路径）与判档 / `matched` 同一编译器；分页稳定（同一 `created_at` 的 20 件）、按属性排序缺值最后、搜索与计数、来源链与缩略图、已停用产品；竞态（`lockAlive` 与删件、建件与阶梯行、台账回收与登记、回收与建件）；启动阶梯同步（api 与 worker 并发只重判一次）与十万件重判性能（≤ 5 秒）；导入与下载经 Fastify 落到 PostgreSQL 与 MinIO。
