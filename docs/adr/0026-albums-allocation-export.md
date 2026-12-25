# ADR-0026：槽位册、自动分配、曲线与导出

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

册需要支持多本、复制、有序册位和明确产品要求。一件可入多册，同册只占一格。自动分配由用户显式发起，先生成方案再按当前草稿核对并应用。正式交付还需固定审核依据和归档字节，才能保证游戏取得的内容与批准发布的内容一致。

## 决定

### 产品声明的册位条件（2026-12-23）

产品可登记可校验的选件参数以及编译为属性条件的函数。册位持有这份参数，阶段名只供显示。编辑、候选、手工选件、分配和发布按同一产品声明校验。分配只在用户要求时运行。

分配算子可要求按正文与指定属性取最新记录。此时先在同组确定最新记录，再匹配条件、按来源去重并限量，避免较旧的合格读数遮蔽新记录。失败任务无件，已选件不自动替换。平台向算子交付逐册位的合格件 ID，算子只能从对应集合选择。游戏维护跨位置策略，平台不解释游戏的尺寸、模型、机制或难度。

### 1. 模型

- 册：`id`、`name`、`state: DRAFT | PUBLISHED`、`revision`、草稿写入序号 `content_version`、交付导出器 `exporter`（创建时必填，之后不变）、清单绑定 `manifest?`、删除字段。**一本册 = 一个交付包 = 一次导出 = 游戏里一个同步单位**，册不分类型，包的种类由交付导出器决定（ADR-0042 §9）。
- 册位：有序，合同里的位置由顺序推出；`{ id, name, requirements: [{ product_id, count }], spec?, conditions?, state: ACTIVE | STALE }`。`spec` 是交付规格，`conditions` 是只看规格的条件（复用 ADR-0023 §3），`STALE` 是清单里已不存在的册位；三者的来路与规则见 ADR-0042 §9–§10。同一册位内产品不重复（重复 → 422 `VALIDATION_FAILED`，字段码 `DUPLICATE`），`count ≥ 1`；返回时按 `product_id` 排序。册位要求由格推出（按产品计数），不单独存（agent 裁决，M3）。
- 格：`{ id, slot_id, product_id, item_id | null }`；一格一件。
- 顺序：`albums.slots.position` 与 `albums.cells.ordinal` 是**仓储内部排序键**，不进任何合同；格的顺序为 `(slot.position, product_id, cell.ordinal)`。「能推出的不存」针对合同字段；内部排序键保证顺序确定，不依赖 UUIDv7 在同一毫秒内的单调性（agent 裁决，M3）。两列都不设唯一约束，由仓储在册行锁内整体重写（agent 裁决，M3 审查）。
- 存储兜底「同册一件只占一格」：`albums.cells` 带冗余列 `album_id`，用复合外键 `(slot_id, album_id) → albums.slots(id, album_id)` 保证它与所在册位一致（`albums.slots` 加 `UNIQUE (id, album_id)`）；约束 `UNIQUE (album_id, item_id) DEFERRABLE INITIALLY IMMEDIATE`（`item_id` 为 NULL 的空格互不冲突）。`album_id` 是存储列，不进合同（agent 裁决，M3 审查）。
- 册位状态（空 / 部分 / 满，红 / 黄 / 绿）、填充计数、进度由前端按已返回的全部格分组算出，不进接口、不设枚举（ADR-0041 §3：由已取数据推导的展示）。
- 读取分两块：册头 `GET /albums/{album_id}` 只含名称、状态、册位结构与不依赖格填充的 `actions`，带 `ETag`；`GET /albums/{album_id}/cells` 一次返回全部格（≤5000，分页豁免）与依赖格填充的业务判定 `actions.publish`、`actions.export`（不挂 `ETag`，ADR-0009）。册位的格数由 `requirements[].count` 求和，不另给字段。

### 2. 规则

一格选择一件，交付数量由产品角色决定。换件预演和写入共用期望值、产品、规格与整册唯一性判断，预演不改草稿和审计。已冻结合同不能再次交付，现有数据不删除。

