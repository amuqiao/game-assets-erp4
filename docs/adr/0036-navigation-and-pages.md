# ADR-0036：导航与页面清单

- 状态：已采纳（2026-11-29，用户「按建议」）；2026-12-10 列表展开与 Job 树默认隐藏内部子 Job、可勾选显示（用户「默认隐藏，可勾选显示」）
- 日期：2026-11-28

## 背景

ERP3 第三版导航经用户确认（「同意,按照建议 ,先做原型」）：首页 + 生产 / 素材 / 编排 / 设置，最多两级，顶栏切游戏。本轮裁定：算子页改为只读说明；导入只对声明 `importable` 的产品开放（2026-12-12 改，ADR-0042 §12）；曲线只服务自动分配；失败 Job 可标记已处理（需求 §9）。

## 决定

### 1. 导航

```text
首页
生产    ▸ 新建生产 / 游戏工作台（本机按游戏显示） / 生产记录 / 定时生产
素材    ▸ 素材库
编排    ▸ 册
设置    ▸ 产品与档位 / 算子 / 游戏接入 / 试玩分享 / 回收站 / 操作记录 / 系统状态
```

最多两级；顶栏切游戏；新增页面先定属于哪一组。`n` 在任意页打开新建生产（ADR-0034 §5）。

### 2. 页面清单

