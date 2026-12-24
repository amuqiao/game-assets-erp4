# ADR 索引

先按主题找主管 ADR。跨游戏约束写在这里，单款游戏的算法与取舍回到[各游戏入口](../README.md)。

写法（段落、头部、状态、篇幅）见 [ADR-0002 §5](0002-docs-and-decision-flow.md#5-adr-写法)，平台与游戏内 ADR 相同。只写当前结论，单份尽量短；实施偏差写进交付说明或路线图，不写进状态行。命名 `NNNN-英文短名.md`，标题 `ADR-NNNN`。

**状态**：`待议`（未起草）→ `草稿`（已起草，待审查与确认）→ `已采纳`（用户确认）。

## 起草模板

复制 [ADR 起草模板](template.md) 到新的 `NNNN-英文短名.md`。平台用 `ADR-NNNN`，游戏内用各自的编号前缀，例如 `B2-NNNN`。状态和决策流程见 [ADR-0002](0002-docs-and-decision-flow.md#5-adr-写法)。

采纳后在状态行记录确认日期，例如 `已采纳（YYYY-MM-DD，用户「按建议」）`。实现任务与排期写入[路线图](../roadmap.md)。决策发生变化时，修订原 ADR，历史通过 Git 查看。

## A. 总体

| ADR | 标题 | 管什么 | 状态 |
| --- | --- | --- | --- |
| [0001](0001-positioning-and-paradigm.md) | 定位、全栈 TS 与模块化单体 | 系统是什么、为谁、三类参与者、为何全栈 TS、自研登记 | 已采纳 |
| [0002](0002-docs-and-decision-flow.md) | 文档体系与决策流程 | 文档清单（含 `docs/README.md` 索引）、三个稳定层级、改动门槛（唯一出处）、ADR-0040 的效力、裁决流程 | 已采纳 |
| [0003](0003-repo-structure-and-dependencies.md) | 仓库结构与依赖规则 | pnpm workspaces、包与 `exports`、apps / packages（含 `api-types`）/ modules / games 布局、dependency-cruiser 规则 | 已采纳 |
| [0004](0004-tech-stack.md) | 技术栈与依赖准入 | 每类能力选哪个库、版本核实、引入门槛与许可 | 已采纳 |

## 总纲

| ADR | 标题 | 管什么 | 状态 |
| --- | --- | --- | --- |
| [0041](0041-fullstack-layers-and-contracts.md) | 全栈分层、五道合同与职责划分（总纲） | 采用的成熟范式与参考、五道合同、前后端职责表、接口准入五条、有序对接顺序 | 已采纳 |

## B. 前后端对接

| ADR | 标题 | 管什么 | 状态 |
| --- | --- | --- | --- |
| [0005](0005-api-contract.md) | 接口合同与生成链路 | OpenAPI 唯一合同、zod → OpenAPI → `packages/api-types`、离线导出与漂移检测、前后端角色协商流程 | 已采纳 |
| [0006](0006-api-guidelines.md) | 接口规范：Zalando 基准与偏差 | 命名、JSON、枚举、时间、id、版本、排序数组、偏差白名单（无前缀、单例路径、注册标识、分页参数、自定义头）、OpenAPI 规则测试 | 已采纳 |
| [0007](0007-list-query-count.md) | 列表、查询、计数与分页 | 页码分页、排序、类型化筛选、按属性查询（`:search` 与条件结构）、计数 | 已采纳 |
| [0008](0008-errors-and-validation.md) | 错误、校验与提交前检查 | problem+json、错误注册表、字段级错误、`validate_only`、前后端校验分工 | 已采纳 |
| [0009](0009-concurrency-idempotency-batch.md) | 并发控制、幂等与批量 | 不透明 `ETag` / `If-Match`、`Idempotency-Key`、期望值防冲突、207（每项保存点）与原子批量 | 已采纳 |
| [0010](0010-actions-and-availability.md) | 资源动作与「能否操作」 | 自定义方法、对象动作 Job（202）、`actions` 固定结构、与受理同一判定 | 已采纳 |
| [0011](0011-words-and-registry-data.md) | 词的归属与注册数据 | 游戏词、平台枚举中文、错误说明各归谁；注册数据是普通资源，不做目录旁路 | 已采纳 |

## C. 后端架构

| ADR | 标题 | 管什么 | 状态 |
| --- | --- | --- | --- |
| [0012](0012-module-map.md) | 模块地图与边界 | 限界上下文、各模块职责与表名、依赖顺序、跨模块协作与行锁 | 已采纳 |
| [0013](0013-layering-and-assembly.md) | 模块分层与注册装配 | 五层按需、用例一个文件、`defineModule`、两段装配、装配校验、引用检查器、回收站种类 | 已采纳 |
| [0014](0014-job-engine-core.md) | Job 引擎：受理、状态与对账 | DBOS 分工、叶子 / 编排、受理事务、冻结执行依据与代码指纹、状态副本、输出合同、唯一的 DBOS 定时（对账、心跳、扫描）、DBOS 边界 | 已采纳 |
| [0015](0015-job-tree-retry-cancel.md) | Job 引擎：父子、批量、重试与取消 | 子 Job 等待机制（专项对抗审查）、复用、批量冻结与容忍度、两层重试、取消递归、CPU 计算 | 已采纳 |
| [0016](0016-data-and-transactions.md) | 数据访问、事务与迁移 | 同库与 schema 划分、Drizzle + node-postgres、`Tx` 与入口开事务、迁移、id 与时间 | 已采纳 |
| [0017](0017-schedules.md) | 定时生产 | 由 jobs 定时驱动的扫描、宽限与时区、条件、不叠加与自动暂停、系统定时归属（含平台级） | 已采纳 |
| [0018](0018-files-and-storage.md) | 文件、对象存储与原件生命周期 | 内容寻址、原件台账、下载、上传、原件回收、证据过期 | 已采纳 |
| [0019](0019-images-and-cost.md) | 生成服务：图像与文本 | 生图：供应商与假供应商、只买一次台账、结果未知、购买熔断、证据、费用记在尝试上与根汇总；文本：`texts` 模块、`texts.generate`（结构化输出、首版不计费）、供应商与模型能力、每游戏扩写设置 | 已采纳 |
| [0020](0020-delete-and-trash.md) | 删除与回收站 | 软删除与代次、引用检查与持有者、恢复与清除顺序、跨模块回收站 | 已采纳 |
| [0021](0021-audit-log.md) | 操作记录 | 记录端口、`AuditAction` 枚举、before/after、请求串联与来源、筛选导出、保留期 | 已采纳 |
| [0022](0022-config-logging-observability.md) | 配置、日志与可观测 | 配置分层与严格校验、pino 上下文、脱敏、调用链（是否接 OTel） | 已采纳 |

## D. 业务模型

| ADR | 标题 | 管什么 | 状态 |
| --- | --- | --- | --- |
| [0023](0023-products-attributes-grades.md) | 产品、属性与档位 | 属性类型、媒体类型、内容校验、档位阶梯、条件结构（与查询共用）、重判（单条 SQL）、行锁与试算 | 已采纳 |
| [0024](0024-items-lineage-thumbnails.md) | 件、来源与缩略图 | 建件、来源角色与来源链、推荐、缩略图沿来源、下载 | 已采纳 |
| [0025](0025-production-batch-preference.md) | 产件、批量、偏好与算子 | 产件 1..N、选交、偏好排名、目标档位、平台保留参数键、批量计划；算子（可替换实现）的范围 | 已采纳 |
| [0026](0026-albums-allocation-export.md) | 槽位册、自动分配、曲线与导出 | 册 / 册位 / 格、修订号、发布、候选、分配方案与应用校验、难度曲线（分配与导出的参数）、通用 ZIP 与游戏导出器 | 已采纳 |
| [0042](0042-content-products-and-delivery-albums.md) | 精品游戏内容：风格、素材与宣发产品，册即交付包 | 七个平铺声明的产品（风格：参考图、画风；游戏素材：皮肤图、界面图、组图、音频（按 `type` 分音效、音乐、语音）；宣发：宣发图）；参考并入原料、根 Job 授予摘要、生成模块按摘要读取；`measure_content` 服务端量属性；`audio` 模块（Interactions API、模型能力字典）、48 kHz WAV 规范格式与编解码依赖；册固定交付导出器（导出可投影）、册位规格与条件、槽位清单与 `:apply-manifest`；交付转 MP3；九宫格与状态通道；可导入产品；文案、字体不进 ERP4；延后项 | 已采纳 |
| [0043](0043-product-lifecycle.md) | 产品生命周期：声明变更先出计划，确认后执行 | 已生效声明与变更计划、无损自动生效、影响旧件 / 删除 / 改名 / 重校需确认、只冻结该产品、`products.apply` Job、`formerly` 改名、取消停用、产品不设版本 | 已采纳 |
| [0044](0044-engine-neutral-asset-pack.md) | 引擎无关的素材交付格式 | 交付源素材、引擎各自导入；`erp4.asset-pack` 1.0（包头、条目、标准块、坐标约定、版本与扩展规则）；SDK 的 schema、示例与 `readAssetPack`；平台导出器 `asset-pack` 与产品的 `delivery` 映射；清单加 `target`、`part`、`variant`；游戏导入器的责任；不合图集、不转运行时编码 | 已采纳 |
| [0045](0045-model-asset-lifecycle.md) | 三维生产资产的归属与生命周期 | 平台与游戏边界、建模器发布包、模型、配方、出图、换版与移除 | 已采纳，扩展另议 |
| [0046](0046-blender-execution.md) | 建模代码发布与 Blender 执行边界 | 源码发布、隔离执行、授权撤销与故障恢复 | 已采纳，扩展另议 |
| [0047](0047-on-demand-export.md) | 按需取用资产与正式交付 | 原件下载、模型交接包、册发布、CLI 和纯函数工具 | 已采纳 |
| [0048](0048-production-flow.md) | 生产能力与 Job 编排可视化 | 规格矩阵、Job 示例、执行记录 | 已采纳 |

## E. 游戏

| ADR | 标题 | 管什么 | 状态 |
| --- | --- | --- | --- |
| [0027](0027-game-sdk.md) | 游戏 SDK 与声明 | `defineGame`、声明内容、装配校验、错误码、游戏上下文、SDK 导出面（含曲线纯函数） | 已采纳 |
| [0028](0028-shared-rules-determinism.md) | 规则两端共用与确定性 | `src/shared` 与 `src/server`、tsconfig 与全局限制、确定性要求、游戏测试 harness | 已采纳 |
| [0029](0029-players-and-play-gateway.md) | 试玩器、预览器与试玩网关 | Phaser 试玩器构建与入口、sandbox iframe 消息协议、预览用途、本机与局域网只读网关、分享令牌 | 已采纳 |
| [0030](0030-first-games.md) | 首批游戏 | example（测试与模板）、card-lab、pixel-bus 的范围与验收 | 已采纳 |

## F. 前端

| ADR | 标题 | 管什么 | 状态 |
| --- | --- | --- | --- |
| [0031](0031-frontend-architecture.md) | 前端架构与数据层 | 目录分层、路由与整页详情路由、API 客户端、TanStack Query、缓存与轮询、依赖规则 | 已采纳 |
| [0032](0032-page-paradigm-and-components.md) | 页面范式与组件复用 | Ant Design Pro 结构、四个薄封装与列表钩子、自写部件白名单、四种页面模板、滚动与吸顶、组件准入 | 已采纳 |
| [0033](0033-forms.md) | 表单与参数表单 | antd Form、rjsf 参数表单、选件器、条件构建器（spike 与备选）、时间规则组件 | 已采纳 |
| [0034](0034-list-detail-drawer.md) | 列表、详情与抽屉交互 | 工具栏、表格 / 卡片（只限对象列表）、多选与批量栏、网址同步、抽屉历史、键盘 | 已采纳 |
| [0035](0035-visual-tags-terms.md) | 视觉、标签与术语 | 主题与品牌、六类标签、数字与时间显示、术语表 | 已采纳 |
| [0036](0036-navigation-and-pages.md) | 导航与页面清单 | 导航分组、每页用哪个模板、页面与接口的对应 | 已采纳 |

## G. 质量与运行

| ADR | 标题 | 管什么 | 状态 |
| --- | --- | --- | --- |
| [0037](0037-testing.md) | 测试策略 | 六层（harness 并入 integration）、testkit、竞态用例、OpenAPI 规则与漂移测试、Playwright 布局检查与截图自查 | 已采纳 |
| [0038](0038-local-run-cli-seeds.md) | 本机运行、CLI 与种子 | `run.sh`、Compose、进程管理、CLI 与 AI 助手、开发命令与种子数据 | 已采纳 |
| [0039](0039-security-and-cost.md) | 安全与费用边界 | 本机监听与 `Host` / `X-Client` 防护、网关 CORS、密钥、付费调用授权 | 已采纳 |

## H. 接口清单（最后写）

| ADR | 标题 | 管什么 | 状态 |
| --- | --- | --- | --- |
| [0040](0040-api-inventory.md) | 接口清单与页面映射 | 按模块列出全部资源与操作（方法、路径、主要参数、响应、错误码、对应页面），由前端角色与后端角色协商产出 | 已采纳 |