- 同册一件只占一格；件须在库且是该格要求的产品（放置事务调用 `items.lockAlive`，与删件互斥，ADR-0012）；并发放置一胜一败。唯一性按**写入后的整册状态**判定：`ITEM_ALREADY_IN_ALBUM` 的口径是「件在本册 `:set-cells` **请求之外**（`:apply-plan` 为**方案未涉及**）的格里」，同一请求内换位合法。`:set-cells` 与 `:apply-plan` 在事务内 `SET CONSTRAINTS … DEFERRED`，换位的中间状态不撞约束；写完后在保存点内把约束切回 `IMMEDIATE` 触发检查，23505 在保存点内捕获，映射为 409 冲突、原因码 `ITEM_ALREADY_IN_ALBUM`（`:set-cells` 为 `ALBUM_CELL_CONFLICT`，`:apply-plan` 为 `ALLOCATION_PLAN_STALE`），不让数据库错误成为 500（agent 裁决，M3 审查）。
- 全局锁序（agent 裁决，M3 审查）：**件**（`items.lockAlive`，按 id 排序，`FOR SHARE`）→ **册行** → **格**。M5 起前面加上**阶梯行**（`items.grade_ladders`，按 `(game_id, product_id)` 排序），即全平台 阶梯行 → 件 → 册行 → 格（ADR-0020 §3，M5 审查）。
  - `:set-cells`、`:apply-plan`、`:set-slots`、发布、撤回、删除（及 M5 的恢复）对册行一律 `FOR UPDATE`，并在锁内复核状态与修订号；需要锁件的操作先不加锁读出涉及的件，再按锁序加锁。
  - 复制：先不加锁读出源册的件 → `lockAlive` → 对源册 `FOR SHARE` 并复核修订号（读件与加锁之间源册变了即修订号不符，重读重来或报冲突）。
  - M5 的引用检查器（删件时问「件在不在某本册里」）只做普通读、不加锁：删件已 `FOR UPDATE` 锁住件行，放置方的 `lockAlive` 会排在它后面；检查器若再锁册行，就与「锁件 → 锁册行」的应用方案构成环。
  - 依据 ERP3 album README:45 的同类教训：放置对册行只加 `FOR SHARE` 时，两个交叉换件的请求会在唯一索引上互等成死锁，所以多格写一律 `FOR UPDATE`；锁序固定、先读后锁、锁内复核。
- 产品生命周期（ADR-0043）：待确认变更的产品冻结期间不能往册里放它的件（`:set-cells` 冲突原因 `PRODUCT_FROZEN`）、不能新增或增大它的册位要求（422 `PRODUCT_FROZEN`）；删除产品时清理未发布册里它的册位与格，已发布的册先撤回；改名时迁移册位与条件；产品变更使件转为不合规时，草稿册里放着它的格先被摘空（格留空，原因写进册的操作记录 `ALBUM_SET_CELLS`）再移进回收站，已发布的册拒绝变更（ADR-0043 §5）。
- 多格修改原子，带期望值（`:set-cells`，ADR-0009）；请求内重复（同一格出现两次、同一件放进两格）→ 422 `VALIDATION_FAILED`，指针 `/changes/<i>`（agent 裁决，M3）。
- 已删除的册上做任何写操作 → 409 `ALBUM_DELETED`；`actions` 先判它，再判其他原因（agent 裁决，M3）。已删除册在回收站按受限动作查看。
- 只有填满的草稿（至少一格且每格有件）能发布，且每格满足册位条件（`ALBUM_SPEC_UNMET`）、没有 `STALE` 册位（`ALBUM_SLOTS_STALE`）、格内的件及其直接来源都已采用（`ALBUM_ITEMS_NOT_APPROVED`，仅限需要人工审核的产品，`problems[]` 与 A11 定位到格）；发布后只读，改前先撤回。
- 册位条件在候选、放件、分配与发布时核对，正式导出读取已审核归档：`:set-cells` 不满足 → 冲突原因 `CELL_SPEC_MISMATCH`；候选、分配的候选读取与 `:apply-plan` 都按条件过滤（ADR-0042 §9）。
- 绑定了槽位清单的册，册位由 `POST /albums:apply-manifest` 维护（按槽名比对、改名、失效标 `STALE`，ADR-0042 §10），`:set-slots` 只允许移除 `STALE` 册位。复制合同册保留合同和册位结构，分配独立包键；通用清单绑定不复用。
- 复制：结构和仍在库的选件复制成新草稿，合同册保持合同摘要并生成独立清单绑定（锁序见上）。
- 改结构 `:set-slots`（`If-Match`，体 `{ slots: [{ id?, name, requirements }] }`，数组顺序即位置）：带 `id` 的册位保留其 id、格 id 与件，某产品的要求缩小时，在该产品的格内先移除空格，不够再从末尾移除已填格（agent 裁决，M3），增大时追加新格；不带 `id` 的是新册位、生成新格；缺席的已有册位连同其格移除。预检用同一端点 `:set-slots?validate_only=true`（同体，`If-Match` 可选，ADR-0008 §4）返回 `200 { ok: true, removed: [{ slot_id, cell_id, item: ItemSummary }] }` 列出将被移出的件，与正式请求由同一函数算出——缩小时丢哪些格是业务规则，前端不复刻；每本最多 1000 册位、5000 格。
- 册头修订号用于 ETag 与并发控制，改名、改结构、应用清单、发布、撤回、删除、恢复、应用方案时递增。格放置推进草稿写入序号，审核摘要包含该序号。发布修订固定审核摘要、规则版本、选件依赖和归档，不随后续件的判档或配置变更而重写。
- 候选：某格的候选 = 该产品、不在本册的在库件，推荐优先再最新，可按档位与属性筛：`POST /albums/{album_id}/candidates:search`（请求体同 `items:search` 的筛选与排序），由 `albums` 调 `items` 服务（带排除集的候选查询与计数）并传入本册已放件作排除集；`items` 不认识册。

