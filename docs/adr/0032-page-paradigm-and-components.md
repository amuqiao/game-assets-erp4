# ADR-0032：页面范式与组件复用

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

ERP3 工作台 38,185 行，大于整个后端；对象描述引擎加自写部件（列表工具栏、抽屉栈、表单渲染器、吸顶、列宽）导致四轮返工。用户要求「前端依赖成熟组件和范式」「以能够复用成熟组件为目标」，并在多轮反馈中确立 Ant Design Pro 的页面范式（页头固定含页签、主体唯一滚动区、表头吸顶、底部批量栏）。ProComponents 稳定版（2.8.10）只支持 antd 4/5，3.x 仍是 beta（npm 核实 2026-11-28）；用户裁定用 antd 6 原生组件按 Pro 的结构写。

## 决定

### 1. 组件准入顺序

antd 6 原生组件 → 成熟社区库（按 ADR-0004 准入：`@rjsf/antd`、`react-querybuilder` + `@react-querybuilder/antd`、`react-resizable`、`@tanstack/react-virtual`；二维码用 antd 自带的 `QRCode`）→ 四个薄封装、列表钩子与 §2 白名单部件 → 页面内组合。新增自写部件或超出行数上限，先改本 ADR。

### 2. 薄封装、列表钩子与自写部件白名单

| 封装 | 对应 Pro 组件 | 内容 |
| --- | --- | --- |
| `PageContainer` | PageContainer | 固定页头（标题、主操作、页签；面包屑只在详情整页）+ 主体唯一滚动区 |
| `ListTable` | ProTable 的表格部分 | 只吃 `dataSource / total / loading / columns`：antd `Table`（`tableLayout="auto"`）+ 页码分页 + 表头吸顶 + 列宽拖动（`react-resizable`）；不发请求 |
| `DetailDrawer` | Drawer 详情 | 抽屉内浏览（ADR-0034） |
| `StatusTag` | Tag / Badge | 五类标签规则（ADR-0035） |

- 数据由页面经 TanStack Query 钩子取（`useJobs(params)`），轮询与失效走 ADR-0031；网址 ↔ 列表参数由 `useListParams(route)` 钩子同步。
- 勾选、j / k 高亮、批量栏拆成 `useSelection`（跨页保留选中行，供 `actions` 判定）、`useRowCursor`、`BatchBar`，表格与卡片共用。
- 封装是组件组合，不是声明式引擎：页面直接写 antd 的 `columns`、`Form.Item`、`Descriptions.items`。每个封装 props ≤ 12、单文件 ≤ 300 行。
- 属性列只允许一个 `attributeColumn(attr)` 映射函数（游戏属性运行时才知道），是「每页显式列」的唯一例外。

**自写部件白名单**（只用 antd 组件与所列库）：