| 页 | 模板 | 要点 | 主要资源 |
| --- | --- | --- | --- |
| 首页 | 卡片块页 | 待处理（未处理的失败 Job、未填满的草稿册、配置问题、暂停的定时、待确认的游戏下线计划）、进行中、最近产出、快捷生产（预设）、继续上次的册；只放链接；各块独立加载，空块折一行 | jobs、albums、config-issues、schedules、items、presets、game-retirements |
| 新建生产 | 列表页标题区 + 左右分栏 | 先选产品 → 只列能产出它的 Job 类型与预设 → rjsf 参数表单 → 执行方式（一次性 / 重复 / 条件）→ 提交前检查 | products、job-types、presets、items:search、grade-ladders、image-evidence、jobs（含 `validate_only`）、schedules（含 `validate_only`；未来几次时间前端算） |
| 生产记录 | 列表页（可切卡片） | 默认只显示根、可展开子；根与展开的子都默认只显示公开类型（`visibility`），勾选「含内部类型」才显示内部子 Job（构造、精测、生图、写故事等纯子步骤）；筛选类型、状态、时间、来源、含子、按件反查、已处理；批量重试 / 取消 / 标记已处理 | jobs、jobs:batch-retry、jobs:batch-cancel、jobs/{id}（批量标记已处理由前端逐个 `PATCH`）、items:search（一页产出的缩略图与标题，按 `outputs.first.ref_id` 一次批量取） |
| Job 详情 | 详情抽屉 | 产出（候选排名）、输入件、过程（尝试、步骤、子树；子树默认不显示内部类型的 Job，勾选「显示内部子 Job」才显示，当前 Job 总在）、失败、参数与结果、费用、操作记录；重试、以此参数再生产、取消、标记已处理 | jobs/{id}、attempts、jobs（子树）、items:search、image-evidence、jobs/{id}/files、audit-records |
| 游戏工作台 | 卡片页 | 开发服务按当前游戏展示已构建的工作台和子页。静态页面在新标签打开，不增加侧栏层级。仅加载仓内受信源码构建的本机目录，禁止注册任意网址或上传脚本 | `pnpm studios:build` 按游戏声明的 `studios` 生成的清单（ADR-0027 §2） |
| 定时生产 | 列表页 | 只管理不新增；默认不显示已完成的一次性定时；系统定时折叠在页末 | schedules |
| 定时详情 | 详情抽屉 | 规则、Job 与参数、条件、状态与暂停原因、执行记录、操作记录；修改（与新建同一表单）、暂停、恢复、立即执行、删除 | schedules/{id}、runs、audit-records |
| 素材库 | 列表页（可切卡片） | 产品页签（各带件数）→ 档位筛选（选中档位逐个显示在框内，不折叠）、属性条件、属性列（可点表头按属性、名称、档位、创建时间排序；档位按阶梯高低，未分档在最后）；批量删除 / 下载 / 对比 / 导出 CSV（前端生成）；`importable` 产品的页签有「导入」；音频件可试听（波形、空格试听，ADR-0042 §12，M11） | items:search、items:count、items:batch-delete、items:export（原件 ZIP）、items:import |
| 件详情 | 详情抽屉 | 头部与关键属性、原件（图 / 结构 / 原文）、报告（结论 + 各步原地展开）、全部属性（收起）、来源与去向、操作记录；试玩、下载、复制引用、用它生产（ADR-0034 §8） | items/{id}、lineage、content、report、items:search（派生件）、album-placements、jobs、play-shares、audit-records |
| 报告整页 | 整页 `items/$itemId/report`（件详情报告右上「整页」） | 产出它的 Job 一行、结论、各步展开与跳步导航，可定位到某一步（ADR-0034 §8） | items/{id}、report、jobs/{id}、job-types |
| 册 | 列表页（可切卡片） | 填充进度、册位数；新建（册位模板 × N，必选交付导出器，ADR-0042 §9）、复制、删除；点行直接进册编辑（ADR-0034 例外） | albums |
| 册编辑 | 编辑器 | 册位地图（红黄绿）、册位列表 + 选中格面板（候选、放入、替换、移出、试玩）；自动分配 → 方案预览（前端组合 Job 结果、格与 `items:search`）→ 应用；发布 / 撤回；导出（问题定位到格）；设置册位 | albums/{id}、cells、candidates:search、:set-slots、:set-cells、:allocate、jobs/{id}（方案 = 分配 Job 结果）、items:search、:apply-plan、:export、jobs/{id}/files（检查类均用 `validate_only`） |
| 产品与档位 | 列表页（可切卡片） | 产品属性声明、来源角色、档位阶梯编辑（条件构建器、试算、回到默认）、各档件数；详情在抽屉 | products、grade-ladders、items:count |
| 算子 | 列表页（只读） | 偏好与分配算子说明（用于哪里、默认；偏好内嵌在 Job 类型里，「用于哪里」前端按 Job 类型反推）；生图与音频供应商设置各一节 | job-types、allocators、image-settings、audio-settings（M11） |
| 游戏接入 | 列表页 | 游戏信息与各类注册数量、Job 类型说明书（入参字段表、调用关系、失败码）、配置问题 | games、products、job-types、presets、players、exporters、error-codes、config-issues、schedules |
| 试玩分享 | 列表页 | 列表与撤销；分享只从件的「试玩」创建；默认只列 `PLAY`，可按用途筛出预览分享（预览在 10 分钟内按「件 × 试玩器」复用，ADR-0029 §3，agent 裁决，M4） | play-shares |
| 回收站 | 列表页 | 件与册；批量恢复、永久清除（输入确认文字） | trash-entries |
| 操作记录 | 列表页 | 筛选、按请求串联、前后差异、导出、保留期设置 | audit-records、audit-settings |
| 系统状态 | 卡片块页 | 服务、系统定时健康、配置问题；「平台维护」一节：平台级定时的健康与最近的平台 Job（用户裁定：平台级记录在此查看，操作记录页另有「平台」范围筛选） | system-status、schedules、config-issues |

- 表格 / 卡片切换只在标「可切卡片」的对象列表；其余列表只用表格（用户裁定，需求 §9）。
- 每个详情抽屉另有整页路由 `/games/$gameId/<kind>/$id`（ADR-0034 §4）；列表页无面包屑，只有详情整页有。
- 精确的接口对应见 ADR-0040 §3（含产品详情、Job 类型说明书等抽屉）。

### 3. 确认方式

新页面、导航或交互模型变化：先用真实代码做样板切片（代表页面与抽屉），用开发库真实数据截图给用户确认，再铺开。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 恢复 ERP3 第一轮的「仓库」「扩展点」 | 用户否决过 |

## 后果

- 17 项（页面与详情抽屉），每项一个模板。

## 依据

- 需求基线 §6.2、§6.5、§9；ERP3 ADR-0030 第三版。