### 3. 自动分配（对象动作 Job）

- `POST /albums/{album_id}:allocate`（`If-Match`）→ 202 + Job；请求体 `{ allocator?, mode: EMPTY_ONLY | ALL, fill_unmatched? }`；`fill_unmatched` 为真（或产品没声明 `slot_attribute`）时，同名没挑满的槽再按条件补齐（ADR-0042 §10）。先检查用 `:allocate?validate_only=true`（`200 { ok: true }`，不产生 Job、不要幂等键）。
- Job 参数 = 路径里的 `album_id` + 请求体原样内容（`{ album_id, allocator?, mode }`）；受理时解析出的算子与冻结的册修订号放进执行依据 `basis`，不放进 `params`；队列分区键取 `album_id`（agent 裁决，M3 审查）。
- **一个分配 Job 只用一个算子**，在受理时按**册位结构**（要求的产品集合，与填充无关）解析并冻结进 `basis`，执行时不再解析，`result.allocator` 照抄 `basis`（agent 裁决，M3 审查）。未传 `allocator` 时：册内全部目标产品的默认算子相同则用它，否则用平台的 `recommended_first`（推荐优先，归 `albums`）。平台算子的 `product_ids = []` 表示全部产品。不在所用算子 `product_ids` 里的目标格由平台按推荐优先填，填不上写留空原因（agent 裁决，M3）。产品声明了 `slot_attribute` 时，平台算子先挑「该属性值 = 册位名」的件，再推荐优先；这是通用参数，平台代码不认识具体属性名，也不是硬条件（ADR-0042 §9）。
- 执行：册修订号、格与候选在同一个 `REPEATABLE READ READ ONLY` 事务里读，算子看到的是一致快照；此时册已不是草稿 → 不可重试失败 `ALBUM_PUBLISHED`，已删除 → 不可重试失败 `ALBUM_DELETED`（两者登记为 Job 失败码，agent 裁决，M3 审查）。
- 目标格：`EMPTY_ONLY` 为空格，`ALL` 为全部格；冻结产品（ADR-0043）的格一律不是目标——其中的空格由平台在方案里写一条 `from_item_id`、`item_id` 均为空的留空条目，留空原因 `PRODUCT_FROZEN`；有件的保留原件，不出现在方案里。
- 分配算子是游戏声明的纯函数。输入：**全部格**（每格带 `target: boolean`，表示本次是否由它填）、各格当前件、`mode`、候选件（含属性、档位、推荐、创建时间）；`EMPTY_ONLY` 时候选排除本册已放的件，`ALL` 时包含（agent 裁决，M3）。输出：对**每个目标格恰好一条**（件或留空原因）。
- 候选读取**先匹配后限量**（agent 裁决，M3 审查）：
  - 平台算子与非曲线产品：每产品只读前 T 件（T = 该产品的目标格数；推荐优先、再最新）。
  - 曲线算子：SDK 曲线辅助函数按曲线行自动生成选择器 `{ product, match: Condition[], grade?, limit: T }`（`grade` 用于按档位匹配的行：条件结构只表达属性，agent 裁决，M3 第 1 步）（按行条件去重），条件下推到 `items` 的条件编译器（ADR-0023 §3–§4），每个选择器取匹配该行的前 T 件。
  - 为什么 T 件够：一个选择器的件只用于同一产品的目标格，按序挑件时某格取到序里第 k 名，说明前 k−1 件都已被本方案用掉；本方案在该产品至多用掉 T−1 件，故 k ≤ T（ERP3 album README:60、64 的同一论证）。
  - 这是「先按行条件匹配、再取前 T」，与被排除的「先限量后匹配」（先截取每产品前 N 件、再在内存里按行匹配，ERP3 曲线行因候选被截断而误报缺货）相反；不设「每产品最多 N 件」的上限。
  - `ALLOCATION_TOO_LARGE`（不可重试）只在「选择器数 × T」超过上限（5000，可配置）时触发，不静默截断。