| 部件 | 位置 | 职责 | 行数上限 | 所用库 |
| --- | --- | --- | --- | --- |
| `ProductDirectory` | `components/item/product-directory.tsx` | 素材与生产共用的产品目录，含搜索与窄屏展开 | 110 | antd、ProductIcon |
| `JobFiles` | `components/content/job-files.tsx` | 生产记录、册导出与素材原件共用的文件列表，统一下载、长文件名换行与过期提示 | 60 | antd、@ant-design/icons |
| `Toolbar` | `components/list/` | 搜索、主筛选、筛选入口、排序、视图切换、列、常用视图的统一排布 | 200 | antd |
| `FilterChips` | `components/list/` | 已选条件与清除全部 | 100 | antd |
| `SavedViews` | `components/list/` | 常用视图（筛选 + 排序 + 视图）存本机 | 150 | antd |
| `CardGrid` | `components/list/` | 卡片网格，共用选择与高亮 | 200 | antd |
| `ColumnSetting` | `components/list/` | 列显隐 | 120 | antd |
| `BatchBar` | `components/list/` | 底部批量栏 | 120 | antd |
| `ReportAccordion` | `components/report/report-accordion.tsx` | 件详情里的报告（ADR-0023 §2）：结论块常显 + 各步一行（antd `Collapse`，标题与 `summary`，右侧角标「展开 / 收起」原地展开，内容展开时才渲染）+「全部展开 / 收起」与调用方给的额外按钮（整页） | 80 | antd |
| `ReportView` | `components/report/` | 渲染 `ReportDocument`，并按顶层块分出结论与步骤（`reportParts`，件详情与整页共用）；`ReportView` 画报告整页：结论 + 各步展开，顶部 antd `Anchor` 跳到各步（锚点条吸顶：横向 `Anchor` 会把高亮项滚回可见处，不吸顶时滚动被拉回；只滚动所在的滚动容器，不写浏览器历史），可指定一开始定位的步（不存在的步显示错误）；`SECTION` 递归，步里 `collapsed` 的节默认收起，`summary` 跟在节标题后；表头不折行、超宽横向滚动 | 240 | antd |
| `ReportImages` | `components/report/report-images.tsx` | 渲染报告的 `IMAGES` 块（ADR-0023 §2）：缩略图网格，点击放大（antd `Image.PreviewGroup`，同块左右切换）；`INLINE` 按像素放大、证据原图平滑缩放；`highlight` 强调色描边加「★」；证据已清理显示「原图已清理」；内嵌像素图在预览里按像素放大到视口约七成高；证据按报告所在页面经 `ReportGame` 给的游戏取图（用户 2026-12-06） | 100 | antd |
| `ChartView` | `components/report/` | 渲染报告的 `CHART` 与 `HEATMAP` 块（共用实例生命周期与主题；`HEATMAP` 的 option 在 `heatmapOption`，echarts 按需加 `HeatmapChart`、`VisualMapComponent`）：hook 负责 init / dispose、`setTheme`、ResizeObserver；数直接标在图上（ADR-0023 §2 的标注规则），不附数据表；懒加载，加载失败显式显示错误与 `summary`；tooltip 用 `renderMode: "richText"`（不拼 HTML，`note` 与 `name` 不会被当作标记）（用户 2026-12-03「按建议」） | 200 | echarts（按需引入，ADR-0004）、antd |
| `chartOption` | `components/report/chart-option.ts` | 纯函数：`CHART` 块 → ECharts option（同输入同输出，单元测试主测） | 250 | 无 |
| `heatmapOption` | `components/report/heatmap-option.ts` | 纯函数：`HEATMAP` 块 → ECharts option（两轴按格画、色带由调用方给；单元测试主测） | 120 | 无 |
| `LineageSteps` | `components/item/` | 来源链 | 150 | antd |
| `ProductionFlow` | `components/production/` | 任务编排和执行记录共用的只读关系图与节点详情，见 [ADR-0048](0048-production-flow.md) | 250 | antd、@xyflow/react、@dagrejs/dagre |
| `JsonTree` | `components/content/` | 原件「结构」折叠树 | 200 | antd |
| `AuditDiff` | `components/audit/` | 操作记录前后差异 | 150 | antd |
| `ReviewGrid` | `pages/audio/review-grid.tsx` | 声音用途与设计方向交叉定位，候选键只表达试听、选用与收藏。固定详情区和播放条共用全页试听上下文 | 250 | antd、原生表格、已有 Waveform |
| `PlayHost` | `components/play/` | 试玩 iframe 宿主、消息协议、二维码；按 `SIZE` 的宽高在列宽与视口高度内等比缩放、居中；件的「试玩」按钮与对话框拆在 `play-host-button.tsx`（`PlayButton`，件详情、素材库卡片、册编辑选中格、Job 产出四处共用；同产品有多个 `PLAY` 试玩器时为拆分按钮，ADR-0029 §1；agent 裁决，M4 F3）。行数门禁按文件量（目录里以 `play-host` 开头的每个文件各守 250 行），拆文件不是绕过：每个文件都量到 | 250 | `@erp4/sdk/play`、antd（`QRCode`，agent 裁决，M4）。`QRCode` 显式传 `color="#000"`、`bgColor="#fff"`（默认前景随主题、背景透明，暗色主题下是反色码）；组件测试用 `type="svg"`（jsdom 下 canvas 画不出）；内容超出容量会抛 `RangeError`，由调用方保证 URL 长度（M4 调研） |
| `ScheduleRuleEditor` | `components/schedule/` | 执行方式 ↔ cron 的界面与纯函数 | 250 | antd |
| `SlotMap` | `pages/album-editor/` | 册位地图（册位概览与跳转，agent 裁决，M3） | 150 | antd |
| `SlotRows` | `pages/album-editor/` | 虚拟化册位行，固定行高（agent 裁决，M3） | 300 | antd、@tanstack/react-virtual |
| `CallGraph` | `pages/game-integration/` | Job 类型调用关系（前端用全量 `/job-types` 算） | 200 | antd 与简单 SVG，不引图库 |
| `ItemPicker` | `components/forms/` | 选件器 | 250 | antd |
| `EvidencePicker` | `components/forms/` | 证据选择器（参数里 `x-ref EVIDENCE` 的字段：按 Job 列出未过期证据的缩略图，选中回填证据 id；agent 裁决，M4） | 150 | antd |
| `ConditionBuilder` | `components/forms/` | 条件构建器适配（react-querybuilder，ADR-0033） | 300 | react-querybuilder |
| `ParamsForm` | `components/params-form/` | RJSF 外壳与引用控件、参数 schema 到 uiSchema 的唯一投影处（ADR-0033） | 200 | @rjsf/antd |
| `VariantField` | `components/params-form/` | 用一个下拉框选择具名分支，其字段与校验由 RJSF 处理 | 80 | @rjsf/antd、antd |
| `TuningTemplate` | `components/params-form/` | 根调参字段折叠区，保留 antd 对象模板 | 60 | @rjsf/antd |
| `CopyRef` | `components/` | 复制引用 | 80 | antd |
| `FrameView` | `components/content/` | 横条原图按帧切开、标 1…N（界面图按状态通道的状态名标注），可叠网格与脚底基线；按像素放大、不平滑；背景棋盘格 / 深 / 浅切换（ADR-0042 §12，M11 阶段 2a） | 200 | antd |
| `FramePlayer` | `components/content/` | 序列帧播放：播放、暂停、循环、单步前后、速度（默认 8 fps，只在预览里，不保存）；洋葱皮（上一帧半透明叠在下面）（ADR-0042 §12，M11 阶段 2a） | 200 | antd |
| `FrameCompare` | `components/content/` | 2–4 件序列帧并排、同一时钟同步播放（ADR-0042 §12，M11 阶段 2a） | 120 | antd |
| `LayerView` | `components/content/` | 分层横条的逐层与叠加查看：按着色约定实时上色（任选颜色、黑白红并排对比）、锚点标记、按锚点旋转（ADR-0042 §12，M11 阶段 2a+） | 200 | antd |
| `NineSlicePreview` | `components/content/` | 界面图的九宫格边距预览：浏览器原生 CSS `border-image` 按四个边距（`media.nine_slice` 指向的属性）切图，在最小、原尺寸、两倍与宽扁条几个尺寸下拉伸显示（ADR-0042 §12，M12 阶段 2b） | 120 | antd |
| `ItemThumb` / `GradeTag` / `ProductIcon` | `components/item/item-thumb.tsx` | 件的缩略图（无图时产品图标 + 分类色）、档位标签、产品图标；五个页面共用的纯展示（agent 裁决，M2） | 120 | antd、@ant-design/icons |

