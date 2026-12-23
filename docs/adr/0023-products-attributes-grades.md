# ADR-0023：产品、属性与档位

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

用户：「产品分级,是根据产品的属性进行分级的……产品分级可以随意变,但是产品的参数在产出的时候就是确定的」；属性「只放小而有类型的事实」「支持标量列表」；产品「需要登记媒体类型」；本轮裁定「属性必须有类型……否则拒绝……后端需要声明支持的类型,这些接口文档里也要说明字段类型」。档位：一个产品一条阶梯，从高到低，第一个满足的档；改规则同步重判全部件；用户裁定做试算（需求 §9）。查询的条件结构与档位约束要共用（ADR-0007）。

## 决定

### 1. 属性类型（封闭集合，平台声明）

| 类型 | 值形状（JSON） | 可选约束 |
| --- | --- | --- |
| `STRING` | 字符串 | `min_length`、`max_length` |
| `INTEGER` | 整数（JS safe integer，±(2^53−1)） | `min`、`max` |
| `DECIMAL` | 有限数字（不含 NaN、无穷） | `min`、`max` |
| `BOOLEAN` | `true / false` | — |
| `ENUM` | 声明值之一（字符串） | `enum_values: [{ value, title }]`（必填，中文必填） |
| `LIST` | 数组，元素为 `item_type`（`STRING / INTEGER / DECIMAL / ENUM`） | `min_items`、`max_items`、元素约束 |

- 属性名 snake_case；游戏声明属性必须给 `type`；类型不在集合内、约束与类型不符、`ENUM` 缺值或缺中文 → 装配失败。
- OpenAPI 中 `AttributeType` 是枚举，`AttributeValue` 是上述值形状的联合；每种类型的值形状写在 schema 描述里。
- 属性声明：`{ name, title, type, item_type?, constraints, enum_values?, required, source: GIVEN | MEASURED | PRODUCED, unit?, description?, key? }`（不含渲染、格式、列宽）；`PRODUCED` 由产件 Job 写入、客户端只读：必须可选（装配校验 `PRODUCED` ⇒ `required: false`），永不回填（ADR-0043 的回填与工作台回填对话框跳过它），产品生命周期不碰它，导入与属性编辑拒 422（同 `MEASURED`）；ADR-0042 §1，2026-12-13 用户「应该成为可选属性,支持作为只读属性」；`key` 标记关键属性：最能代表该件的事实（1–8 个，游戏事实），怎么展示由前端决定（件详情头部的关键属性条，ADR-0034 §8）。
- 比例约定：`DECIMAL` 声明 `unit: "%"` 表示存 0–1 的比例，工作台在列表、详情和筛选输入里都按 ×100 显示与输入（如 0.512 显示为「51.2 %」）；存储、接口、CSV 导出与档位条件仍是 0–1（CSV 表头注「（0–1）」）。别的单位原样跟在数值后面。三套口径不同：属性的 `%` 是 0–1 比例；报告 METRIC 的 `unit` 只是显示文字，值是游戏已换算好的；CHART 的 `PERCENT` 轴是 0–1。（用户 2026-12-03「显示成百分比」）
- 产品必须指定一个 `STRING` 类型、必填的**标题属性**（名称搜索与显示用）。
- 件的属性产出后不再改变；大块诊断放报告附件。

#### 产品属性与产品报告的演进

属性是一件产物在入库时确定的、带类型的事实。报告是按产品需要提供的产出与评估记录，用来解释当时的要求、方法、结果和选择理由。属性供列表、查询、业务规则和外部合同消费。报告供人理解和排查，可以引用同一测量结果。产出方负责组装报告，工作台按通用报告块展示。

| 数据 | 归属与例子 |
| --- | --- |
| 生产要求 | Job 参数和准入后生效的规格。报告记录当次用于判断的要求与口径，例如关卡目标胜率区间、车位余量下限 |
| 生成过程 | 报告记录实际采用的策略、本次目标点、候选、快测读数和选择理由。若确实要按策略跨件查询，可把策略标识声明为属性 |
| 成品事实 | 稳定且已被业务使用的事实登记为属性，例如画作的宽高、用于定档的关卡精测胜率、用于组合生产的卡牌元素。属性和报告从同一次产出取值 |
| 探索性读数 | 先写报告，随算法改进迭代，例如候选的搜索损失、快测胜率、新测量口径下的拥堵诊断 |