- 算子输出不合格 → Job FAILED `ALLOCATION_RESULT_INVALID`（不可重试，agent 裁决，M3；口径 M3 审查补全）：漏了目标格、多出非目标格或不存在的格、同一格重复、件不在候选、同一件分给两格，或按**应用后的整册状态**有重复（方案未涉及的格保留原件，与方案分配的件合并后，同一件出现两次）。
- 平台规范化算子输出后再写结果（agent 裁决，M3 审查）：
  - 去掉 `item_id == from_item_id` 的条目（保留原件不进方案）；
  - `ALL` 模式下算子返回 `null`、而原件未被分到别处的格，规范为「保留原件」（去掉该条）；原件已分到别处时保留为 `null` 加留空原因；
  - 缺货留空（`from_item_id`、`item_id` 均为空）的条目保留，用来展示留空原因。
- **方案 = Job 结果**：不写册，不设方案资源。分配 Job 类型的 `result_schema`：

```text
{
  album_revision: int64,                 // 执行时读到的册修订号
  mode: EMPTY_ONLY | ALL,
  allocator: string,                     // 实际使用的分配算子 id
  assignments: [{
    cell_id: string,
    from_item_id: string | null,         // 执行时格内的件（apply-plan 逐格核对用）
    item_id: string | null,              // 应用后格里的最终值；null = 留空
    empty_reason: { code, message } | null   // 留空原因，业务判定文案（ADR-0041 准入第 3 条例外）
  }]
}
```

  `item_id` 一律表示应用后格里的最终值（即规范化之后的结果）：保留原件的格不出现在方案里；原有件的格只在原件被分到别处、本格又无件可填时以 `null` 出现，并带留空原因；原本为空、仍无件可填的格同样以 `null` 加留空原因出现（应用时不改它）（agent 裁决，M3）。`from_item_id` 是 apply-plan 判定 `CELL_ITEM_CHANGED` 的依据，必须随结果冻结；`from_item_id` 与 `item_id` 都为空的条目不参与 `CELL_ITEM_CHANGED` 核对，只展示留空原因，但用户之后手动填进这些格的件照常参加唯一性检查（agent 裁决，M3 审查）。
- 方案预览由前端组装，不设读方案接口：`GET /jobs/{job_id}` 取 `result` 与 `state`；`GET /albums/{album_id}/cells` 取格与当前件；`POST /items:search { id[] }` 按 `assignments[].item_id` 分批（每批 ≤200，上限 5000 格即 25 批）取 `ItemSummary`，以「幽灵件」叠在格上。找回最近一份方案用 `GET /jobs?target_kind=ALBUM&target_id=&target_action=allocate&state=SUCCEEDED&sort=-created_at&page_size=1`。
- `POST /albums/{album_id}:apply-plan`（`If-Match` + `job_id`）：`job_id` 格式不对或不是本册的分配 Job → 422 `ALLOCATION_PLAN_INVALID`（agent 裁决，M3）；同一事务内按锁序（§2）锁件与册行（`FOR UPDATE`），锁内校验该 Job 已成功（否则 409 `ALLOCATION_PLAN_NOT_READY`）、册仍是草稿、修订号未变，且逐格校验：格内件仍是 `from_item_id`（`CELL_ITEM_CHANGED`，双空条目不核对）、格仍存在（`CELL_NOT_FOUND`）、分配的件仍在库（`ITEM_DELETED`）、按应用后的整册状态不重复（件在本册**方案未涉及**的格里 → `ITEM_ALREADY_IN_ALBUM`）；任一不过整份作废（409 `ALLOCATION_PLAN_STALE`，`conflicts[]` 带原因码）；通过则原子写入（agent 裁决，M3 审查）。
- 「方案还能否应用」不设 `actions.apply`：前端带 `validate_only=true` 调 `:apply-plan`（`200 { ok: true }` 或同一 409，不写库），或直接应用得 409 `conflicts[]`；册变了就提示重算。
- `ALL` 模式换下的件只离开本册；未分配的格保留原件。同一本册同时只算一份方案（队列按册分区）。
- 前端：方案以「幽灵件」叠在格上预览，整份应用或放弃（放弃只在前端）。