| `Waveform` | `components/content/` | 按 96 段峰值画 SVG 波形，可显示播放进度、点击定位、接缝标线（ADR-0042 §12，M11 阶段 3a） | 80 | antd |
| `AudioPlayer` | `components/content/` | 件详情原件区的播放：大波形 + 播放 / 暂停、时间、循环开关；经全页共用的试听上下文播放（同一时刻只响一个） | 200 | antd |
| `AudioToggle` | `components/content/` | 行内与缩略格的播放 / 暂停小按钮，经同一个试听上下文；列表、对比、证据、选件弹窗共用 | 80 | antd、@ant-design/icons |
| `ReportAudio` | `components/report/` | 报告 `AUDIO` 块：每段一行标签 + `AudioToggle` + 时长 | 120 | antd |

矩阵、原件与报告试听共用一个原生 `<audio>`（`preload="none"`）。精修弹窗按需加载 WaveSurfer 和 Web Audio，打开先停止矩阵播放，关闭释放上下文。界面图九宫格边距预览（ADR-0042 §12）实现时登记进本表。

行数上限按文件计：位置写到目录时，部件的文件名以部件名的 kebab-case 开头（`ConditionBuilder` → `condition-builder.tsx`，拆出的行编辑与组编辑为 `condition-builder-value.tsx`、`condition-builder-group.tsx`），每个文件各守上限；由 `tooling/test/unit/component-lines.test.ts` 按本表检查。