**晋升条件**。登记新属性前，写清实际消费者和使用动作、字段的含义与来源、类型与单位、适用范围、缺值含义，以及算法或测量口径更新后值是否可比。至少有一个实际用途，例如列表摘要、跨件筛选与排序、定档与分配、原件校验、导出或后续生产。已确立的产品事实可以直接登记。探索性读数在定义和消费者都明确时再晋升。

**口径**。报告布局和诊断随生产链路更新。报告展示当时生效的要求，遇到未测、未知或不适用时说明原因。晋升以生产链路的类型化结果为来源。量纲、对象或口径变化导致结果不可比时，使用能区分含义的属性名或标明口径的属性（例如记录量出该值的模型）。

**退役条件**。移除属性声明前，核对默认及运行时档位、册位和来源路径条件、工作台查询与排序、导出、校验、脚本和已知调用方，先处理仍在使用的引用。原有记录按仓库的数据生命周期规则保留。诊断退回报告时，确认读者仍能从报告看到它及其含义。

**声明切换**。明确属性的必填范围，同步所有产件、种子、导入入口与校验声明。改属性按产品生命周期执行（ADR-0043）：启动出变更计划，影响旧件的变更经用户确认后由 Job 重校，不合规的旧件进回收站，不清库重建。

**报告顺序**。有生产验收要求的产物先展示结论和「要求、实测、判定」对照；其余按该产物的生产链路顺序排列，一节对应一步，写这一步的输入、做法与结果，附加读数与过程诊断归入产生它们的那一步（用户 2026-12-03：「顺着出关链路来吧」）。验收结论来自生产链路，未知读数保持可见，结构化业务消费走声明的属性。参考 [MLflow Run 的参数与指标](https://mlflow.org/docs/latest/ml/tracking/tracking-api#data-logging) 和 [GOV.UK 的按需展示原则](https://design-system.service.gov.uk/components/details/#when-to-use-this-component)。ERP3 的 `docs/guides/new-game.md` 已区分类型化属性和诊断附件，本修订补足两者的演进条件。

### 2. 产品声明

产品可声明具名输出角色及其直接来源。组合成品固定叶子，单图产品可以直接交付。角色与件的身份见 ADR-0042。

`{ id, title, description?, attributes[], title_attribute, description_attribute?, summary_attributes?, media: { content: [媒体类型], report?: [媒体类型], max_bytes?, fields?: [{ key, title }] }, sources: [{ role, title, product, required, many?: { min, max }, required_on_restore?, propagate? }], validate_content?, measure_content?, importable?, slot_attribute?, default_grades?, appearance?: { icon?, color? } }`

- 内容产品（ADR-0042）加的字段：`media.max_bytes` 按产品的内容上限（缺省 32 MiB）；`media.fields` 让 JSON 原件在件详情按字段与标题显示（只限 JSON 媒体类型，ADR-0042 §12）；`media.frames: { count, labels? }` 说明图片原件是等宽帧的横条，帧数与各帧状态名取自哪两个属性（必填 `INTEGER`、`LIST` of `STRING`，只限图片媒体类型，ADR-0042 §12），另可声明 `layers`（层按行叠放的层名属性）与 `anchors`（锚点属性），两者都须是 `LIST` of `STRING`；`measure_content(bytes) → MEASURED 属性` 由服务端在导入与产件入库时量出写入（声明它就必须同时声明 `validate_content`：先校验再量，量法不会碰到不合格的字节），客户端只传 `GIVEN` 属性；`importable` 只决定工作台是否给导入入口；`slot_attribute` 是分配时按「该属性 = 册位名」排优先的属性名；`required_on_restore` 见 ADR-0020 §3；`propagate`（消费这件即一并消费这些来源：生产与批量受理时并入原料并加锁，ADR-0042 §6）。用法与取舍见 ADR-0042 §1、§6、§7、§12。

- `description_attribute?` 是描述属性（可选，必须是本产品的 `STRING` 属性，不是标题属性）：件详情头部在标题下显示一行，卡片次要文字优先显示它；与 `title_attribute` 同一个模式，任何产品可用（ADR-0042 §12，用户 2026-12-13「我打开音频抽屉详情我看哪些数据……有哪些属性,怎么展示」「这些都是有行业规范的,我没必要自研」，选「全部按这个定」）。
- `summary_attributes` 是列表默认显示的属性：有序的属性名列表，必须是本产品已声明的属性，不含标题属性，不重复，可以为空；未知属性、标题属性、重复项 → 装配失败。它是业务事实（哪些属性最该一眼看到），由游戏声明。工作台列表默认只显示标题列和这些列（按声明顺序），其余属性列由用户在「列」设置里勾出；没声明时默认显示全部属性。
- 媒体类型是精确允许列表；未声明 `report` 则不能带报告。
- 报告内容可用平台固定数据格式 `ReportDocument { blocks: METRIC | TABLE | LIST | CHART | IMAGES | AUDIO | SECTION }`（媒体类型 `application/vnd.erp4.report+json`，纯数据），前端用固定组件渲染；产品声明不描述报告布局。
- `CHART` 是与图表库无关的声明式数据图（用户 2026-12-03「按建议」）：`{ title, summary, x, y, series, bands?, rules? }`。
  - 轴 `x` / `y`：`{ title, scale: "NUMBER" | "PERCENT" | "CATEGORY", min?, max?, categories? }`。`PERCENT` 的值取 0–1、显示为百分比，未给 `min` / `max` 时范围为 [0, 1]；`CATEGORY` 必须给 `categories`（有序、不重复），该轴上的坐标必须是其中之一。
  - 序列 `series`：`{ name, mark: "LINE" | "POINT" | "BAR", emphasis?: "NORMAL" | "MUTED" | "HIGHLIGHT", points: [{ x, y, note? }] }`。`emphasis` 写语义不写颜色：`NORMAL`（缺省）按声明顺序取 [ADR-0035](0035-visual-tags-terms.md) §2 的分类色，`MUTED` 为灰（如撤回的步），`HIGHLIGHT` 为强调色（如选中的候选）；同一个点不同时出现在普通序列与高亮序列里。`LINE` 的 `y` 可为 `null`，表示断开（如换起点），不连线。`note` 是悬停说明（只在悬停时看到，结论性的数不要只放在这里）。
  - `BAR`：图中恰有一条 `CATEGORY` 轴，柱子沿它分组（多条 `BAR` 序列即分组柱状）。几条 `BAR` 序列在类别上互不重叠时（把同一组类别分成几类上色，如「选用 / 其他」「主色 / 点缀色」），柱子画在类别的同一位置，不空出别的序列的格。
  - 区间带 `bands`：`{ axis: "X" | "Y", from?, to?, name }`（至少给一端，缺的一端到轴边界），画成浅色阴影（如目标胜率区间）；标注线 `rules`：`{ axis, at, name }`，`at` 是数或类别，画成虚线。
  - 子弹图不另设类型：`x` 为 `PERCENT`、`y` 为单个类别，一条区间带加一个点即可。
  - `summary` 必填：一句话写出图的结论，作为读屏文字和图加载失败时的替代。
  - **直接标注，不附数据表**（参考 Lighthouse、antd 等的直接标注范式，用户 2026-12-04「按建议」）：数尽量直接画在图上——`BAR` 每根柱标值；`POINT` 序列点数 ≤ 12 且不是 `MUTED` 时，单序列的图标值、多序列的图标序列名，`HIGHLIGHT` 序列总标；`LINE` 在末端标序列名与末值；区间带与标注线标名（横向区间带的名字在带内左上角：数据向区间收敛的一端在右，右上角会压住柱顶值与折线末端标注；图里有折线时点的标注放在点上方，右侧留给折线末端）。点更多时只靠这些关键标注与悬停；标签互相压住时隐藏后画的那个（不叠成一团）；读屏读 `summary`。图下不再附同数据的数据表：需要查值的明细由报告自己给 `TABLE`（收起），同一组数据不在图和表里各出一遍（图看趋势与对比，表查具体值，二选一）。
  - 上限：序列 ≤ 8，点合计 ≤ 2000，区间带 ≤ 4，标注线 ≤ 50；`title`、`name` ≤ 80 字，`summary`、`note` ≤ 200 字；数值为有限数。
  - 只画单件报告里的图；跨件统计图属于页面功能，不走报告。
- `IMAGES` 是一组图（用户 2026-12-06：报告里「显示缩略图，可以点击放大」，记录生产链路每一步看得见的结果）：`{ title?, images: [{ label, caption?, highlight?, source }] }`。
  - `source` 二选一：`{ kind: "EVIDENCE", evidence_id }` 引用本游戏的生图证据（原图，取图走 M2 `/image-evidence/{id}/content`）；`{ kind: "INLINE", media_type: "image/png", data }` 内嵌一张小图（base64，解码后 ≤ 32 KB、PNG 签名正确），用于能由产出推出的小图（如切格网格）——能推出的不另存，报告本身按内容寻址、可永久缓存、随导出导入带走。上传「原始字节不用 base64」说的是原件与报告文件本身，与报告里内嵌的小图不是一回事。
  - `highlight: true` 标出被选中的那张（语义，不写颜色；前端用强调色描边）。`label` ≤ 80 字、`caption` ≤ 200 字；每块 1–60 张。
  - 被引用的证据钉住、不过期，件永久清除时解钉（ADR-0018 §4）；产件时引用的证据不存在或不属于本游戏 → 不可重试失败 `EVIDENCE_EXPIRED`。`reportProblems` 只查结构（纯函数）；证据是否存在由产件与导入时钉住那一步判定。
  - 前端：缩略图网格，点击放大（antd `Image` 与 `Image.PreviewGroup`，同块的图可左右切换）；`INLINE` 图按像素放大（`image-rendering: pixelated`），证据原图平滑缩放；证据已清理（410，钉住以前产出的旧件）显示「原图已清理」。不预生成缩略图（ADR-0024 §4）。
- `AUDIO` 是一组音频片段，与 `IMAGES` 同形：`{ title?, clips: [{ label, caption?, highlight?, source: { kind: "AUDIO_EVIDENCE", evidence_id } }] }`，引用的音频证据同样钉住（ADR-0042 §7，未实现，M11）。
- `HEATMAP` 是一张热力图（声谱用，ADR-0042 §12）：`{ title, summary, view?: "SPECTROGRAM", x: { title, bins[] }, y: { title, bins[] }, z: number[][], z_range: { min, max, unit } }`；`z[行][列]`，一行对应一个 `y` bin、一列对应一个 `x` bin，`bins` 严格递增，格子上限 256 列 × 64 行，`z` 为整数且在 `z_range` 内（`reportProblems` 查）；`view` 是平台枚举，前端据此把块放进件详情的「声谱」页签；两条轴按格等距画（对数等距的频率格即对数刻度）。
- `SECTION` 可带 `collapsed: true`：默认收起，点标题展开（[GOV.UK 按需展示](https://design-system.service.gov.uk/components/details/#when-to-use-this-component)、[手风琴](https://design-system.service.gov.uk/components/accordion/)）。
- `SECTION` 可带 `summary`（一行，≤ 200 字）：收起时也跟在标题后显示。
- **结论与步骤**（先判定后明细、渐进披露；用户 2026-12-04「按建议」，同日「不喜欢现在准入到出件的跳转，很突兀，会丢失焦点，还不如放在一屏，可以用角标展开」后改为同屏展开）。不加新字段，由顶层块推出：
  - **结论** = 顶层里不收起的块（保持原序），常显；**步骤** = 顶层收起的 `SECTION`（按原序），每步一行，只显示标题与 `summary`，右侧角标「展开 / 收起」**原地展开**（可同时开几步，另有「全部展开 / 收起」）。件详情里就是这样显示（ADR-0034 §8）。所以游戏要把结论放在不收起的顶层块里，把过程、候选、附录放成顶层收起的节。
  - **报告整页**：结论在前，各步全部展开，顶部有跳到各步的导航，可定位到某一步；步里再收起的 `SECTION` 仍收起，是查值明细。供宽屏看图与分享链接。
  - 写报告的建议（游戏参考，不做硬性要求）：每一步「一句结论（`summary`）→ 一张直接标注的图（有图时）→ 查值用的表（收起）」；同一组数据尽量不在多处重复；术语第一次出现给读法；内部 id（组件登记名、模型版本号）不上屏，只在收起的生效配置里出现。
- **报告只有一份定义、入库前校验**（2026-12-03 对抗审查）：`ReportDocument` 的 zod schema 放在 `@erp4/sdk`，是唯一定义——TS 类型由它推出，`items` 用它生成 OpenAPI，入库前用它校验（结构、上限与上面的约束）。媒体类型为 `application/vnd.erp4.report+json` 的报告：产件时不合格 → Job 失败 `PRODUCTION_OUTPUT_INVALID`；导入时不合格 → 422 `ITEM_REPORT_INVALID`。此前只核对媒体类型、不解析内容，一并补上。
- `TABLE` 列可声明 `format: "TAG"` 和有序的 `tags: string[]`。与 `tags` 中某个文字完全匹配的字符串单元格渲染为分类标签，按声明顺序使用 [ADR-0035](0035-visual-tags-terms.md) §2 的分类配色。其余单元格沿用表格的文本显示。报告声明文字和顺序，`StatusTag` 负责配色与展示。
- `appearance` 是产品的代表图标与色（用户在 ERP3 裁定要有），只能取平台封闭枚举：`icon` ∈ `AppearanceIcon`（内置图标名），`color` ∈ `AppearanceColor`（分类色槽位），见 ADR-0040 §1.6。
- `validate_content(bytes, attributes)` 是纯函数，导入与产件入库前都执行，不合格拒绝；产件时在步骤内、结果事务之外执行，事务内只写入。
- 启动时按代码同步：由 api 比对代码声明与已生效的声明出变更计划，无损项自动生效，影响旧件、删除产品、改名经用户确认后执行，确认前只冻结该产品；没有停用状态（ADR-0043）。

### 3. 条件结构（档位与查询共用）

```ts
Condition = { attribute: string; op: "EXISTS"|"EQ"|"IN"|"NOT_IN"|"RANGE"|"CONTAINS"|"LENGTH"; value: … }
```

- `value` 按 `op` 判别：`EQ` 单值（用于 `LIST` 时是整个数组，按 jsonb 相等比较，有序：元素与顺序都相同才满足；M12 阶段 2b，册位条件用它比层名、状态名、锚点名，ADR-0042 §9，实现在 `modules/items/domain/conditions.ts`，agent 裁决 2026-12-13）、`IN / NOT_IN` 数组、`RANGE { min?, max? }`、`CONTAINS` 单值（用于 `LIST`）、`LENGTH { min?, max? }`（用于 `STRING`、`LIST`）、`EXISTS` 无值。
- 服务端按属性类型校验 `op` 与 `value` 是否适用；路径可经来源角色（如 `lead.rarity`，最多 4 层，不能经多件角色）。
- 缺失属性不满足任何约束。

### 4. 档位阶梯

- 每档 `{ id, title, groups: Condition[][] }`：组间「或」，组内「且」；阶梯有序，件归入第一个满足的档，都不满足为 `UNGRADED`。
- 档位 id 是游戏数据字符串（不进 OpenAPI 枚举）；保留值 `UNGRADED`（未分级）与 `PENDING`（待判定：运行时阶梯因代码变化失效时，件为待判定，同时报配置问题）不能用作档位 id。
- 上限：每产品 50 档、每档 8 组、每组 20 条、合计 2000 个值。
- 代码可给默认阶梯（`default_grades`）；运行时配置整体覆盖（不合并），可「回到代码默认」；运行时删除过的档位 id 成墓碑不能复用，代码默认里的档位 id 不进墓碑。
- 曲线（分配算子与导出器的参数，ADR-0026）按档位匹配时，所引用的档位必须在该产品的 `default_grades` 中：装配时校验；保存阶梯时缺少被引用的档位 → 422 `GRADE_REFERENCED_BY_CURVE`。两处都读分配算子与导出器声明上的 `curves` 元数据（SDK 曲线辅助函数自动带上，ADR-0027，agent 裁决，M3）。
- **档位存在件上**：建件即判；保存阶梯时在同一事务内重判全部件（含已删除）；代码默认变化时启动重判；永久清除某件时，在同一事务内重判以它为来源的件（来源属性随之缺失，用户 2026-11-29「按建议」）；派生件可能在库（恢复件只要求来源不在回收站，已清除的来源显示为 `{ id, purged: true }`，ADR-0020 §3，M5 审查）。
- **生效规则存在阶梯行上**：每个产品始终有一行 `items.grade_ladders`（启动时由 `items` 补齐，无规则也建，`source = NONE`），存当前生效规则的快照与摘要；建件一律从锁住的行读规则，不读进程内存的代码默认；找不到行直接报错。
- 启动重判只由 api 进程执行：`FOR UPDATE` 阶梯行 → 比对代码默认的摘要 → 不同才写入新快照并重判；worker 不重判。
- 重判、建件判档与产件的 `matched` 判定共用同一个条件编译器（编译成 SQL），不另写 JS 求值器；建件后在同一事务内对新件执行 `UPDATE … CASE`，`matched` 用冻结快照编译成 `SELECT id, (CASE …) = target`。重判把条件编译成单条 SQL（`UPDATE … CASE`），不逐件跑 JS；性能门槛「十万件 ≤ 5 秒」写成测试，超出再改为 Job（先改本 ADR）。
- 竞态：建件对该产品的阶梯行加 `FOR SHARE`、保存阶梯与启动重判加 `FOR UPDATE`，保证新件不会带着旧规则的档位提交。建件的锁序固定为：阶梯 `FOR SHARE` → 插入件与来源 → 台账 upsert；结果事务里不再锁来源件（原料在受理时已锁住）。全平台锁序为 阶梯行 → 件 → 册行 → 格：永久清除件要重判派生件，所以先按 `(game_id, product_id)` 排序对涉及的阶梯行 `FOR SHARE`，再锁件（ADR-0020 §3，M5 审查）。
- 条件编译的类型守卫：一切转换都放在 `jsonb_typeof` 守卫内，值的类型与声明不符按「缺失」处理（原型期改属性类型后旧件不致让查询或重判报错）；数字的 `EQ / IN` 用 jsonb 比较；可选属性缺值时不写这个键（不存 JSON `null`），`EXISTS` 语义唯一。
- 待判定（`PENDING`）期间，受理带该产品 `target_grade` 的 Job 一律拒绝（409 `GRADE_LADDER_PENDING`）。
- 阶梯资源 `/grade-ladders/{product_id}`：`GET`（含 `source: CODE | RUNTIME | NONE` 与代码默认，便于对比）、`PUT`（`If-Match`）、`DELETE`（回到默认）、`POST :preview`（试算：同一判定只计算不落库，返回新旧各档件数与变档样本）。

运行时编辑（agent 裁决，M5）：
- 保存（`PUT`）与回到默认（`DELETE`）同一事务：`FOR UPDATE` 锁阶梯行 → 校验（`GRADE_*` 错误码、上限、墓碑、`GRADE_REFERENCED_BY_CURVE`）→ 写快照（`source = RUNTIME` 或回到 `CODE` / `NONE`）→ 墓碑写入 `items.grade_tombstones` → 重判该产品全部件（含已删除）。
- `ETag` 是生效快照与代码默认摘要的哈希：代码默认变了，旧 `ETag` 即失效（ADR-0009）。
- 试算与保存用同一个条件编译器：一条聚合 SQL 同时算新旧阶梯下各档件数，一条 SQL 取变档样本；不落库、不加 `FOR UPDATE`。
- 运行时阶梯因代码变化失效（引用的属性消失、类型不符等）时，该产品的件判为 `PENDING`，并由配置检查器报 `GRADE_LADDER_INVALID`（ADR-0013 §3）；修好或回到默认后恢复。
- 性能门槛「十万件 ≤ 5 秒」对保存（L3）与试算（L5）各写一个 perf 测试（回到默认 L4 与保存走同一重判 SQL）；保存期间同产品建件被 `FOR SHARE` 挡住，最长约等于这个门槛。
- perf 测法（M5 审查）：L3 经 HTTP 端到端计时（含墓碑、审计、`ETag`）；数据十万件、其中 10% 已删除；阶梯取上限形状（约 50 档 × 8 组 × 20 条，合计约 2000 个值），大多数件落 `UNGRADED`；若实现优化为只改有变化的行，测试改为在两套让大部分件换档的阶梯之间来回切。L5 用同一数据集。perf 只由主 agent 单独运行，不与其他测试并行。
- 判档 SQL 的形状（M5 实测，agent 裁决）：每条来源路径 `LEFT JOIN` 一次，每个（路径, 属性）的类型守卫与标量在 `OFFSET 0` 围栏子查询里只算一次，叶子读这些列，按档序 `CASE` 取首个命中；单件角色多来源时按件取最小档序。判档语句前以 `set_config('jit', 'off', true)` 关闭 JIT：上限阶梯的计划代价会触发 JIT，编译 400 个子计划与巨大 `CASE` 要上百秒，而关掉后十万件约 1–4 秒。旧写法（每组一个 `EXISTS`）留作差分测试的参照（`grading-equivalence.test.ts`）。前提：件的属性与来源创建后不变；数据库排序规则是确定性的。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 属性类型由游戏自定义 | 前端与查询无法通用处理 |
| 档位读时计算 | 列表按档位筛选与计数要扫全量 |
| 档位规则用字符串 DSL | 用户裁定「不露 DSL」，且无法类型化 |

## 后果

- 前端一个 `attributeColumn(attr)` 与一个条件构建器覆盖所有游戏。
- 改阶梯是一条批量 SQL，十万件以内由性能测试守住。

## 依据

- 需求基线 §2.2、§2.3、§4.1 #2、§9；ERP3 ADR-0017、0024、0026、products README。