- `ALL` 模式下本册已放的件不额外读入：候选只是「不排除」它们，排进各选择器的前 T 件才成为候选；格仍能填满（k ≤ T），只是可能换成更推荐或更新的件，这就是「全部重排」的含义（agent 裁决，M3 第 4 步）。
- 游戏导出器的输出统一打成一个 ZIP 交付（游戏只依赖 SDK、不自己打包），下载名 `<册名>.<格式>.zip`；通用 ZIP 为 `<册名>.zip`（agent 裁决，M3 第 4 步）。

### 4. 难度曲线

- 曲线是游戏代码：`{ product, initial: Row[], cycle: Row[] }`，册里该产品第 k 个条目对应第 k 行，超出 `initial` 按 `cycle` 循环；`Row = { key, match: 档位 | 属性等值, ranges? }`。曲线不单独登记（`defineGame` 没有 `curves`），而是作为分配算子与导出器的参数；分配算子与导出器的声明带可选元数据 `curves?: CurveDeclaration[]`，由 SDK 的曲线辅助函数自动带上，装配据此校验按档位匹配时引用的档位在 `default_grades` 中（ADR-0023、0027，agent 裁决，M3）。
- SDK 提供曲线纯函数：行匹配（第 k 个条目对应哪一行）与达标判定，分配算子与游戏导出器共用同一实现；另提供「曲线分配」辅助：按行匹配、达标优先、再推荐、再最新，不重复用件，缺货留空并写明缺什么。
- **只服务自动分配**：不做格旁达标标签、册位地图角标、整册走势图。
- 卡牌实验使用档位曲线。Pixel Bus 按[关卡册位条件](../../games/pixel-bus/docs/adr/0011-level-allocation.md)分配，导出时按接收声明校验。

### 5. 导出

- 只限已发布的册。
- 导出器：正式交付只允许该修订归档中声明的格式，A17 读取并核对原始归档。通用整理册默认用册上的导出器，可按声明规则选择同修订的投影（如通用 ZIP）。交付包是 `erp4.asset-pack`（平台导出器 `asset-pack`，索引 `asset-pack.json` 带册 id、修订号、发布时间、清单摘要，ADR-0044）；游戏仓库提交同步结果（ADR-0042 §9）。册上的导出器已被游戏删除 → `EXPORTER_NOT_FOUND`。
- 通用格式：清单 + 原件的 ZIP（册名、修订号、发布时间、按顺序的册位 → 格 → 件：产品、属性、档位、摘要、媒体类型、文件名）；通用整理册按执行时一致快照生成；正式交付的字节稳定性由发布归档保证，不能用当前件属性重新生成正式修订；上限 512 MB（agent 裁决，M3 审查）。
- 正式交付执行只读取已冻结归档。以下原件快照、映射与打包约束用于发布制包或通用整理册导出。
- 游戏导出器：游戏声明 `{ format, title, export(snapshot) → { files } | { problems: [{ slot_index?, cell_id?, code, message }] } }`，纯函数、确定，收集全部问题再返回（不在第一个问题处抛出）；快照含原件与**直接**来源件的字节，各附 `sha256`。快照条目 `ExportSnapshotItem` 含 `title`、`recommended` 与 `sources: [{ role, position, item_id }]`（指向快照里的直接来源件，agent 裁决，M3）。通用 ZIP 导出器是 `origin = PLATFORM` 的一项，归 `albums`。
- 运行位置（agent 裁决，M4）：
  - fflate ZIP 打包移进线程池（`ctx.compute`）：平台提供打包任务文件（M5 起在 `@erp4/platform` 子路径，items 的件导出 I10 共用，agent 裁决，M5），条目字节以转移缓冲（transferable `ArrayBuffer`）交给线程；打包可被取消与截止时间中止（ADR-0015 §8）。导出仍在按册分区的 `albums.export` 上，不改放 CPU 队列 `jobs.compute`（那里只收游戏的 CPU 叶子；导出要按册串行，且打包只占导出的一小段，agent 裁决，B2）。
  - 转移方式（agent 裁决，M4 审查）：每个条目先复制成长度精确的独立 `ArrayBuffer` 再放进转移列表（条目可能是大缓冲的切片、或同一缓冲被多个条目引用，直接转移会交出整块或重复转移而报错）；线程打出的 ZIP 用 `Piscina.move` 转回；为此扩展 `ComputePool` / `ComputeTask` 支持转移列表（ADR-0014 §4）。补「小条目、重复引用同一缓冲」的测试。
  - 游戏导出器是闭包（引用游戏模块里的曲线等值），无法按任务文件加载进线程，仍在 worker 的叶子步骤里同进程运行。
  - 导出器可声明 `task`（线程池任务文件），由平台在线程池运行。素材交付带规范 WAV，运行时音频转码由游戏导入器负责（ADR-0044）。