### 3. 四种页面模板（每页只用一种）

| 模板 | 结构 | 用于 |
| --- | --- | --- |
| 列表页 | `PageContainer`（标题 + 至多 1 主操作 + 可选页签，无面包屑）→ 主体：`Toolbar` → `FilterChips` → `ListTable` 或 `CardGrid` → `BatchBar` | 生产记录、定时生产、素材库、册、设置各页 |
| 详情 | `DetailDrawer` 或整页路由（整页带面包屑）：头部（缩略图、名称、状态、短码、主操作）→ 平台信息紧凑表 → 分节 内容 / 关系 / 历史；件详情的头部下是关键属性条，内容是原件、报告（结论 + 各步原地展开）与收起的全部属性（ADR-0034 §8） | 件、Job、产品、定时任务、Job 类型 |
| 编辑器 | `PageContainer` → 左主体 + 右选中项面板 | 册编辑、音频工作台 |
| 卡片块页 | `PageContainer` → 各自独立加载的卡片块，空块折一行 | 首页、系统状态 |

新建生产用列表页标题区。先按产品查看生产方式和适用范围，选中后在右侧展开参数。宽屏按产品、生产方式、参数三列排列，保留当前选择。窄屏沿用产品横栏，方式列表和参数逐级切换。点击面包屑的「选择生产方式」返回该产品的完整方式列表。修改定时任务时固定任务类型。

### 4. 滚动与吸顶

- 音频工作台固定播放条，显示正在试听的动作、方向、素材名和选用状态。进度用分、秒和百分之一秒显示，短于 1 秒时同时显示毫秒。暂停时定位保留暂停，连听时显示当前段与总段数。矩阵和当前声音面板各自滚动，窄屏将连听和音量收入更多设置。详情按需展开，动作列和方向表头固定。
- 列表页页头（含页签）固定在滚动区外；主体是唯一滚动区，工具栏与已选条件在主体里随内容滚动（Pro 范式，与 ERP3 最终裁定一致）。
- 表头单元格 `position: sticky; top: 0`，不测量高度。
- 列表页（`ListTable`）禁止 antd `Table` 的 `scroll.x`、`scroll.y` 与 `sticky`（报告里的小表格不吸顶，可以用 `scroll.x` 让表头不折行，ADR-0023 §2）：前者让 `.ant-table-content` 成为滚动盒，表头吸顶失效；后者把表头拆成第二张表、按测量对齐，会跳动错位。宽表由主体横向滚动。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| ProComponents 3.x beta | beta 依赖 |
| 降回 antd 5 + ProComponents 2.8 | 大版本回退；用户已确认 antd 6 |
| 对象描述引擎 | ERP3 返工根源 |

## 后果

- 新增一类对象 = 写一个页面目录，代码量与页面复杂度成正比；自写面以白名单为界。
- ProComponents 3.x 稳定后可评估替换四个封装（接口形状已对齐）。

## 依据

- 需求基线 §6.3；ERP3 提交 `b236b94`（Pro 页面范式）、`apps/board` `data-table.tsx`（`scroll.x` 使表头吸顶失效）、ADR-0036 背景；npm 核实 `@ant-design/pro-components`、`@rjsf/antd` 6.11.1（antd `^5 || >6.3.5`）、`@react-querybuilder/antd` 8.29.0（antd `>=5.11.0`）、`react-resizable` 4.0.2。