- 导出器输出的文件名在叶子步骤里校验：唯一、单段，不含 `/`、`\`、`..`、控制字符，长度 ≤ 128，扩展名与媒体类型一致；ZIP 内的条目路径按同一规则逐段校验。不合格 → 不可重试失败 `EXPORT_OUTPUT_INVALID`（ADR-0014 §6、0018 §3，agent 裁决，M3 审查）。
- 大小：512 MB 上限按导出器的输出计算；导出器可声明 `needs_source_bytes: false`，快照就不载入来源件字节。读字节前按要载入的件的 `size_bytes` 预判，超出 → Job FAILED `ALBUM_EXPORT_TOO_LARGE`（不可重试，agent 裁决，M3；口径 ADR-0042 §9）。
- 导出入口（`POST /albums/{album_id}:export` → 202，请求体 `{ format? }`；Job 参数 = `{ album_id, format? }`，分区键取 `album_id`，agent 裁决，M3 审查）：受理时把册修订号冻结在 `basis`；只在执行开始的快照事务里比对（快照就是该修订号的一致视图），修订号不一致或册已不是已发布 → FAILED `ALBUM_CHANGED`（不可重试：重试沿用冻结的修订号必然再失败，前端引导重新导出；agent 裁决，M3）；原件或直接来源件的字节缺失 → FAILED `ITEM_CONTENT_MISSING`（不可重试，agent 裁决，M3 审查）；成功时 `result.files[]`，经 `GET /jobs/{job_id}/files/{name}` 下载（Job 临时文件，ADR-0014、0018；中文文件名用 RFC 5987 的 `Content-Disposition: attachment; filename*=UTF-8''…`，agent 裁决，M3 审查）；导出器拒绝时 Job 为 FAILED，`failure.code = ALBUM_EXPORT_REJECTED`（不可重试），`failure.problems[]` 列出**全部问题**，册编辑页按问题定位到格。
- 交付只做下载 ZIP。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 持续保留全部草稿编辑版本 | 并发依赖当前修订与草稿写入序号，正式交付另存审核后的不可变归档，避免把每次编辑都变成产品版本 |
| 导出时才选导出器、册不记 | 一册一包要求同步单位固定（ADR-0042 §9） |
| 分配直接写册 | 用户裁定先预览后写入 |
| 曲线评估视图 | 用户本轮裁定不做 |
| 导出同步返回 | 大册打包耗时，Job 可看进度与失败原因 |

## 后果

- 册编辑页有两条写路径（改册头、改格）与一条方案路径，语义清楚。
- 改结构前预检与应用方案前检查复用正式端点的 `validate_only`，不另设检查端点（ADR-0008 §4）。
- 方案预览是前端组合三次读取，分配 Job 的 `result_schema` 即方案合同，改它按 ADR-0040 门槛走。
- 风险（agent 裁决，M4）：ZIP 打包已进线程池，可中止；游戏导出器仍同进程同步运行，期间取消与截止时间打断不了、会阻塞 worker 事件循环。现有导出器（通用清单、Pixel Bus 测试算法、example）都是线性拼装，预计毫秒级，可以接受；出现耗时导出器时按上文加 `task`。转移的是逐条复制出的独立缓冲，主线程原有的字节不受影响，代价是打包前多一次复制（上限 512 MB，可以接受）；打包任务文件要自己持有条目顺序与元数据。
- 风险：分配结果最多 5000 条（约 1 MB），在 DBOS 步骤检查点与 `jobs.result` 各存一份（agent 裁决，M3 审查）。

## 依据

- 需求基线 §2.11–§2.13、§4.1、§9；ERP3 album README、ADR-0025。

## 新建入口与交付格式（2026-12-23）

册的用途来自游戏登记，网页和 CLI 同读 G7 的 `album_kind`。关卡册按阶段设产品与数量，一组正式包只有一个建册入口。素材册选合同，按位置显示产品、角色、输出键和规格，必需位置由服务端展开，备选位另设。通用册按需组合产品。副格式仅供交付，不能单独建册。由 A2、A20 校验入口，避免靠命名猜用途或只在网页过滤。

## 正式发布与撤回（2026-12-23）

已采纳。合同素材册与游戏显式声明交付组的册，在 A11 一致快照内生成审核摘要。摘要含草稿写入序号、选件和必要来源、结构条件、合同及规则版本。A8 的 If-Match 使用本次审核摘要，受理返回 202 和可查询的 albums.publish 任务。通用整理册沿用册头并同步发布，不得借通用册选择正式交付组。正式包按组全部生成，批准内容变更须重新审核。Pixel Bus 的关卡交付组仅含 `pixel-bus.client`，包合同 `pixel-bus-pack@4`，发布规则版本采用游戏接收声明摘要。

产品可用纯函数 `album_review_note` 根据所选件的属性提供一条审核提示。A11 在现有快照中精确到格返回 `review_album.notes`，提示和选件一起参与审核摘要。提示只帮助审核人定位，能否发布仍由册位条件和交付合同决定。平台无需识别游戏属性。

**素材改判与册（用户 2026-12-25「册互动按建议」）**　审核接口只改素材，不隐式改册。工作台在淘汰已采用的素材时，查出经它自身或直接成品涉及的册，默认勾选把已发布的一并撤回，按读到的 ETag 逐本提交。撤回会删除发布记录并使下载链接失效，所以必须让用户看到并能取消。未撤回的册保持发布，编辑页标出未采用的素材。没有归档的冻结发布不能撤回，只提示。草稿可一键清空涉及的格，或就地采用对应素材，发布仍由用户发起。未选用服务端级联撤回，因为一件素材可能牵涉多本册，且件模块不能依赖册模块。

复用现有 Job 执行与成功事务。执行时校验快照，在事务外编码并写私有、按摘要寻址的对象。以产品登记、依赖件、册的顺序加锁，重验审核依据，原子登记发布修订、归档与依赖并切换当前状态。发布之前不授予下载权限。以册的已发布状态与修订号定位唯一有效记录。撤回删除该修订的发布记录与依赖、解除它对件的保护，并恢复草稿；重新发布产生新修订（用户 2026-12-23「撤回时一并清掉」）。工作台在撤回前提示：已下载的副本不受影响，该修订的下载链接随即失效。过往未归档的正式发布冻结，禁止直接撤回或导出。可复制重审，也可凭精确册头 ETag 移入回收站。恢复时按普通册回到草稿，必须重新审核发布。若需同时恢复件和册，请放进同一批，避免清空仍在回收站的选件。

A17 及实际下载都按确切修订授权。只从归档读正式包并核对大小和摘要。任务文件仍有临时有效期。归档对象按摘要寻址、可被多个修订共享，用台账 `albums.archives` 管理，顺序同原件台账（ADR-0018 §1）：发布在独立小事务里先登记台账（新行或「无引用」的行记 `unreferenced_since = now()`），再写对象，成功事务登记修订时锁台账行并置空；撤回删除记录后锁台账行统计引用，再无修订引用时记下时刻。系统定时 `albums.reclaim_archives` 每天锁行复核无引用后，删除无引用满 1 天的对象与台账行。已经开始读取或已交付的副本无法撤回。游戏下线时其发布记录随 ADR-0043 §8 一并清除，归档同样由该定时回收。
