# 路线图

本文写 ERP4 的里程碑、每个里程碑的范围与验收、当前计划与待议事项。需求见[需求基线](requirements.md)，设计见 [ADR 索引](adr/README.md)，接口与里程碑归属以 [ADR-0040](adr/0040-api-inventory.md) 的「里程碑」列为准。

> 已确认（2026-11-29，用户「按建议」）。各项验收进度见里程碑总表，最近一轮见[内容生产与交付收口](#内容生产与交付收口)。

## 1. 当前状态

| 项 | 状态 |
| --- | --- |
| 设计与原则 | [需求基线](requirements.md)、[架构总览](../ARCHITECTURE.md)与 [ADR 索引](adr/README.md) |
| 接口合同 | 已推进到 M16，以 [`tooling/contract-milestone.ts`](../tooling/contract-milestone.ts) 为准 |
| 游戏接入验证 | Pixel Bus 已走通关卡生产、发布、导出和试玩。Pixel Bus 的素材册按产品选件，交付图片、程序动效与音频，合同外储备件只随包附带。具体修订与验证见[内容生产与交付收口](#内容生产与交付收口) |
| 属性与报告 | [ADR-0023](adr/0023-products-attributes-grades.md#产品属性与产品报告的演进) 统一属性晋升与退役规则。Pixel Bus 的新关卡报告前置规格验收，首批 9 个诊断与预留字段退出关卡属性。 |
| 生产任务 | [执行依据与恢复](adr/0014-job-engine-core.md)按游戏包隔离。建模镜像在执行前核验，复合任务和编排子任务分开排队。图片和音频加工复用计算线程池。后续观察整单入库校验的主线程开销，以及连续多套建模时的排队和超时。 |
| 测试治理 | 单条用例独立运行，真实流程按场景组织。Web 未匹配请求在用例结束核对。全验按层报告慢文件，比较时固定并发。详见[测试规范](guides/testing.md)。 |
| ERP3 | 冻结，只作参考（`/Users/admin/Code/Game/other/game-assets-erp3`） |

## 2. 里程碑总表

| 里程碑 | 目标 | 主要游戏 | 样板确认 |
| --- | --- | --- | --- |
| M1 骨架与合同 ✅ | 五道合同的骨架与守护全部生效；引擎跑通夹具 Job；工作台壳 | example（夹具） | 工作台壳与系统状态页 |
| M2 生产与素材 ✅ | 卡牌实验产件与批量；生产记录、素材库、件详情 | card-lab、example | 素材库 + 件详情抽屉（列表与抽屉范式） |
| M3 册与导出 ✅ | 册、格、候选、自动分配、发布、导出 | card-lab | 册编辑页 |
| M4 Pixel Bus 链路 ✅ | 生图（假供应商）、线程池出关（测试算法）、曲线分配、导出器、试玩器与局域网网关 | 测试版游戏（测试算法） | 试玩宿主与预览 |
| M5 运营能力 ✅ | 定时生产、回收站、操作记录、档位编辑、批量操作、配置问题、开发命令 | 全部 | 新建生产的执行方式、操作记录 |
| B2 Pixel Bus 接入 ✅（2026-11-30） | 游戏接入验证，不是平台里程碑：正式游戏 pixel-bus 按真实规则与真实生图走通整条链路，缺的平台能力当场补（CPU 队列、多色假供应商、脚手架改类型名、游戏内 ADR） | pixel-bus | 无新页面；关卡详情与试玩截图自查 |
| M6 平台收口 ✅ | 入口与运行、测试规范与验收证明、游戏接入合同、整体收口（§3「M6–M8」） | pixel-bus、example | 无 |
| M7 Job 链路夯实 ✅（2026-12-03） | 失败分类、结果边界、截止从开跑起算、出队优先级、编排计算队列、停机恢复与独立 worker 恢复测试 | 全部 | 无 |
| M8 出关链路夯实 ✅ `bdc8a3b` | 单候选 CPU 秒门槛与确定性快照、结算核心常数优化（输出不变，约 14%）、子 Job 超时重算 | pixel-bus | 无 |
| B2-M Pixel Bus 机制密度 ✅（2026-12-03，`670204d`） | 游戏内迭代，不是平台里程碑：按 R51 改写，规格预设只按难度给、机制按密度可选叠加（Job 参数 `mechanisms`）、档位阶梯与机制正交；实测命中率与「基础关 + 机制」胜率并校准轻 / 中 / 重密度；盲发上限只沿见证判（骨架 5） | pixel-bus | 无新页面（Job 表单多一个参数） |
| R1 报告图表与按链路的报告 ✅（2026-12-03，`1ee3b35`、`e254fd0`） | 平台：`ReportDocument` 加 `CHART` 块与可收起的节，zod schema 归 `@erp4/sdk` 唯一定义并在入库前校验（`ITEM_REPORT_INVALID`），前端 `ChartView`（echarts 6.1.0）；Pixel Bus：报告按出关链路重排（结论 → 准入 → 底稿 → 摆机制 → 加难 → 精测 → 挑选 → 出件）、补传撤回步与机制明细、在途珠子改方块；完成后清空旧关卡并删除旧报告代码 | 全部（报告格式）、pixel-bus | 无新页面（件详情报告出图） |
| M9 游戏工具 ✅（2026-12-06，`3a21f40`） | 平台通用的「工具」合同：游戏声明同步纯函数工具（`defineTool`，对齐 MCP 工具规范），经 G10 列出、G11 调用，CLI 用 `erp4 api`，agent 用 `erp4 mcp`（stdio MCP）；一键插拔（一个工具一个文件 + `TOOLS` 一行，依赖规则 `game-tools-leaf`，合同与 CLI 不随工具变）；Pixel Bus 首个工具「画面读数」 | pixel-bus | 无（工作台不做工具页面） |
| M10 基建收口（进行中） | 合同清单单一来源（测试与文档不再手抄路径、计数与枚举全集，从 `openapi.json` 与 0040 推出）；测试不锁可调值（金样本与 perf 样本不读预设，测试集按当前区间放入）；模板 example 带示例工具、演练覆盖工具；超预算用例减负；文档漂移收口（§3「M10」） | 全部 | 无 |
| P-关卡页 关卡页原型（完成，2026-12-09） | 游戏内迭代 + 平台多试玩器基建：一个产品挂多个试玩器可选；四机制齐全的展示关；试玩器 2（竞品学习版，只学行为与时序，灰盒）与试玩器 3（二创，拼豆工坊）；关卡页表现合同（机制、状态机、动画槽、音效槽、令牌）供 Cocos / Unity 移植（§3「P-关卡页」） | pixel-bus | 试玩器 2、3 截图自查（无人值守） |
| M11 内容产品与音频（生产已接通） | 参考图、皮肤图、界面图、组图与切图、音频生产。旧音频产品迁移与首次真实供应商核对见 3c | pixel-bus | 件详情音频播放、算子页音频设置 |
| M12 册即交付包（2b 平台侧已接通） | 交付导出器、册位规格、条件与槽位清单；3b 语音包与真机核对待验 | pixel-bus | 建册、界面图边距预览 |
| M13 引擎无关的素材包（平台已接通，Pixel Bus 首页已接入） | `erp4.asset-pack` 的导出、读取与发布册图片投影，见 [ADR-0044](adr/0044-engine-neutral-asset-pack.md) | pixel-bus、Pixel Bus | 发布册预览、首页与启动 JPEG |
| M14 模型详情与按需导出（已接通） | 出图记录、共享预设、按需导出、离线烘焙图登记与复产，见 [ADR-0047](adr/0047-on-demand-export.md) | pixel-bus | 模型详情、选图导出 |
| M15 建模代码管理与模型构建（本机样例已验证） | 封存建模源码、固定镜像、模型生产与追溯 | pixel-bus | 橘园小巴 GLB 与分层出图 |
| M16 迁移收口（进行中） | 游戏 id 永久、派生名单一来源；游戏下线计划与确认清除、声明式数据升级、导出器曾用名、平台迁移不写游戏；撤回发布即清除该版记录并回收归档；引擎心跳保留 30 天；工作台与种子归游戏声明；镜像标签与配置检查；快层测试减负，见 [ADR-0043 §8](adr/0043-product-lifecycle.md#8-游戏级生命周期2026-12-23) | 全部游戏 | 首页「待处理」列出下线计划与镜像问题 |

各里程碑交付的接口见 ADR-0040 各表的里程碑列（数量从表里数，不另抄，ADR-0005 §2）。

## 3. 各里程碑

### M1 骨架与合同

**开工前**：编写 `AGENTS.md`（协作与工程规范总纲，`CLAUDE.md` 软链）并经用户同意（ADR-0002）；`docs/guides/` 随第一个模块编写。

**范围**

| 方面 | 内容 | ADR |
| --- | --- | --- |
| 仓库 | pnpm workspaces、包 `exports`、dependency-cruiser 边界规则、Biome、TypeScript strict、`./run.sh`、Compose（PostgreSQL、MinIO）、PM2 | 0003、0038 |
| 平台底座 | 配置严格校验、`Tx` / `connOf` / `transaction`、problem+json 与错误注册表、pino 上下文、对象存储适配、操作记录端口、本机 `Host` 校验与写请求 `X-Client` | 0016、0022、0008、0039 |
| 注册装配 | `defineModule`、`defineGame`、两段装配、装配校验一次报全 | 0013、0027 |
| Job 引擎 | 受理事务（同库 DBOS、`enqueueInTransaction`）、叶子与编排、状态副本与对账、唯一的每分钟定时（对账、心跳）、子 Job 等待（LISTEN/NOTIFY + 复查）、取消、自动重试循环、线程池 `ctx.compute` | 0014、0015 |
| 合同工具链 | 离线导出 `openapi.json`、生成 `@erp4/api-types`、OpenAPI 规则测试、0040 ↔ OpenAPI 按里程碑累计比对（`tooling/contract-milestone.ts = M1`）、响应字段黑名单、漂移测试 | 0005、0006、0041 |
| 模块 | `games`（只读投影、产品同步）；`jobs`、`audit` 平台模块骨架 | 0012 |
| 游戏 | `example` 的最小声明与一个夹具 Job | 0030 |
| 工作台 | 壳（侧栏 + 顶栏切游戏）、路由与搜索参数、api 客户端与查询钩子、四个薄封装的骨架、主题与像素 G 标识、系统状态页、游戏接入页（只读注册数据） | 0031、0032、0035、0036 |
| CLI | `erp4 api` / `erp4 openapi` | 0038 |

**接口**：G1、G2、G3、Y1、Y3。

**验收**（自动测试断言）
- 装配：故意写错的游戏声明（重名、属性缺类型、错误码无前缀、保留参数撞名）启动失败并一次列出全部问题。
- 引擎（integration，夹具 Job 类型）：受理与入队原子；崩溃恢复后已完成步骤不重做；父子必需子失败父立即失败并关闭兄弟；取消递归；自动重试循环按码判定且退避可取消；对账收尾与取消兜底；队列死锁装配校验。
- 合同：规则测试、累计双向比对、字段黑名单、漂移测试全部通过；违反任一规则的样例让 `pnpm verify` 失败。
- 依赖规则：越界引用（模块引用别的模块内部、`src/shared` 用 `node:*`、`player/` 引用 `src/server`）让 `pnpm verify` 失败。
- 安全：非法 `Host`、缺 `X-Client` 的写请求被拒。
- 工作台：切游戏、产品与 Job 类型只读页面、系统状态显示组件健康。

**验证项**（失败即按 ADR 备选方案切换，并回写 ADR）

| 验证 | 判据 | 备选 |
| --- | --- | --- |
| fastify-zod-openapi 生成 OpenAPI 3.1 | 枚举、数组重复参数、可空、判别联合、`:verb` 路径、`validate_only` 双响应都正确 | fastify-type-provider-zod 7.x 或 @hono/zod-openapi（ADR-0004） |
| DBOS 5.7 接口 | `enqueueInTransaction`、`cancelWorkflow`、`stepStatus.cancelSignal`、队列参数名与 ADR-0015 一致 | 锁定已核实的 5.6.x |
| react-querybuilder + antd 6 | 1 天 spike：能压成「组间或、组内且」两层与来源路径 | antd `Form.List` 自写（ADR-0033） |
| `@rjsf/antd` + antd 6 | 参数表单渲染、`x-ref` 自定义控件、校验提示 | 记录缺口，必要时登记白名单部件 |

### M1 细化计划（2026-11-29 用户确认）

环境：Node 26.13、pnpm 12.18、Docker 29.8（本机已就绪）；端口 5400–5402 空闲。

| 步 | 内容 | 产出 | 提交 |
| --- | --- | --- | --- |
| 1 | **验证项先行**（在草稿目录做最小样例，不进仓库）：fastify-zod-openapi 的 OpenAPI 3.1 输出；DBOS 5.7 接口签名；react-querybuilder + antd 6 压成两层条件；`@rjsf/antd` + antd 6 | 结论写回 ADR-0004 / 0014 / 0015 / 0033；不合格按备选切换并报告 | 并入第 2 步 |
| 2 | **仓库地基**：workspace、包与 `exports`、tsconfig（含 `src/shared` 专用配置）、Biome、dependency-cruiser 边界规则、lefthook、Vitest 分层配置、Compose（PostgreSQL、MinIO）、PM2、`./run.sh`、`.env.example` | `pnpm verify` 可跑（空项目全绿） | ① |
| 3 | **平台底座与注册**：配置严格校验、`Tx` / `connOf` / `transaction`、错误注册表与 problem+json、HTTP 辅助（列表、`validate_only`、ETag、`Host` 与 `X-Client` 校验）、pino 上下文、对象存储适配、操作记录端口；`defineModule`、`@erp4/sdk` 的 `defineGame` 与类型、host 两段装配与装配校验 | unit + integration 测试 | ② |
| 4 | **Job 引擎**：受理事务（同库 DBOS、事务内入队、防重、冻结依据与代码指纹）、叶子与编排、状态副本与对账（含取消兜底）、唯一的每分钟定时（对账、心跳、定时扫描挂点）、子 Job 等待（LISTEN/NOTIFY + 复查）、取消递归、自动重试循环、`ctx.compute`（piscina）、队列死锁装配校验；testkit 夹具 Job | 引擎 integration 测试全绿 | ③ |
| 5 | **合同工具链与首批接口**：离线导出 `openapi.json`、生成 `@erp4/api-types`、OpenAPI 规则测试、0040 ↔ OpenAPI 累计比对（`contract-milestone.ts = M1`）、字段黑名单、漂移测试；`games` 模块（只读投影、产品同步）、`jobs` / `audit` 平台模块骨架；接口 G1、G2、G3、Y1、Y3；`example` 最小声明与夹具 Job；api / worker 进程 | 合同测试全绿；`./run.sh up` 起得来 | ④ |
| 6 | **工作台壳与 CLI**：路由与搜索参数、api 客户端与查询钩子、主题与像素 G、`PageContainer` / `ListTable` / `DetailDrawer` / `StatusTag` 骨架、系统状态页、游戏接入页（只读注册数据）、Playwright 布局检查框架；CLI `erp4 api` / `erp4 openapi`；`docs/guides/`（新增模块、新增游戏、编码约定、测试规范）与模块 README | 样板截图交用户确认 | ⑤ |
| 7 | **收口**：`pnpm verify:full`（暂存树、日志写文件）；ARCHITECTURE 与 ADR 同步实施偏差到交付说明；roadmap 标 M1 完成 | 交付说明 | 并入 ⑤ |

风险：Node 26 与 DBOS / piscina / drizzle 的兼容性（第 1 步一并验证）；Testcontainers 在本机 Docker 的启动耗时（必要时复用容器）；fastify-zod-openapi 若不合格需换库（已有备选）。

### M1 交付说明（2026-11-29 完成）

**做了什么**：七步全部完成，提交 `404a9f3` … `c786d7b` 及收口提交。仓库地基与边界规则；平台底座（配置、`Tx`、problem+json、HTTP 辅助、日志、对象存储、操作记录端口与表）；`defineModule` / `defineGame` 两段装配；Job 引擎（受理、叶子与编排、对账、每分钟定时、子 Job 等待、取消、自动重试、线程池）；合同工具链（导出、生成、规则测试、累计比对、黑名单、漂移）；`games` 模块与接口 G1、G2、G3、Y1、Y3；`example` 夹具游戏；api / worker 进程；工作台壳、四个薄封装、系统状态与游戏接入页；CLI `erp4 openapi` / `erp4 api`；`docs/guides/` 四份指南。

**验证**（亲自运行）：`pnpm verify:full` 在收口暂存树 `7c58371` 上退出码 0——lint、typecheck、依赖规则（223 模块无违规）、contract / unit / http / web 201 例、integration 74 例、Playwright 布局 4 例全部通过。样板截图经用户确认（「按建议继续」）。

**实施偏差**（技术细节自裁）
- 验证结论与引擎偏差已写进 ADR-0004「M1 验证结论」、ADR-0015「M1 验证结论 / 实施偏差」。
- 操作记录在 M1 只落地端口与表（`packages/platform/src/audit`），查询接口按 ADR-0040 归 M5。
- 侧栏只显示已做好的页面，后续分组随里程碑出现；界面暂不用图标（`@ant-design/icons` 随 M2 计划提请）。
- 详情整页路由推到 M2；游戏接入页的入参字段表只展开第一层，嵌套结构看折叠的原始 schema。
- 系统状态页「配置问题」改用 `Descriptions`（antd 6.6 起 `List` 已弃用）。

**剩余风险与带入 M2**
- SDK `ChildrenOutcome` 对齐：可选子失败的结果须能返回给编排代码（ADR-0015）。
- 游戏声明的 PRODUCTION / BATCH / COMPOSITE 产品与编排类 Job 在装配时仍被拒绝，M2 随 card-lab 放开。
- 前端非法搜索参数目前静默回落默认值，与「失败显式」不符，M2 统一处理。
- Job 类型入参的字段表与 `ParamsForm` 是否共用同一份 schema 遍历，M2 随新建生产页裁定。
- 引擎 `priority` 只入库未传 DBOS；只设 `workerConcurrency` 的队列也参与死锁检查（偏保守）。

### M2 生产与素材

**范围**：`items`（建件、属性类型校验、判档、来源、缩略图、原件台账）、`production`（产件 1..N、偏好、目标档位、批量、选交）、件查询 `:search` 与计数、`card-lab` 的产品与 Job、`example` 的多件来源与组合；页面：新建生产（立即执行）、生产记录、Job 详情、素材库、件详情抽屉、产品与档位（只读阶梯）、首页（生产相关块）。

**接口**：G4、G9、J1、J2、J3、J5、J6、J11、I2、I3、I4、I5、I6、I7、I11、L2。

**验收**
- 抽卡（`card_lab.card_draw`）→ 生产记录轮询到成功 → 素材库按产品页签、档位、属性条件筛选与按属性排序 → 件详情显示属性、原件、来源链、报告。
- 提交前检查 `validate_only` 与提交同一校验，问题标到字段。
- 防重：同键同参返回原 Job，异参 409。
- 批量 `select: MATCHED` 失败容忍度 0，重试只补跑失败条目并复用成功子 Job。
- 竞态集成测试：受理与删件（`lockAlive`）、建件与保存阶梯（阶梯行锁，保存在 M5，测试先锁住建件侧）、原件回收与建件（台账条件删除）。
- 样板切片：素材库 + 件详情抽屉截图经用户确认后，再铺开其余页面。

### M2 细化计划（2026-11-29 用户确认）

前提：M1 已完成。M2 在短期分支 `m2` 上做（AGENTS §11），完成收口后合入 `main`；合同里程碑在第 1 步推进到 `M2`，之后 16 个接口必须全部在 OpenAPI 中出现才能通过累计比对。

| 步 | 内容 | 产出 | 提交 |
| --- | --- | --- | --- |
| 1 | **合同先行与 SDK 放开**：在短期分支 `m2` 上提交 16 个接口的 zod schema 与路由声明（处理函数在第 2、3 步补齐，分支全部实现后才合入 `main`）；`ItemQuery` / `Condition` / `AttributeValue` / `Job` / `actions` 等共享 schema；`contract-milestone.ts = M2`；SDK：产件 / 批量 / 组合类 Job 与偏好、预设在装配时放开并校验（保留参数 `preference` / `target_grade` 撞名、`max_items`、来源角色、预设参数）；`ChildrenOutcome` 对齐（可选子失败的结果交回编排代码，ADR-0015 偏差收回） | 合同测试全绿；装配校验 unit 测试 | ① |
| 2 | **`items` 模块**：建件服务 `createItems(tx, …)`（属性类型与约束、媒体类型、判档、来源、原件台账 upsert）；`lockAlive`；条件编译成 SQL（查询与判档共用，按类型校验 `op`）；件查询 `:search` / `:count`（档位、属性条件、按属性排序、`id[]`、派生件、Job 产出）；来源链递归 CTE；缩略图读时一次查询算出；原件与报告流式下载（`ETag` / `304`）；导入（CLI、种子）；代码默认阶梯变化时启动重判（单条 SQL，十万件 ≤ 5 秒的性能测试）；阶梯只读 `GET`；写操作记操作记录 | 接口 I2–I7、I11、L2；unit + integration（含竞态：受理与删件锁、建件与阶梯行锁、台账条件删除与建件） | ② |
| 3 | **`production` 模块与 Job 用户接口**：游戏产件类型接到引擎（步骤内写对象存储与 `validate_content`，结果事务内建件、写 `job_outputs`；偏好排名与推荐；`target_grade` 逐件判 `matched`）；批量（冻结计划、`select: MATCHED`、失败容忍度 0、重试只补跑失败条目并复用成功子 Job）；组合；Job 接口移回平台 `packages/jobs` 的接口层（第 1 步暂放在 `production`，按 ADR-0012 / Kiln 纠正），产件类型带受理钩子 `admit`，`outputs.first` / `source_ref` 改为中性引用；Job 接口：提交（`validate_only` 与提交同一校验、`Idempotency-Key` 防重）、列表筛选、详情、重试、取消、尝试与步骤时间线、Job 的 `actions`；预设与失败码列表 | 接口 G4、G9、J1–J3、J5、J6、J11；引擎与游戏 harness integration | ③ |
| 4 | **游戏**：`card-lab` 从零编写（卡、组合、卡组三个产品；抽卡、组合、组卡组、批量抽卡；偏好 strongest / cheapest；预设「抽 5 张卡」；`default_grades` 入门 / 休闲 / 挑战）；`example` 补便签接续、合集多件来源、组合 Job、批量、预设；种子脚本（经 I11 与 J3） | 游戏 unit 测试（SDK 伪造上下文）+ harness 用例 | ④（可与 ③ 合并） |
| 5 | **前端样板切片**：素材库（产品页签带件数、档位筛选、属性条件构建器、属性列与按属性排序、表格 / 卡片切换）+ 件详情抽屉（属性、原件、来源链、报告）+ 详情整页路由；搜索参数非法时显式报错（不再静默回落） | **截图交用户确认** | ⑤ |
| 6 | **前端铺开**：新建生产（选产品 → Job 类型与预设 → rjsf 参数表单 → 提交前检查，问题标到字段）、生产记录（根与子、2 秒轮询未结束项、筛选）、Job 详情抽屉（产出与候选排名、输入件、尝试与步骤、失败、重试 / 取消 / 以此参数再生产）、产品与档位（只读阶梯与各档件数）、首页的生产相关块；侧栏随页面出现 | web 组件测试 + Playwright 布局检查 | ⑥ |
| 7 | **接通与收口**：e2e 主链路（抽卡 → 生产记录成功 → 素材库筛选排序 → 件详情）；`pnpm verify:full`；文档同步（模块 README、ARCHITECTURE、受影响 ADR）；交付说明 | 交付说明 | ⑦ |

**平台表**（ADR-0002 §3：归属与主键经用户确认；列与索引写在模块 README 与迁移）

| 表 | 归属 | 主键 | 跨表关系 |
| --- | --- | --- | --- |
| `items.items` | items | `id`（UUIDv7） | `product_id`、`producer_job_id` 只存 id（跨模块不建外键）；`producer_job_id` 只用于来源链与件详情，Job 的产出只认 `jobs.job_outputs` |
| `items.item_sources` | items | `(item_id, role, position)`；单件角色 `position = 0` | `item_id` → `items.items`（同模块外键，`ON DELETE CASCADE`）；`source_item_id` 只存 id、不建外键（清除后摘要为 `{ id, purged: true }`） |
| `items.blobs` | items | `sha256`（不含媒体类型） | 件的 `content` / `report` 引用它（同模块，不建外键）；步骤先登记后写对象，回收用 `FOR UPDATE SKIP LOCKED` 与登记互斥（ADR-0018） |
| `items.grade_ladders` | items | `(game_id, product_id)` | 每个产品一行（启动补齐），存生效规则快照与摘要，建件从锁住的行读规则；M2 无运行时保存（`source = CODE / NONE`）；保存与墓碑表 `items.grade_tombstones` 在 M5 |

M1 已有的 `jobs.job_inputs` / `jobs.job_outputs` 承载原料绑定与产出登记，不新增引擎表；`job_inputs` 只作「谁锁了这件」的反查（插入去重），多件角色的顺序只从参数推出。

**开工前审查修正**（2026-11-29 用户「按建议」，ADR-0014、0018、0023、0024 已改写）：引擎成功钩子拿 `params` 与冻结依据并返回最终结果；子 Job 受理钩子 `admitChild` 锁原料，批量根受理时锁全部计划原料；原件台账先登记后写对象；每产品一条阶梯行；来源件不建外键；条件编译加类型守卫；分页以 `id` 决胜、缺值排最后；防重回放先于业务校验，`validate_only` 与提交同一用例在保存点内回滚；判档与 `matched` 共用一个条件编译器；零命中的批量成功、选交为空。第 1 步之后先改引擎合同（并入第 3 步开头）。

**技术自裁（记录）**
- 参数表单只用 rjsf 遍历 schema；游戏接入页的入参字段表是只读说明，保留一层展开，不为共用而自写遍历器。
- 搜索参数用路由的 zod 校验，失败进路由错误页并给「清除参数」链接。
- 属性条件编译到 `attributes` jsonb（按声明类型转换后比较）；索引：`(game_id, product_id, created_at)`（不含 `grade`，使重判走 HOT 堆内更新；表 `fillfactor = 50`）与 `attributes` 的 GIN（`jsonb_path_ops`），`producer_job_id` 等为部分索引；十万件重判实测单独 1.3 s、整套并发 2.4 s（门槛 5 s）。
- 子 agent：按步委派实现（同 M1），主 agent 复跑验证并整合；第 2、3 步开工前派一个只读子 agent 对抗审查数据模型与产件接线。

**新增依赖（2026-11-29 用户同意）**：`@ant-design/icons` 6.3.4 作为 `apps/web` 直接依赖，用于按钮与产品 `appearance` 图标（`AppearanceIcon` 映射）。它已是 antd 6.7.2 的依赖（锁文件里同一版本），改为直接依赖不新增代码。

风险：里程碑大（16 个接口、2 个模块、6 个页面），按步提交、每步跑 `pnpm test:affected`；条件编译与按属性排序的 SQL 正确性靠类型矩阵测试守住；十万件重判的性能测试在本机 Docker 上可能偏慢，超标先改 ADR-0023 再改为 Job。

### M2 交付说明（2026-11-29 完成）

**做了什么**（分支 `m2`，合入 `main`）：
- 第 1 步合同与 SDK：16 个接口合同；产件、批量、组合类 Job 放开并逐条校验；可选子 Job 结果交回编排代码。
- 第 2 步 `items`：件、来源、原件台账、档位阶梯；唯一的条件编译器（查询、判档、重判、达标共用）；件查询、来源链、缩略图、下载、导入。
- 第 3 步：引擎受理钩子与成功钩子；`/jobs` 接口归平台、外壳为中性引用；产件与批量执行。
- 第 4 步：card-lab 从零编写并接入。
- 第 5、6 步页面：素材库、件详情、新建生产、生产记录、Job 详情、产品与档位、首页；开发库种子。
- 第 7 步收口：`job_outputs` 产出顺序；e2e 主链路。
- 期间完成：开工前对抗审查修正、测试治理三处、参数中文名规则。

**验证**（亲自运行）：`pnpm verify:full` 在收口暂存树上通过——verify 55 文件 419 例（依赖规则无违规），integration 22 文件 173 例，e2e 1 例（真实 api / worker 进程走完抽卡 → 素材库筛选排序 → 件详情 → 原件 ETag / 304 → 组合与来源链），perf 1 例（十万件重判，门槛 5 s），Playwright 布局 14 例。

**样板截图**（agent 自查，供事后查看）：会话草稿目录 `scratchpad/m2-shots/`，共 17 张——1–6 素材库与件详情，07–14 新建生产、生产记录、Job 详情、产品与档位、首页、对比。草稿目录可能被清理，需要长期保存时另行导出。

**用户裁定**：开工前审查四处修正（ADR-0014 / 0018 / 0023 / 0024）；清除时重判派生件；批量零命中算成功、容忍度 0；`/jobs` 归平台、Job 外壳中性引用；执行模式保持两种；`@ant-design/icons`、`@fastify/multipart`；自动推进（本会话授权）；§4「通用机制先调研成熟库的实现」。

**agent 裁决清单**（会话授权「后面你来裁决吧,自动推进可以吗」后，均已写进对应 ADR）：
1. 件索引去掉 `grade`，让重判走 HOT 堆内更新（roadmap 技术自裁）。
2. 批量结果加 `selected`，前端用它列出选交件，不新增接口（ADR-0040）。
3. 网址参数非法进错误页、可清除参数（ADR-0031）。
4. 素材库的属性条件只支持一组「且」，「或」登记待议（ADR-0033）。
5. 种子只经 HTTP、带固定幂等键（ADR-0038）。
6. Playwright 布局服务用独立的 Vite cacheDir，可与 PM2 开发服务并存。
7. `choice()` 以 `oneOf` 发布；装配要求每个参数有中文标题、枚举带标题（ADR-0027）。
8. `ItemThumb` / `GradeTag` / `ProductIcon` 进白名单（ADR-0032）；跨种类抽屉由组合根登记 `DetailKind`（ADR-0034）。
9. `job_outputs` 加中性列 `position`，`outputs.first` 取第一位（ADR-0012）。
10. 测试治理：前端预热、引擎测试时钟、独立 perf 层（ADR-0037）；e2e 经 HTTP 驱动（ADR-0037）。

**自研说明**（AGENTS §4，回溯 M2）：
- 条件编译器（`modules/items/infrastructure/sql/conditions.ts`，168 行）：考察过 react-querybuilder 的 `formatQuery`（导出 SQL）、json-logic-js / json-rules-engine（JS 内求值）、drizzle 的 JSON 操作符。放弃理由：需要 `jsonb_typeof` 类型守卫（改属性类型后的旧件按缺失处理）、经 `item_sources` 的来源路径联表，且同一编译结果要用于 `UPDATE … CASE` 重判与达标判定；`formatQuery` 产出普通列比较、无 jsonb 类型守卫与路径联表，JS 求值器无法在 SQL 里筛选排序十万件。
- 选件器 `ItemPicker`（153 行）：antd 组件 + `items:search`，作为 rjsf 自定义控件接入；按产品筛选、带缩略图地挑选本系统的件，没有通用库覆盖。
- CSV 导出（`apps/web/src/lib/csv.ts`，30 行）：按本规则复核，PapaParse 的 `unparse` 加 `escapeFormulae` 能覆盖，见下方遗留事项。
- 测试工具：测试时钟（真实时间加偏移；`@sinonjs/fake-timers` 不可用，因为 DBOS 与 PostgreSQL 依赖真实时间流逝）、e2e 进程启动器（Node `child_process`，基础设施由 testcontainers 提供）。二者都不是运行时机制。

**实施偏差**：
- 提交 `1569a1f` 的说明只写了第 6 步，实际还包含 `choice()` 与参数中文名规则：lefthook 只检查暂存树，前一次提交因引用了未暂存的文件被拦下，两部分落进同一提交；按规范不改写历史，在此注明。
- 生产记录的时间筛选用「最近 1 小时 / 24 小时 / 7 天 / 30 天」，不用日期范围（需要把 dayjs 作为直接依赖，没有必要）。
- 人工重试根 Job 不重跑受理钩子：已删除的原料在执行时以 `JOB_INPUT_MISSING` 不可重试失败。
- 新迁移 `0005_job_outputs_position` 无法在已有产出的库上执行（开发期不写兼容迁移）：本机开发库已按用户确认（「同意重置」）执行 `./run.sh reset`：清空重建、迁移到 0005、写入种子，api / worker / web 在线，系统状态各组件正常。

**遗留与带入后续**：
- M3：CSV 导出改用 PapaParse（新增依赖，登记 ADR-0004）；参数「记住上次 / 草稿」（ADR-0033）、j / k 键盘切换、常用视图 `SavedViews`。
- M4 / M5：删除、试玩、批量删除与导出、已处理标记、`GRADE_LADDER_PENDING`、首页依赖定时与配置问题的块；件详情的删除 `actions` 接入 Job 原料与册的持有者。
- 合同测试层的单测时限设为 30 秒：漂移测试要组装整个后端并生成类型（正常约 2.5 秒，并行类型检查时约 7.8 秒，超过 Vitest 默认的 5 秒）；这是生成工作的耗时预算，不是对产品行为的等待断言。
- 风险：机器高负载时（负载均值约 18，主要来自其他应用）前端测试曾有一次 3 例超时，预热后少见；再出现时按根因处理，不放宽超时。

### M3 册与导出

**范围**：`albums`（册、册位、格、修订号、发布 / 撤回、复制、删除、候选、自动分配对象动作 Job、方案应用、导出 Job、所在册位）、平台曲线纯函数、`card-lab` 的档位曲线分配算子与通用 ZIP 导出；页面：册列表、册编辑（册位地图、虚拟化、选中格面板、方案幽灵件预览）。

**接口**：A1、A2、A3、A4、A6、A7、A8、A9、A10、A11、A12、A14、A16、A17、A18、A19、G6、G7、J12。

**验收**
- 建册（册位模板 × N）→ 自动分配 → 前端用 Job 结果叠出预览 → 应用（逐格核对、修订号）→ 发布 → 导出 ZIP（同一快照字节相同）→ 下载。
- 并发放置一胜一败；`:set-cells` 原子；方案在册变化后整份作废并给出原因码。
- 导出受理后册被改动 → `ALBUM_CHANGED` 失败；导出器拒绝返回全部问题并定位到格。
- 样板切片：册编辑页截图经用户确认。

### M3 细化计划（2026-11-29 agent 定稿）

前提：M2 已合入 `main`。M3 在短期分支 `m3` 上做，收口后合入 `main`；合同里程碑在第 1 步推进到 `M3`，之后 19 个接口必须全部出现在 OpenAPI 中才能通过累计比对。开工前的裁决（24 条）已写进对应 ADR，均注明「agent 裁决，M3」：ADR-0004、0008、0009、0012、0014、0018、0023、0026、0027、0030、0032、0040。第 0 步对抗审查的结论（must-fix M1–M4：全局锁序、同册一件只占一格的约束、方案语义闭合、候选先匹配后限量；should-fix S1–S6；follow-up F1–F5）已按 agent 裁决写进 ADR-0014、0018、0023、0026、0027、0040 与本计划，均注明「agent 裁决，M3 审查」。

| 步 | 内容 | 产出 | 提交 |
| --- | --- | --- | --- |
| 0 | **开工前对抗审查**：派一个只读子 agent 审本计划与已改写的 ADR（数据模型、分配与应用的一致性、导出确定性、引擎改动），输出 must-fix / should-fix / follow-up；must-fix 先改 ADR 再开工 | 审查结论与 ADR 修正 | 并入 ① |
| 1 | **合同先行**（`m3` 分支，一次加齐，之后只由主 agent 改）：19 个接口的 zod schema 与路由声明；`contract-milestone.ts = M3`；SDK：`AllocationInput`（全部格带 `target`、`mode`）、`ExportSnapshotItem`（`title`、`recommended`、`sources`）、`curves?: CurveDeclaration[]` 与曲线纯函数、曲线分配辅助；引擎合同（`job_files`、步骤返回 `{ value, files }`、调用方前置检查挂点、对象动作提交标志、失败扩展成员、Job 失败码 `EXPORT_OUTPUT_INVALID`）；items 合同新增：带排除集的候选查询与计数（A19 与分配用，支持选择器 `{ product, match, limit }`）、读取直接来源件（导出快照用）（agent 裁决，M3 审查）；`albums` 模块骨架与 host `MODULES` 登记；依赖（fflate、papaparse、@types/papaparse、@tanstack/react-virtual，精确版本）；迁移（`albums` 三表、`jobs.jobs` 新索引；`jobs.job_files` M1 已建、列已齐） | 合同测试全绿；装配校验 unit 测试 | ① |
| 2 | **albums 核心**：册与册位 CRUD、`:set-slots`（缩小规则与 `removed[]` 同一函数）、`:set-cells`（原子、期望值、请求内去重、`lockAlive`）、发布 / 撤回 / 复制 / 删除（`ALBUM_DELETED` 优先）、`/cells` 与 `actions`、候选 A19、所在册位 A18（排除已删除）、列表 A1 的 `fill` / `cover` 批量算出、修订号与 `ETag`；操作记录 | 接口 A1–A12、A18、A19；unit（内存仓储）+ integration（并发放置一胜一败、`:set-cells` 原子） | ② |
| 3 | **引擎改动**（与 2 并行）：`POST /jobs` 拒绝 `OBJECT_ACTION`；防重回放之后、受理钩子之前的调用方前置检查挂点；失败扩展成员经检查点序列化（不依赖 `instanceof`）；`job_files` 登记与 `result.files[]` 外壳；J12（`expires_at` 判 410）；24 小时物理删除用例（含孤儿对象）；补一条「子 Job 再派子 Job」的三层树集成测试（M4 Pixel Bus 是第一个真实三层场景） | 接口 J12；引擎 integration | ③ |
| 4 | **分配、应用、导出与游戏**：分配对象动作 Job（一个算子、默认算子规则、`recommended_first`、非覆盖产品由平台补填、候选先匹配后限量（每选择器前 T 件，选择器数 × T 超上限才 `ALLOCATION_TOO_LARGE`）、输出校验 `ALLOCATION_RESULT_INVALID` 与平台规范化）；`:apply-plan`（逐格核对、`ALLOCATION_PLAN_INVALID` / `_NOT_READY` / `_STALE`）；导出 Job（快照事务比对修订号、512 MB 预判、fflate 确定性 ZIP、游戏导出器在叶子步骤同进程运行）；G6、G7（归 `albums`）；card-lab 档位曲线分配算子；example 会拒绝的小导出器 | 接口 A14、A16、A17、G6、G7；harness integration（两次导出字节相同、`problems[]` 全部列出） | ④ |
| F1 | **前端遗留项**（与 2、3 并行）：CSV 改用 PapaParse（`escapeFormulae`）；j / k 键盘切换（先调研 `react-hotkeys-hook` 在中文输入法组合输入期间的行为，结论写回 ADR-0004）；`SavedViews`；参数「记住上次 / 草稿」（ADR-0033） | web 组件测试 | ⑤ |
| F2 | **册编辑样板**：册编辑页（`SlotMap` 册位地图、`SlotRows` 虚拟化册位行、选中格面板、候选、方案幽灵件预览与应用）；用开发库真实数据截图 | **agent 自查截图** | ⑥ |
| F3 | **前端铺开**：册列表、新建 / 复制 / 删除、改结构预检、发布 / 撤回、导出与下载、导出失败按 `problems[]` 定位到格、件详情「所在册位」、首页未填满草稿块；侧栏「编排」组 | web 组件测试 + Playwright 布局检查 | ⑥ |
| 5 | **接通与收口**：e2e（抽卡 → 建册 → 分配 → 应用 → 发布 → 两次导出字节相同 → 下载；导出受理后撤回 → `ALBUM_CHANGED`）；`pnpm verify:full`（暂存树、日志写文件）；文档同步（模块 README、ARCHITECTURE、受影响 ADR）；交付说明 | 交付说明 | ⑦ |

**并行方式**：实现子 agent 各用独立的 git worktree 与分支，在自己的分支上提交；主 agent 审阅后合入 `m3`。合同（schema、路由声明、SDK 类型）、锁文件、`package.json`、迁移元数据与 host 的 `MODULES` 只由主 agent 或第 1 步修改；子 agent 需要改这些时提出，由主 agent 统一改。

**平台表**（ADR-0002 §3：归属与主键；列与索引写在模块 README 与迁移）

| 表 | 归属 | 主键 | 跨表关系 |
| --- | --- | --- | --- |
| `albums.albums` | albums | `id`（UUIDv7） | 带 `game_id`；修订号、状态、删除字段在本行 |
| `albums.slots` | albums | `id`（UUIDv7） | `album_id` → `albums.albums`（同模块外键）；另设 `UNIQUE (id, album_id)` 供格的复合外键引用；`position` 是仓储内部排序键，不进合同、不设唯一约束，由仓储在册行锁内重写（ADR-0026） |
| `albums.cells` | albums | `id`（UUIDv7） | 冗余列 `album_id`，复合外键 `(slot_id, album_id)` → `albums.slots(id, album_id)`（同模块）；`product_id`、`item_id` 只存 id（跨模块不建外键）；`ordinal` 是仓储内部排序键，不设唯一约束、由仓储在册行锁内重写；「同册一件只占一格」= `UNIQUE (album_id, item_id) DEFERRABLE INITIALLY IMMEDIATE`（NULL 互不冲突），`:set-cells` 与 `:apply-plan` 事务内 `SET CONSTRAINTS … DEFERRED`，23505 在保存点内捕获映射为 409 冲突原因 `ITEM_ALREADY_IN_ALBUM`（agent 裁决，M3 审查） |
| `jobs.job_files` | jobs | `(job_id, name)` | M1 已建（`job_id` → `jobs.jobs` 同模块外键），自 M3 起由成功写入事务写入（含 `expires_at`、对象键 `exports/<job_id>/<name>`） |

`jobs.jobs` 新增索引 `(target_kind, target_id, target_action, created_at)`，用于找回最近的分配方案与列出册的导出 Job。

**技术自裁（记录）**
- ZIP 用 fflate `zipSync`：条目按名称排序、固定修改时间与压缩级别，与时区无关；「两次导出字节相同」写成 harness 断言。
- 已删除的册在 M3 不可见（回收站在 M5），删除后列表与所在册位都排除它；接受。
- 方案预览的 `items:search { id[] }` 分批（每批 ≤200）由前端 `api/` 层完成，不新增接口。
- 删除临时文件先写成 `jobs` 用例并测试，M5 有定时表后登记为平台级系统定时（同 items 原件回收）。
- 子 agent：按步委派实现，主 agent 复跑验证并整合；第 0 步派只读子 agent 对抗审查。

**风险**
- 分配算子与 apply-plan 的一致性（`item_id` 为最终值、`from_item_id` 冻结）是本里程碑最易出错处，靠 unit 矩阵（`EMPTY_ONLY` / `ALL` × 有无候选 × 原件被分走）守住。
- 引擎改动与 albums 并行，合同由第 1 步一次定死，避免两条分支同时改引擎合同。
- 大册（5000 格）的册编辑渲染靠虚拟化，样板阶段用种子造一本 5000 格的册自查。
- 导出 ZIP 读原件全部进内存（上限 512 MB）；超出由 `ALBUM_EXPORT_TOO_LARGE` 预判拒绝，流式打包留到需要时再议。
- 导出器与 `zipSync` 同步运行，期间取消与截止时间打断不了，会阻塞 worker；M4 评估 `compute` 时一并处理（agent 裁决，M3 审查）。
- 分配结果最多 5000 条、约 1 MB，在 DBOS 检查点与 `jobs.result` 各存一份（agent 裁决，M3 审查）。
- 锁序（件 → 册行 → 格，多格写对册行 `FOR UPDATE`）一旦有一条路径违背就会死锁；用并发 integration 测试覆盖交叉换件、应用方案与删件、复制与改结构（ADR-0026 §2）。

**估时**：7–8 小时（第 1 步 1 h；2、3、F1 并行约 2.5 h；第 4 步 1.5 h；F2、F3 约 2 h；收口 1 h）。

### M3 交付说明（2026-11-29 完成）

**做了什么**（分支 `m3`，合入 `main`）：
- 第 0 步：开工前审查。草稿列出 24 处缺口，经 agent 裁决写进现有 ADR（`d460f09`）；对抗审查 15 条全部采纳（`1451ae5`）。其中推翻了 agent 自己的「每产品 5000 件候选」，改为先匹配后限量。
- 第 1 步：19 个接口合同；SDK 曲线与分配辅助；引擎与 items 合同；albums 骨架；迁移 0006 与手写的 0007（可延迟唯一约束）。
- 第 2 步：albums 核心——13 个接口，全局锁序，同请求换位，复制的乐观复核，产品停用规则；10 个真实并发竞态测试。
- 第 3 步：引擎——Job 临时文件与 J12、失败扩展成员 `problems[]`、对象动作入口标志、前置检查挂点、三层树测试。
- 第 4 步：自动分配（只读快照、先匹配后限量、规范化与按应用后整册查重）、应用方案（整份核对）、导出（确定性 ZIP，换 TZ 字节相同；拒绝时 `problems[]` 定位到格）；card-lab 曲线算子；example 拒绝导出器；种子建册。
- F1 / F2 / F3：PapaParse、j / k、常用视图、记住上次 / 草稿；册编辑器（SlotMap、SlotRows、选中格面板、设置册位预检）；册列表、方案预览与应用、导出与下载、所在册位、首页两块、对象动作 Job 摘要。
- 第 5 步：e2e M3 主链路（抽卡 → 建册 → 分配 → 应用 → 发布 → 两次导出字节相同 → 受理后撤回为 `ALBUM_CHANGED`；用停 worker 保证「执行前撤回」，不靠 sleep）；种子对真实 api 跑通且幂等。

**验证**（亲自运行）：`pnpm verify:full` 在收口暂存树上通过（数字见收口提交）。

**样板截图**（agent 自查，供事后查看）：会话草稿目录 `scratchpad/m3-shots/`，共 8 张——
1. 册列表；
2. 册编辑器；
3. 方案预览；
3b. 留空原因；
4. 导出文件；
5. 设置册位预检；
6. 所在册位；
7. 首页两块册。

一个册位格数很多时在行内横向滚动；macOS 平时隐藏滚动条，截图里看起来像被截断，这是设计（`SlotRows`）。

**用户裁定**：
- 写进现有 ADR，不新建；
- 同意重置开发库；
- 自动推进（本会话授权）。

**agent 裁决清单**（均已写进对应 ADR）：
- 第 0 步：
  - 24 条缺口裁决与 15 条审查修正：锁序、可延迟唯一约束、方案语义、先匹配后限量、执行快照、产品停用、临时文件通道与文件名校验等，见 ADR-0026 / 0040 / 0014 / 0018 / 0027 / 0023 / 0032。
- 依赖：
  - fflate 0.8.3（读源码核实 DOS 时间用本地 getter）；
  - papaparse 5.7.1（读源码发现自带公式防护漏带换行的公式，改传首字符正则）；
  - react-hotkeys-hook 5.4.0（读源码发现没有组合输入判断，用 `ignoreEventWhen` 补上）；
  - content-disposition 3.0.0（替换两处自写，items 那份不合 RFC 8187）；
  - @tanstack/react-virtual 3.14.28。见 ADR-0004「M3 依赖」。
- 合同与实现：
  - 选择器加 `grade?`；
  - fflate 装在 `modules/albums`；
  - 增加 `games ← albums` 依赖；
  - `:set-cells` 用每格 `expected_item_id`（合同如此，不带 `If-Match`）；
  - A19 对停用产品返回空页；
  - 复制乐观复核最多重来 3 次；
  - `ALL` 模式候选口径；
  - 游戏导出打包成 ZIP（ADR-0026）。
- 前端与工具：
  - 导出文件改用普通链接、按 `expires_at` 判断过期（不把 512 MB 读进内存）；
  - lefthook 改串行（消除类型检查与测试的自身争抢）；
  - 并行实现用 ERP4 旁的独立 git worktree（`game-assets-erp4-<名称>`），合入即删。

**自研说明**（AGENTS §4）：
- 本机偏好封装（48 行）：考察过 use-local-storage-state 20.0.0 并读了源码——坏数据静默回退默认值、写入失败静默改存内存，违反「失败显式」；usehooks-ts、Mantine 的同类钩子为通行认知，未读实现。
- 规范化 JSON（albums 导出清单，约 15 行）：清单要带缩进便于人读，RFC 8785 类库（canonicalize）只出紧凑格式；`@erp4/jobs` 内同类函数未导出，跨包借用会造成耦合。
- 曲线纯函数与曲线分配辅助：借鉴 ERP3 `album/contract/curve.ts` 的实现与测试；json-logic-js / json-rules-engine、匈牙利算法类库为通行认知，未读实现（规则要的是确定的贪心顺序，且条件要下推到同一个 SQL 编译器）。
- 导出文件名约定：规则由 ADR 定，扩展名表复用 items。

**实施偏差**：
- 自动创建的独立工作区以会话启动目录（ERP3）为准：F1 拿到的是 ERP3 的工作区，子 agent 自建了 ERP4 工作区；ERP3 已核对无残留。之后改为主 agent 手工建 ERP4 工作区。
- F3 的导出下载原为整文件进内存，已改为普通链接。
- e2e 客户端曾对空请求体发 `content-type: application/json`，api 返回 400（api 行为正确，已修客户端）。

**遗留与带入后续**：
- M4：导出器与 `zipSync` 同步运行、取消打断不了（评估 `compute`）；分配结果约 1 MB，在检查点与 `jobs.result` 各存一份。
- M5：已删除的册在回收站可见；Job 临时文件 24 小时删除的定时登记；A18 册位名（合同只有 `slot_index`）。
- 待议：册编辑器面板高于视口；千册位对话框（见 §5）。
- 风险：多个并行 agent 同时跑集成测试时（负载均值 20 以上），jsdom 测试 1 秒的 `findBy` 偶有超时；每次都先单独重跑确认、再整体重试，未放宽超时。若在无并行任务时复现，再改测试结构。

### M4 Pixel Bus 链路（测试算法）

用户裁定：「完全可以先把链路跑通,而且真实出关很耗时,前期出关链路完全可以用测试算法替代」。本里程碑的 Pixel Bus 用**测试算法**：快速、确定、保证可解的简化关卡生成与规则，只为验证「主题 → 画作 → 关卡 → 曲线分配 → 导出 → 试玩」整条链路与平台机制（生图、线程池、曲线、导出器、试玩器、网关）；真实玩法、数值与难度在待议「Pixel Bus 玩法与难度重设计」中另行设计。


**范围**：`images`（生图子 Job、假供应商、只买一次台账、熔断、证据、每游戏供应商设置）、`play`（分享、本机网关、局域网监听、令牌）、测试版游戏链路（主题、画作、关卡的产品与 Job 声明；测试出关算法经线程池运行；按名次偏好；测试曲线分配；测试版关卡导出器；三个试玩器用测试规则）、`example` 的生图与最小试玩器；页面：试玩宿主（iframe + 二维码）、试玩分享、件详情「原件 · 图」预览、算子页（只读说明 + 生图供应商设置）。

**接口**：G8、M1、M2、M3、M4、P1、P2、P3、W1、W2、W3。

**验收**
- 主题 → 画作（假供应商）→ 关卡（线程池，并行与串行逐字节相同）→ 曲线分配进册 → 发布 → 导出交付包（收集全部问题后一次返回）。
- 关卡在工作台 iframe 与手机局域网扫码试玩；预览器在件详情静态渲染。
- 只买一次：恢复与重放不再发送，结果未知以 `COST_UNKNOWN` 失败；费用只记一次（记给发出请求的尝试）、合计只取根。
- 一致性向量：服务端生成、试玩器侧复算一致。
- 测试算法满足平台约束：确定（同种子同结果）、并行与串行逐字节相同、关卡必然可解，规则同一份代码服务端与试玩器共用。
- 真实付费生图冒烟：收口执行一次，上限 ≤ 2 美元、≤ 10 次（用户授权 agent 自定，ADR-0039 §2）。

### M4 细化计划（2026-11-29 agent 定稿）

前提：M3 已合入 `main`。M4 在短期分支 `m4` 上做，收口后合入 `main`；合同里程碑在第 1 步推进到 `M4`，之后 11 个接口必须全部出现在 OpenAPI 中才能通过累计比对。开工前的裁决（19 条）已写进现有 ADR，均注明「agent 裁决，M4」：ADR-0003、0004、0012、0017、0018、0019、0026、0027、0028、0029、0030、0032、0036、0038、0039、0040。用户裁定的部分（付费调用的授权与上限、密钥名 `ERP4_OPENAI_API_KEY`）原话见需求基线 §9「付费调用与密钥名」。第 0 步对抗审查的修正（M1–M5、S1–S7、F1–F3）已按主 agent 裁决写进 ADR-0003、0013、0014、0018、0019、0026、0027、0029、0032、0038、0039、0040，注明「agent 裁决，M4 审查」；成熟库调研的约束写进 ADR-0004「M4 依赖」的「用法」列与相关 ADR，注明「M4 调研」。

| 步 | 内容 | 产出 | 提交 |
| --- | --- | --- | --- |
| 0 | **开工前对抗审查与成熟库实现调研**：派一个只读子 agent 审本计划与已改写的 ADR（只买一次台账与熔断、证据清理与受理的锁、网关 CORS 与令牌、导出打包进线程池），输出 must-fix / should-fix / follow-up，must-fix 先改 ADR 再开工；按 ADR-0004「M4 依赖」的清单读 fast-png、openai、@fastify/static、@fastify/cors、phaser、antd `QRCode` 的实现，结论补回该表，不合格的在第 1 步前换掉 | 审查结论与 ADR 修正；依赖结论 | ① |
| 1 | **合同先行**（`m4` 分支，一次加齐，之后只由主 agent 改）：11 个接口的 zod schema 与路由声明；`contract-milestone.ts = M4`；模块骨架 `images`、`play` 与 host `MODULES` 登记；SDK 子路径 `@erp4/sdk/png`、`@erp4/sdk/testing` 的 `readEvidence` 伪造；引擎合同（ADR-0014 §4）：`LeafContext.deadline_ms` 与 `guard(tx)`（锁本 Job 路径、确认尝试存活）、按尝试记费 `recordCost(tx, { job_id, attempt, key, cost })`（按键去重）、`ComputePool` / `ComputeTask` 的转移列表、证据锁钩子（受理时对 `x-ref EVIDENCE` 的证据 `FOR SHARE`，与清理的 `FOR UPDATE` 互斥）；路由分组（`defineModule` 路由带 `group`，host 用带专用 prefix 的封装作用域注册，prefix 不是任何其他路由的字符串前缀，ADR-0013 §3）；迁移 `0008_images`、`0009_play`；依赖（ADR-0004「M4 依赖」，精确版本）；`pnpm players:build` 脚本（写源码哈希清单）与 PM2 的 `vite build --watch`、worker `kill_timeout`；依赖规则收紧（游戏 `module.ts` 与 `src/server` 只许 `@erp4/sdk` 含子路径、本游戏 `src/shared`、Node 内置，另加 `dependencyTypes: ["npm"]` 禁止规则，ADR-0003 §3） | 合同测试全绿；装配校验 unit 测试 | ① |
| 2A | **images 模块**（ADR-0019）：`images.generate`（台账六态与发送顺序；`sender_boot_id` 与进程内在途发送表；第 1 步 `guard` 确认尝试存活、剩余截止检查、同根咨询锁；读到 `SENDING` 的四种处理：await / `IMAGE_IN_FLIGHT`、接管、`IMAGE_LOST`、转 `UNKNOWN` + `COST_UNKNOWN`；第 3 步同事务按尝试记费，接管不再记费；发送不接 `cancelSignal`；停机先拒绝新发送 `IMAGE_SEND_DEFERRED` 再等在途清空）、熔断（只读 `images.calls`：同根有 `UNKNOWN` 或非本进程的未记哈希 `SENDING`）、假供应商、OpenAI 适配器（msw；断言不读 `OPENAI_*`、有 `OPENAI_CUSTOM_HEADERS` 拒绝启动、显式 `fetch`、`maxRetries: 0`、zod 解析响应、4xx / 408 / 5xx 与两类中止错误的分类）、静态价格表、`IMAGE_CORRUPT`；证据在 `RECEIVED` 时建；证据 M1、M2；设置 M3、M4；生图前置检查 `IMAGE_PROVIDER_NOT_SET`（沿调用闭包判断，含 `validate_only`；`{ provider, model }` 冻结进根 `basis`）；证据与台账清理用例（两条语句：`FOR UPDATE SKIP LOCKED` 后用 `inputHolders` 加根状态判断）。文件边界：`modules/images/**` | 接口 M1–M4；unit（内存仓储：台账状态 × 恢复点矩阵）+ integration（各崩溃点恢复不重买、费用只记一次、同根并发熔断、换 `boot_id` 后熔断、停机等待、清理与受理互斥） | ② |
| 2B | **play 模块与局域网网关**（ADR-0029、0039）：P1–P3、W1–W3、G8；令牌（256 位随机、只存 SHA-256、`timingSafeEqual`、错误一律 404）；W 组为路由分组 `play-gateway`，CORS 只在其带专用 prefix 的作用域（`origin: ["null"]`）；`localAccess` 放行 CORS 预检；`/players/**` 静态托管（`dotfiles: 'deny'`、`onSend` 统一加 ACAO `*`、`nosniff`、`no-referrer`、CSP sandbox）；W2 / W3 缓存头；局域网实例只装配这一组（路由白名单）、地址校验拒绝 `::` / IPv4 映射 / 链路本地、`Host` 含端口不区分大小写；缺构建产物或源码哈希不符时启动失败；`authorization` 头脱敏核实。文件边界：`modules/play/**`（第二监听的装配交主 agent） | 接口 P1–P3、W1–W3、G8；integration（POST 带 `X-Client` 的预检失败、作用域外预检无 CORS 头、prefix 不是其他路由前缀、静态响应含 403 / 404 都带 CSP、局域网路由白名单、`Host` 校验、日志无令牌） | ③ |
| 2C | **测试版游戏测试算法与声明**：主题、画作、关卡三个产品与 Job 声明；测试出关算法（确定、必然可解，经 `compute`，并行与串行逐字节相同）；按名次偏好；测试曲线分配；测试版关卡导出器（收集全部问题）；一致性向量。文件边界：测试版游戏的 `**`（不含 `player/`） | 游戏 unit + harness integration | ④ |
| 2D | **导出打包进线程池**：平台 ZIP 打包任务文件；条目先复制成长度精确的独立 `ArrayBuffer` 再转移，回程 `Piscina.move`；可被取消与截止时间中止；albums 导出改调 `compute`，游戏导出器仍在进程内（ADR-0026 §5）。文件边界：`modules/albums/**` 的导出部分、`packages/jobs` 的线程池任务入口（转移列表的合同在第 1 步） | integration（换 TZ 字节相同、打包中取消生效、小条目与重复引用同一缓冲） | ⑤ |
| 3 | **产件接线与 example**（2A 后）：`production` 提交生图子 Job、经 `readEvidence` 读证据、凭证据重选；example 的 `example.art_draw`（两个可选生图子）与批量 `example.arts_draw`（三层树：批量 → 产件 → `images.generate`，假供应商）、最小试玩器；测试版游戏「生成画作」接线 | harness integration（三层树成功、可选子失败父继续、熔断贯穿树） | ⑥ |
| F1 | **试玩宿主与预览样板**（2B 后）：`PlayHost`（iframe、消息协议、antd `QRCode` 显式黑白配色）；实测 sandbox iframe 里模块脚本与纹理能加载；件详情「原件 · 图」预览（10 分钟内按「件 × 试玩器」复用预览分享）；用开发库真实数据截图 | **agent 自查截图** | ⑦ |
| F2 | **测试版游戏三个试玩器**（2C 后）：Phaser 4，整数 tick，多入口（关卡试玩、关卡预览、画作查看）；试玩器侧复算一致性向量 | 试玩器测试 + 截图自查 | ⑧ |
| F3 | **前端铺开**：试玩分享页（按用途筛）、算子页的生图供应商设置、`EvidencePicker`、Job 详情候选证据、册编辑选中格试玩 | web 组件测试 + Playwright 布局检查 | ⑦ |
| 4 | **接通**：种子（主题 → 画作 → 关卡 → 建册 → 曲线分配 → 应用 → 发布）；e2e 全链路加网关（W1–W3 取数、撤销后 404） | e2e | ⑨ |
| 5 | **收口**：`pnpm verify:full`（先构建试玩器；暂存树、日志写文件）；文档同步（模块 README、ARCHITECTURE、受影响 ADR）；交付说明（手机局域网扫码列为「待用户手工验证」，不作卡点）；付费冒烟一次（`art.generate` 买 2 张，ADR-0039 §2），实花写进交付说明 | 交付说明 | ⑩ |

**并行方式**：同 M3。主 agent 手工在 ERP4 旁建独立 git worktree（`game-assets-erp4-<名称>`），实现子 agent 各在自己的分支上提交，主 agent 审阅后合入 `m4`，合入即删。2A、2B、2C、2D 四路并行；3 等 2A，F1 等 2B，F2 等 2C。以下共享文件只由主 agent 或第 1 步修改，子 agent 需要改时提出：合同（zod schema、路由声明、SDK 类型与子路径导出）、`pnpm-lock.yaml` 与各 `package.json`、迁移与元数据、host 的 `MODULES` / `GAMES` 与监听装配、`ecosystem.config.cjs`、`run.sh`、`tooling/contract-milestone.ts`、`.dependency-cruiser.cjs`、`.env.example`。

**平台表**（ADR-0002 §3：归属与主键；列与索引写在模块 README 与迁移）

| 表 | 归属 | 主键 | 跨表关系 |
| --- | --- | --- | --- |
| `images.calls` | images | `(job_id, seq)` | `job_id`、`root_job_id` 只存 id（跨模块不建外键）；列含 `sent_by_attempt`、`sender_boot_id`、`state`（`OPENED` / `SENDING` / `RECEIVED` / `RECORDED` / `REJECTED` / `UNKNOWN`）、冻结的 `provider` / `model`、`usage`、`cost`、`sha256`、对象键、`expires_at`；部分索引 `(root_job_id) WHERE state IN ('SENDING', 'UNKNOWN')`（ADR-0019 §3–§4） |
| `images.evidence` | images | `id`（UUIDv7） | `(job_id, seq)` → `images.calls`（同模块外键，唯一）；台账进入 `RECEIVED` 时建；保留期由模块设置 `evidence_retention_days` 决定、表里无到期列（ADR-0018 §4，2026-12-13） |
| `images.settings` | images | `game_id` | 带修订号；`game_id` 只存 id |
| `play.shares` | play | `id`（UUIDv7，即令牌前半段） | `token_hash` 唯一；`item_id` 只存 id，不建外键 |
| `jobs.job_inputs` | jobs | 已有 | 证据引用复用（`ref_kind = EVIDENCE`），不另建表 |

**风险**
- Phaser 在不透明源 iframe 与 CSP sandbox 下：第 0 步已读源码并实验，直接可用、纹理不污染 canvas；剩下的风险是 Loader 依赖 `/players/**` 与 W 组的 CORS 头、高分屏缩放未覆盖，F1 样板实测。
- `compute` 加载游戏代码：线程池任务文件要能按路径加载游戏的出关算法；游戏导出器是闭包，不进线程池（ADR-0026 §5）。
- 只买一次与截止时间交错：发送不接 `cancelSignal`；第 1 步按 `deadline_ms` 检查剩余时间 ≥ 供应商超时 + 对象写入预算，不够就不发；各崩溃点的恢复用 integration 逐点覆盖。
- worker 重启即熔断：旧进程未收完的发送一律判花费不明，同根后续发送被熔断；停机先拒绝新发送并等在途清空，PM2 `kill_timeout` 必须大于供应商超时，否则停机也会造成花费不明。
- 引擎合同变宽：`guard`、`deadline_ms`、`recordCost` 只给平台叶子，不经 SDK 暴露给游戏，第 1 步写类型测试守住。
- CORS 作用域：第 0 步实验确认 `@fastify/cors` 的 `OPTIONS <prefix>*` 进全局路由表、按字符串前缀匹配，无 prefix 时会给整个 api 回预检；W 组必须带专用 prefix，用「prefix 不是其他路由前缀」「作用域外预检无 CORS 头」的测试守住。CORS 不是服务端防线，写请求靠 `X-Client`、取数靠令牌。
- PNG 炸弹：fast-png 没有解压上限，`@erp4/sdk/png` 的逐块预检与限量解压是唯一防线，用 1 GiB 零字节炸弹、块顺序错乱、CRC 错误、位深 < 8 的隔行图写测试。
- 发布时长策略：openai、@fastify/static 的最新版不满两周，已选较早版本；第 1 步安装时若被策略拒绝，按 ADR-0004 记录改选。
- 手机扫码只能人工验证：**不作为收口卡点**（用户 2026-11-29：「这个不用等我,就算有问题,后面再修就可以了,不作为卡点」）；交付说明列为「待用户手工验证」，发现问题按缺陷另修；自动测试覆盖局域网监听的 `Host` 校验、路由白名单与取数。
- 试玩器构建产物落后于源码：构建时写源码哈希清单、api 启动比对，不一致即失败；`verify:full` 先构建。
- 并行时 jsdom 偶发超时（M3 遗留）：先单独重跑确认，不放宽超时。

**估时**：计划口径约 8–9 小时（第 0 步 0.5 h；第 1 步 1 h；2A–2D 并行约 2.5 h；第 3 步 1 h；F1–F3 约 2 h；第 4–5 步约 1.5 h）；按 M3 校准，实际墙钟约 3.5–5 小时。

### M4 交付说明（2026-11-29 完成）

**做了什么**（分支 `m4`，合入 `main`）：
- **第 0 步 开工前**：24 条裁决写进现有 ADR；对抗审查 15 条全部采纳，推翻了原写法里的在途判定、熔断、记费与本机网关；6 个候选库读源码，其中 5 项做了实验：fast-png 无 PNG 炸弹防护、@fastify/cors 预检路由进全局表、OpenAI SDK 隐式读取 8 个环境变量且 `OPENAI_CUSTOM_HEADERS` 关不掉、Phaser 沙箱可用、antd QRCode 暗色反色。
- **第 1 步 合同先行**：11 个接口；路由分组与网关预检；`@erp4/sdk/png`（逐块预检 + 分片限量解压）；引擎 `deadline_ms`、`guard`、`recordCost`、线程池转移列表；依赖规则收紧（游戏 `src/server` 禁 npm 包）；配置（`ERP4_OPENAI_API_KEY`，拒绝 `OPENAI_CUSTOM_HEADERS`，旧名报配置问题，局域网只许私网地址）；试玩器构建与源码哈希清单。
- **第 2 步 四路并行**：
  - images：只买一次台账、`sender_boot_id` 与进程内在途表、同根咨询锁熔断、存活与截止门、收到图事务内只记一次费、停机等在途、假供应商、OpenAI 适配器、M1–M4、证据清理用例；
  - play：分享令牌只存哈希、网关、`/players` 静态与 helmet、局域网第二实例、`/api/docs`（swagger-ui，对合同隐藏）；
  - 测试版游戏：测试关卡格式、整数 tick 规则、构造式生成器、像素化与准入、线程池搜索、导出器；
  - 导出打包进线程池。
- **第 3 步**：产件接生图证据（受理锁证据、`readEvidence`、停止购买）；`rootAdmit` 沿调用闭包前置检查与冻结；example 买 2 挑 1 与三层树；新增平台队列 `production.batch`。清理四项：images 用 sdk/png 与 msw、`move` 零复制、删除名不副实的 TZ 测试、内存粗测进 perf 层。
- **F1 / F2 / F3**：
  - F1：PlayHost 与件详情试玩、预览，example 便签试玩器；
  - F2：测试版游戏三个 Phaser 4 试玩器；之后规则去重，`src/shared` 提供 `createRun` / `step`，试玩器不再有规则副本；
  - F3：试玩分享页、算子页与生图供应商设置、EvidencePicker、候选图与「用它重选」、册编辑试玩，并修了截图发现的 5 个问题。
- **第 4 步**：测试版游戏注册进 host；种子跑通 Pixel Bus 全链路（主题 → 画作 → 关卡 → 建册 → 曲线分配 → 发布）与 example 三层树；e2e 全链路含导出两次字节相同、令牌经网关取数、本机有私网地址时真实起局域网监听验证白名单；假供应商改为三色图（纯色图过不了 Pixel Bus 准入）。

**验证**（亲自运行）：`pnpm verify:full` 在收口暂存树上通过，数字见收口提交。

**付费冒烟**（用户授权「付费调用 你自己判断」，上限 ≤ 2 美元、≤ 10 次）：
- 在 测试版游戏上切到 OpenAI `gpt-image-2.5-flare`，提交一次 `art.generate`（Job `01a226c4…`）。两个 `images.generate` 子 Job 成功，**实花 0.01203 美元**（每张 0.006015），费用 CONFIRMED，根合计等于两张之和；证据 2 份（约 0.77 MB 每张），7 天内可免费重选。
- Job 最终以 `PIXEL_BUS_CANDIDATES_NOT_ADMITTED` 失败：真实图有大面积白底，珠子只占画面 14% 与 18%，测试算法的准入要求 ≥ 40%。这是测试算法的局限，平台链路（真实发送、只买一次、记费、证据）全部通过。
- 冒烟后已把 测试版游戏切回 FAKE。

**样板截图**（agent 自查，供事后查看）：会话草稿目录 `scratchpad/m4-shots/`。
- 1–6：F1 与第 4 步——便签预览与试玩、Pixel Bus 关卡预览与试玩（含 1024×700）、画作、三层树、曲线册；
- 10 起：F3——试玩分享、算子、证据选择、候选图与重选、册编辑试玩、像素缩略图。

**待用户手工验证（不作卡点，用户 2026-11-29）**：手机扫码打开局域网试玩。需要先在 `.env` 设 `ERP4_PLAY_HOST`（本机私网地址）与 `ERP4_PLAY_PUBLIC_HOST`（手机访问的主机:端口），再重启 api。

**用户裁定**：
- M4 定稿依赖：fast-png、openai、@fastify/static、@fastify/cors，外加 @fastify/helmet 与 @fastify/swagger-ui（用户「按建议」并要求加 swagger-ui）；
- 付费调用由 agent 判断；
- 密钥改名 `ERP4_OPENAI_API_KEY`；
- 手机扫码不作卡点。

**agent 裁决清单**（均已写进对应 ADR）：
- 台账以 Job 为单位 `(job_id, seq)`，去掉 `count`；
- 在途按发送进程判定，UNKNOWN 态；
- 熔断只读台账加同根咨询锁；
- 发送前存活与截止门；
- 费用只记一次；
- RECEIVED 时建证据，`IMAGE_LOST`、`IMAGE_SEND_DEFERRED`、`IMAGE_PROVIDER_REJECTED`；
- 停机等在途后关引擎；
- `rootAdmit`；
- `production.batch` 队列；
- 网关 CORS 专用前缀与 `origin: ["null"]`；
- `/players` 由 helmet 只开三个头，关 X-Frame-Options 与 CORP，403 改答 404；
- 局域网只许私网地址；
- `@erp4/sdk/png`；
- 游戏 `src/server` 只许 SDK、`src/shared`、Node 内置；
- 导出打包进线程池、回程 `move`；
- example 重选类型名 `example.art_pick`（与 测试版游戏 `art.select` 避开全局重名）；
- 假供应商三色图；
- PlayHost 并入试玩按钮，上限 250；
- 规则去重（`createRun` / `step`）；
- 同时运行的重测试子 agent 不超过两个（负载过高时 jsdom 超时成片）。

**自研说明**（AGENTS §4）：
- PNG 预检与限量解压：fast-png、pngjs、sharp 都没有按 IHDR 限制解压量的选项，已读源码并实验。
- 局域网地址校验：用 Node `net.BlockList`，没有手写地址运算。
- 源码哈希清单：fs + crypto，约 30 行。
- 进程内在途发送表：Map + Promise，约 60 行。
- 试玩 iframe 等比缩放：一个函数 + ResizeObserver；没有专门的库，在外层做 CSS 缩放是通行做法。
- PlayHost 消息过滤：直接用 SDK 的 `isPlayMessage`；考察过 penpal 一类 RPC 库，协议是单向的，用不上。
- Pixel Bus 规则、生成器、像素化：游戏自有算法，从零编写。

**实施偏差**：
- 2A 与 F1 的子 agent 改 `package.json` 被权限分类器拦下，`@erp4/sdk`、`msw` 的声明由主 agent 补上。
- 一个 play 令牌单测有 1/64 的随机失败（篡改末字符可能恰好不变），合入时修复。
- F3 中途有文件被并行修改，子 agent 按磁盘上的内容继续，最终验证全绿。

**遗留与带入后续**：
- M5：
  - 证据、台账、Job 临时文件的清理定时登记；
  - P1 `Location` 指向无 GET 的地址；
  - Y1 `config_issues` 已无来源（删掉旧名 `OPENAI_API_KEY` 提示后），合同复核时决定保留还是删除；
  - W1 产品投影收回 games 合同；
  - 试玩分享页补「创建时间」与「件」筛选；
  - 卡片视图与 Job 产出上的试玩入口。
  - 卡片视图标题缩进（截图自查 #6）；
  - 游戏步骤标题由 SDK 声明，Job 详情不再显示步骤键（截图自查 #2，当前显示键是有意保留）。
- Pixel Bus 重设计（待议）：
  - 准入要考虑真实图的背景占比（冒烟实测 14–18%）；
  - 画作查看是否需要手机试玩（目前只有预览用途）；
  - Phaser 体积约 1.37 MB。
- 风险：
  - 多 agent 并行时 jsdom 偶发超时，按先单独重跑确认处理，没有放宽超时。

### M5 运营能力

**范围**：`schedules`（一套触发器、时区、条件、不叠加、自动暂停、系统定时归属、DONE 保留）、`trash`（统一回收站、恢复与清除顺序）、平台 `audit`（记录、按请求串联、差异、导出、保留期）、档位阶梯编辑（保存同事务重判、试算、回到默认，「十万件 ≤ 5 秒」性能门槛）、件删除与批量、Job 批量重试 / 取消与「已处理」、配置问题、开发命令；页面：新建生产的执行方式（一次性 / 重复 / 条件，前端 croner 预览）、定时生产、回收站、操作记录、产品与档位编辑、首页完整、系统状态「平台维护」一节。

**接口**：D1、I8、I9、I10、J7、J8、J9、L1、L3、L4、L5、S1、S2、S3、S6、S7、S8、S9、S10、S11、T1、T2、T3、U1、U2、U3、U4、Y2。

**验收**
- 补货：循环定时 + 库存条件 + 产件 Job；上次未完不叠加；连续 3 次失败自动暂停；错过不补跑；一次性响过为 DONE 并保留。
- 删除被引用的件列出持有者；回收站批量恢复按来源链与种类顺序执行，逐项结果。
- 操作记录前后差异、按请求串联、平台范围筛选、导出。
- 前后端 croner 触发时间契约测试通过。
- 需求基线 §3 的全部能力编号都有对应实现或已登记为推迟。

### M5 细化计划（2026-11-29 agent 定稿）

前提：M4 已合入 `main`。M5 在短期分支 `m5` 上做，收口后合入 `main`；合同里程碑在第 1 步推进到 `M5`，之后 28 个接口必须全部出现在 OpenAPI 中才能通过累计比对。用户本会话授权「后面你来裁决吧,自动推进可以吗」，下列裁决（R1–R12、A1–A8）由 agent 作出，写进现有 ADR 时注明「agent 裁决，M5」；第 0 步审查的修正注明「M5 审查」，调研结论注明「M5 调研」。

**开工前发现的结构问题**（第 0 步先改 ADR）：
1. ADR-0017 不用 DBOS 定时的理由（「代码静态声明」）已不成立：DBOS 5.7.0 有 `createSchedule` / `applySchedules` / `pauseSchedule` / `triggerSchedule` / `backfillSchedule`，带 `cronTimezone` 与 `automaticBackfill`。仍保留「每分钟一次 tick + 自有表 + croner」，理由已按第 0 步实测重写进 ADR-0017 备选方案（暂停与修改靠轮询生效、下次时刻只在进程内存、cron 方言不同、无一次性规则、业务判定会写进引擎、`automaticBackfill` 即补跑）。
2. 后装配的登记先装配的模块拿不到（items 先于 albums 装配，删除用例拿不到 albums、jobs 的引用检查器；回收站种类、配置检查器、`schedules.scan` 同理），ADR-0013 又禁止延迟取值。按 jobs 服务的先例（`apps/server/host/jobs/jobs-service.ts`）：装配前建、冻结后才能调用，冻结前调用直接抛错。引擎 `scanners` 改为在 `register` 时传入。
3. 审计保留期的 Job 类型放不进 platform 包（platform 不能依赖 `@erp4/jobs`）：新建 `modules/audit`（R8）。
4. ZIP 线程池任务在 `modules/albums/infrastructure/zip-pool.ts`，items 的件导出用不到：挪到 `@erp4/platform` 子路径（R11）。

| 步 | 内容 | 产出 | 提交 |
| --- | --- | --- | --- |
| 0 | **开工前对抗审查与成熟库实现调研**：派一个只读子 agent 审本计划与已改写的 ADR（0012、0013、0014 §7、0017、0020、0021、0023 §4、0040），输出 must-fix / should-fix / follow-up；已排除的选项：ERP3 的两套定时接口、回收站独立表、数据库触发器审计、补跑。重点：①扫描事务（逐行 `FOR UPDATE SKIP LOCKED` + 每行一个保存点；先结算上次的 Job 再处理到期）、与「立即执行」的竞态、`counted_from`；②装配后才能取值的平台服务；③回收站同批排序与保存点、清除时同事务重判派生件；④改阶梯的锁与性能门槛。结论补进 ADR-0004「M5 依赖」。**已完成**：must-fix M1–M6、should-fix S1–S9 与 follow-up 全部采纳并写进 ADR（注明「M5 审查」），依赖结论见 ADR-0004「M5 依赖」（注明「M5 调研」） | 审查结论与 ADR 修正；依赖结论 | ① |
| 1 | **合同先行**（一次加齐，之后只由主 agent 改）：28 个接口的 zod schema、路由声明与错误码，§1.6 的枚举（`ScheduleState`、`ScheduleRunOutcome`（含 `REJECTED`、`MISSED`）、`AuditExportFormat`、`TrashKind` 等）；`Idempotency-Key` 保留前缀 `schedule:`；`contract-milestone.ts = M5`；迁移 `0010_schedules`（`runs` 含 `manual`、`settled_at`）、`0011_audit`（`audit.settings`）、`0012_grade_ladders_runtime`（`source` 加 `RUNTIME`，新表 `items.grade_tombstones`）；模块骨架 `modules/schedules`、`modules/trash`、`modules/audit` 与 host `MODULES`；平台合同：`TrashKind` 改版（`list` 带筛选与 `count`，`restore` / `purge` 带代次，恢复有输出，加 `order(tx, ids, action)`）、平台服务 `references.holders(tx, kind, ids)` 等注册表（在 `assembleHost` 内创建、经 `ctx.platform` 注入，与 `engine.freeze` 同处冻结；只需 `tx` 的引用检查器放第一段静态声明）、引擎 `register({ types, queues, scanners })`、`scan(tx, now)`、`checkDefinition(type, params)`、接收 `tx` 的 `retry` / `cancel`，启动时 `createDbosClient` 先于 `applySchedules`；装配校验补系统定时的 Job 类型与 cron；ZIP 任务挪到 `@erp4/platform` 子路径、`configCheckers` 由 host 汇总为 Y2；依赖（精确版本）；ADR-0040 按 R6、R7、R10 改 Y1 / P1 / D1；G3 `JobType` 加 `steps[{ key, title }]`（R12）；D1 在离线导出 OpenAPI 时一律包含，运行时按 `ERP4_DEV_ENDPOINTS` 决定注册；**桩**：items 新增端口、合同签名与 `module.ts` 接线一次写齐，实现体抛 `Not implemented: M5 2X`（X 为负责的块），各块只替换自己的桩（M5 审查） | 合同测试全绿；装配校验 unit 测试 | ② |
| 2A | **schedules 后端**（ADR-0017）：domain 纯函数（前后端共用的 croner 封装 `{ mode: "5-part", domAndDow: false, fixedTimeRule: "single-value" }`，`next_run_at = nextRun(now)`，`nextRun` 为 null 即 `SCHEDULE_RULE_INVALID`；宽限 5 分钟；一次性 `at` 整分钟且在一年内；时区以 `Intl.DateTimeFormat` 能否构造校验、必填；「这次响铃怎么处理」一张判定表：状态 × 到期 × 未结束的响铃 × 条件 → 结果码 + 迁移）；扫描 `scan(tx, now)`（外层事务在保存点之外一次取全：`SELECT id … WHERE state = 'ACTIVE' AND next_run_at <= $now ORDER BY next_run_at, id FOR UPDATE SKIP LOCKED LIMIT $n`；再每行一个保存点，失败行保留锁、本轮不再处理；每行先按 `schedules.runs` 逐条结算 `job_id IS NOT NULL AND settled_at IS NULL` 的响铃，再处理到期；扫描与 `:trigger` 一律 `source = SCHEDULE`、`source_ref = { SCHEDULE, id }`，提交 `Idempotency-Key = schedule:<id>:<到期 ISO>`，推进 `next_run_at` 与写响铃同一保存点；错过的循环记 `MISSED`，受理业务拒绝记 `REJECTED` 并计入连续失败）；建或改定时只做 `checkDefinition`，`USER` 定时的 Job 类型须 `PUBLIC`；系统定时同步只由 api 启动任务做（`(game_id, owner, key)` `UNIQUE NULLS NOT DISTINCT` upsert，声明消失即删，暂停状态保留，规则未变保留 `next_run_at`）；S1–S11，`actions` 与受理同一判定；`health`（`last_success_at` 早于 `previousRuns(3, now − 宽限)` 第 3 个时刻为超期，暂停中不算）；条件 `ITEMS_STOCK_BELOW` 经 items 服务；配置检查器 `SCHEDULE_DEFINITION_INVALID`。文件边界：`modules/schedules/**`、`modules/items/application/stock.ts`、`modules/items/infrastructure/stock-query.ts`（新文件，不改 `item-store.ts`） | 接口 S1–S11；unit（判定表 × 假时钟、夏令时契约向量）+ integration（不叠加含人工触发、连续 3 次失败暂停（`REJECTED` 计入、`CANCELED` 跳过、人工不计）、`counted_from`、错过记 `MISSED` 不补跑、一次性 DONE / EXPIRED、扫描与立即执行任何先后都不出现重复的定时 Job（人工先：到期记 `SKIPPED_RUNNING`；扫描先：人工照出第 2 个）、防重键重放、定义失效暂停、单行报错不影响其他行且本轮不重取） | ③ |
| 2B | **删除与回收站**（ADR-0020）：全平台锁序 阶梯行 → 件 → 册行 → 格（ADR-0020 §3）；I8 / I9 先 `FOR UPDATE` 锁件（I9 按 id 一次锁全）再 `references.holders`，有持有者 409 + `holders[]`，同批先删产物后删来源；items 回收站种类（同种类按来源链排序；恢复时来源须不在回收站（在库或已清除均可）或同批先恢复，否则 `TRASH_SOURCE_MISSING`；清除同事务重判以它为来源的件，原件台账记无引用时刻）；albums 回收站种类（恢复清掉失效格并列进 `cleared_cells`，已发布恢复为草稿，修订号 +1；清除删行）；`modules/trash`：T1 按删除时间归并（每种类取前 `page × page_size`），T2 / T3 一个事务先排序、先一次锁全（T3：本批涉及产品（含派生件所在产品）按 `(game_id, product_id)` 对阶梯行 `FOR SHARE` → 本批件按 id `FOR UPDATE` → 按 id 锁册；T2 同样先锁件再锁册；恢复册先 `lockAlive` 格里的件再锁册行），再每项一个保存点，207；册被清除后在跑的册 Job 按 `ALBUM_DELETED` 失败；审计 `ITEM_DELETE / RESTORE / PURGE`、`ALBUM_RESTORE / PURGE`。文件边界：`modules/trash/**`、items 与 albums 的删除 / 恢复 / 清除用例、`trash-kind.ts`、`modules/items/infrastructure/trash-store.ts`（新文件，不改 `item-store.ts`） | 接口 I8、I9、T1–T3；integration（与 set-cells / 受理互斥、三类持有者、同批顺序、代次不符、清除后 `purged`、来源已清除时恢复成功、派生件重判、清除与保存阶梯并发不死锁、一批 100 项耗时） | ④ |
| 2C | **档位阶梯编辑**（ADR-0023 §4）：L1、L3、L4、L5；墓碑；`GRADE_*` 校验；保存与回到默认同一事务锁阶梯行 `FOR UPDATE` 并重判全部件（含已删）；ETag 含代码默认摘要；试算用同一条件编译器（一条聚合 SQL 算新旧各档件数，一条取变档样本）；运行时阶梯失效时件判 `PENDING`，配置问题 `GRADE_LADDER_INVALID`。文件边界：items 的阶梯用例、`ladder-store.ts`、`test/perf/**` | 接口 L1、L3–L5；integration（建件 `FOR SHARE` 与保存 `FOR UPDATE` 不交错、墓碑、`GRADE_REFERENCED_BY_CURVE`）；perf：L3、L5 各 ≤ 5 秒——L3 经 HTTP 端到端（含墓碑、审计、ETag），十万件其中 10% 已删，阶梯按上限形状（约 50 档 × 8 组 × 20 条、约 2000 值），大多数件落 `UNGRADED`；若优化为只改有变化的行，改为在两套让大部分件换档的阶梯间来回切；L5 同数据集；perf 只由主 agent 单独跑（ADR-0023 §4） | ⑤ |
| 2D | **操作记录与配置问题**（ADR-0021）：`modules/audit`：U1（`scope`、筛选，`occurred_at` + id 排序，`changes` 读时用差异库算，JSON Pointer 按 RFC 6901 转义，数组整体比较）；U2（首条语句 `SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`，快照里先计数，超上限在写响应头前 422 `AUDIT_EXPORT_TOO_LARGE`，否则键集分批边取边写；断开或出错 `reply.raw.destroy()` 并回滚；语句与空闲事务超时；同一时间最多一个导出；papaparse 分批 `unparse`，防公式注入含全角符号、加 BOM；JSON 输出数组；`changes` 用 microdiff + 约 15 行适配）；U3 / U4；保留期清理 Job 类型（分批删，平台记录不删）与系统定时（每游戏每日）；Y2 由 host 汇总配置检查器，images 加 `IMAGE_PROVIDER_NOT_SET`；按 R6 删 Y1 `config_issues`。文件边界：`modules/audit/**`、`apps/server/host/config-issues.ts`、`modules/images/interface/config-checker.ts` | 接口 U1–U4、Y2；integration（请求带出 Job 执行期记录、平台范围、导出上限、保留期清理） | ⑥ |
| 2E | **Job 批量、件导出、开发命令、带入项**（主 agent 在两波之间穿插）：J7（引擎 `setHandled`）；J8 / J9 按 ADR-0009 §4 同一请求一个事务、每项一个保存点（引擎补接收 `tx` 的 `retry` / `cancel`，取消工作流在提交后执行），207；I10 `items.export` 用平台 ZIP 线程池（512 MB 上限，同输入字节相同，条目名按 ADR-0014 §6 校验）；D1 与 `erp4 dev clear-items`（R10）；`erp4 dev new-game <id>`（C-games-03）；W1 产品投影收回 games 合同、删 play 的 `productView`；三个清理 Job 类型（jobs 临时文件平台级、images 证据每游戏、items 原件回收平台级），包装已有用例 | 接口 J7–J9、I10、D1；http + 少量 integration | ⑦ |
| 3 | **系统定时接线**（2A、2D、2E 后）：`schedules.scan` 经引擎 `register` 交给 tick；四个系统定时声明（原件回收、证据过期、临时文件、审计保留）；跑通「同步 → 到期 → 提交 Job → 健康」 | integration（同步幂等、删声明后行消失、平台级 `game_id` 为空、`health.overdue`） | ⑧ |
| F1 | **样板**：新建生产的「执行方式」（一次性 / 重复 / 条件；`Segmented` + `DatePicker` + `TimePicker`；表单状态与 cron 互转的纯函数；未来 5 次用 croner 算；「高级」手写 cron；提交前 `validate_only`）与操作记录页（筛选、平台范围、同一请求串联、前后差异、导出、保留期设置）；开发库真实数据截图 | **agent 自查截图**（R5） | ⑨ |
| F2 | **管理页**：定时生产页（默认不显示 DONE，系统定时折叠在页末）与定时详情抽屉（执行记录、操作、修改沿用新建表单）；回收站（批量恢复、输入确认文字后永久清除、逐项结果、册恢复列出被清空的格）；素材库批量删除与下载 ZIP；生产记录批量重试 / 取消 / 标记已处理；件、Job、定时详情的「操作记录」节 | web 组件测试 + Playwright 布局检查 | ⑩ |
| F3 | **编辑与总览**：产品与档位的阶梯编辑（react-querybuilder、试算、回到默认、`If-Match`）；首页补全（未处理的失败 Job、未填满的草稿册、配置问题、暂停的定时）；系统状态「平台维护」一节与配置问题；游戏接入页的配置问题；带入项：试玩分享页「创建时间」与「件」筛选、卡片视图与 Job 产出的试玩入口、卡片标题缩进、步骤标题（R12） | web 组件测试 + 截图自查 | ⑩ |
| 4 | **接通**：种子（card-lab 补货定时：循环 + `ITEMS_STOCK_BELOW` + `card_lab.card_draw`；一个一次性定时；几条回收站数据）；e2e（不靠真实时间等待）：建定时 → 立即执行 → Job 成功 → 删件被册阻止并列出持有者 → 删册 → 删件 → 回收站批量恢复 → 操作记录按 `request_id` 串联 → 导出 CSV；到期、错过、暂停的时序在 integration 里注入 `now` 测 | e2e | ⑪ |
| 5 | **收口**：`pnpm verify:full`（暂存树、日志写文件、perf 单独跑）；需求基线 §3 能力编号逐条对照；文档同步（模块 README、ARCHITECTURE、受影响 ADR）；交付说明（含自研说明） | 交付说明 | ⑫ |

**依赖**（第 0 步调研已定，M5 调研）：croner 11.0.1、microdiff 1.6.0、papaparse 5.7.1（服务端）、cronstrue 3.39.0（可选）；版本、读过的实现与放弃的候选见 ADR-0004「M5 依赖」。

**并行方式**：同 M4，主 agent 手工建 worktree，子 agent 各在自己的分支提交，主 agent 审阅后合入 `m5`。同时跑重测试的子 agent 最多两个：第一波 2A + 2B，第二波 2C + 2D，2E 由主 agent 在两波之间穿插；3 等 2A、2D、2E；F1 等 2A、2D；F2 等 2A、2B、2D、2E；F3 等 2A、2C、2D、2E（M5 审查补全）。共享文件只由主 agent 或第 1 步修改：合同（zod schema、路由声明、错误码、`define-module.ts`）、`pnpm-lock.yaml` 与各 `package.json`、迁移与元数据、host `MODULES` 与装配、`tooling/contract-milestone.ts`、`.dependency-cruiser.cjs`、`.env.example`。items 有三块并行改（2B、2C、2E），路由、新增端口、合同签名与 `module.ts` 接线在第 1 步写成桩，各块只替换自己的桩、只碰自己的用例文件；新 SQL 进各自的新文件（`trash-store.ts`、`stock-query.ts`），不改 `item-store.ts`。

**平台表**（ADR-0002 §3）

| 表 | 归属 | 主键 | 跨表关系 |
| --- | --- | --- | --- |
| `schedules.schedules` | schedules | `id`（UUIDv7） | `game_id` 可空（平台级）；系统定时 `(game_id, owner, key)` 部分唯一 `NULLS NOT DISTINCT`；`last_job_id` 只存 id；部分索引 `(next_run_at) WHERE state = 'ACTIVE'` |
| `schedules.runs` | schedules | `id`（UUIDv7） | `schedule_id` → `schedules.schedules`（同模块外键，`ON DELETE CASCADE`）；`job_id` 只存 id；列 `manual`、`settled_at`；索引 `(schedule_id, due_at DESC)` |
| `audit.records` | 平台（已有） | `id` | 只追加；排序列 `occurred_at` |
| `audit.settings` | audit（R8） | `game_id` | 没有行 = 永久保留 |
| `items.grade_tombstones` | items | `(game_id, product_id, grade_id)` | 代码默认里的档位不进墓碑 |
| `items.grade_ladders` | items（已有） | 已有 | `source` 加 `RUNTIME`；失效标记与代码默认摘要 |

**裁决**（agent 裁决，M5）

| # | 问题 | 裁决 |
| --- | --- | --- |
| R1 | 一次性定时到点时条件不成立或上次未完 | 一律 DONE，响铃记录写明原因（只响一次；否则变成隐形循环；ERP3 用户裁定同） |
| R2 | 连续失败口径 | CANCELED 不计数不清零；成功清零；修改、恢复时重置 `counted_from`；只数非人工、已结算的响铃。M5 审查修订：受理时的业务拒绝记 `REJECTED` 并计入连续失败，只有类型消失、非 `PUBLIC`、参数不合 schema 才 `DEFINITION_INVALID` 暂停 |
| R3 | 暂停中能否「立即执行」 | 允许，不查不叠加；扫描把人工触发的 Job 算进不叠加（0040 S10 无暂停拒绝码） |
| R4 | 库存怎么数 | 该产品（限定档位时恰好该档）未删除件数，含已入册；有 `PENDING` 件、产品停用、档位不在当前阶梯时暂停，`CONDITION_ERROR` |
| R5 | 样板截图 | agent 自查（用户授权），交付说明附截图路径 |
| R6 | Y1 `config_issues` 无来源 | 删字段与 `ProcessConfigIssue` 管道；游戏级问题归 Y2 |
| R7 | P1 `Location` 指向无 GET 的地址 | P1 回 201 不带 `Location`，ADR-0006 登记偏差 |
| R8 | 审计模块位置 | 新建 `modules/audit`（settings、U1–U4、保留期 Job）；`audit.records` 写入端口、表与查询留在平台 |
| R9 | 新依赖 | 按第 0 步调研定，写明放弃的备选 |
| R10 | D1 遇持有者 | 拒绝，409 `ITEM_HAS_HOLDERS` + `holders[]` |
| R11 | ZIP 线程池任务 | 挪到 `@erp4/platform` 子路径 |
| R12 | 游戏步骤标题 | G3 `JobType` 加 `steps[{ key, title }]`，ADR-0027 |
| A1–A8 | 技术细节 | 不用 DBOS 动态定时（理由按实测重写）；日与星期按 croner「或」；装配前建、冻结后可调用；J8 / J9、T2 / T3、I9 都是一个事务每项一个保存点（J8 / J9 遵从已采纳的 ADR-0009 §4，计划草案的「每项一个事务」作废）；维护 Job `INTERNAL`，临时文件每小时、其余每日；`erp4 dev new-game` 进 M5；perf L3、L5；收口逐条对照能力编号（预计推迟 C-games-05、06，C-production-17、18、19，C-exports-04，C-system-02） |

**§5 待议表态**：P1、Y1、W1 本次处理；回收站键集分页、Job 记录保留期、多 worker、估算计数、按「或」筛选、OTel、批量容忍度、Pixel Bus 重设计均不变。

**风险**
- 定时是无人值守的付费入口：不叠加、连续 3 次失败暂停、不补跑三道防线逐条 integration 覆盖；种子只用 FAKE 供应商。
- 装配后才绑定的服务在冻结前被调用必须直接抛错，装配 unit 测试守住。
- worker 可能先于 api 起来：扫描只处理已存在的行，系统定时缺失只会让健康显示超期。
- 保存阶梯持有 `FOR UPDATE`，同产品建件最多阻塞 5 秒，由 perf 门槛限住。
- 导出边写边发：计数与上限判断必须在写响应头之前。
- croner 浏览器与 Node 时区数据不同：只影响预览，执行以服务端 `next_run_at` 为准；契约向量只用稳定时区。
- 维护 Job 每天约 24 + 2 + 2 × 游戏数条，「Job 记录保留期」触发条件不变。
- 并行时 jsdom 偶发超时：先单独重跑确认，不放宽超时。

**估时**：计划口径约 12–13 小时；按 M4 校准，实际墙钟约 5–7 小时。

### M5 交付说明（2026-11-30 完成）

**做了什么**（分支 `m5`，合入 `main`）：
- **第 0 步 开工前**：发现并先改 ADR 的结构问题 4 项（ADR-0017 不用 DBOS 定时的理由按实测重写、平台注册表「装配前建、冻结后可调用」、新建 `modules/audit`、ZIP 线程池任务挪进平台）。只读子 agent 对抗审查：must-fix M1–M6、should-fix S1–S9 与 follow-up 全部采纳。读了 croner、DBOS 动态定时、microdiff、papaparse、cronstrue 及其备选的实现并做实验，结论见 ADR-0004「M5 依赖」。
- **第 1 步 合同先行**：
  - 合同：28 个接口的 zod schema、路由与错误码（实现体先抛 `Not implemented: M5 <块>`），§1.6 枚举与前端字典，`contract-milestone.ts = M5`；
  - 迁移：`0010_schedules`、`0011_audit`、`0012_grade_ladders_runtime`；
  - 模块与平台：新模块 `schedules`、`trash`、`audit` 骨架；平台注册表（`references.holders`、回收站种类、配置检查器），`TrashKind` 改版，确定性 ZIP 挪进 `@erp4/platform`；
  - 引擎：`register({ types, queues, scanners })`、`scan(tx, now)`、`checkDefinition`、`retryIn` / `cancelIn`，DBOS 客户端先于定时登记；
  - 合同复核：Y1 删 `config_issues`（R6），P1 不带 `Location`（R7），G3 `JobType` 加 `steps`（R12）。
- **第 2 步 五块**：
  - 2A 定时（ADR-0017）：
    - domain：判定表 `decideRing`（连续失败 → 错过 → 定义失效 → 上次未完 → 条件 → 提交）与 `afterSubmission`；
    - 扫描：外层一次锁全到期行，每行一个保存点，先结算再判定，防重键 `schedule:<id>:<到期 ISO>`；
    - 接口与同步：S1–S3、S6–S11，系统定时同步，配置检查器 `SCHEDULE_DEFINITION_INVALID`；
    - items 的库存计数 `countStock`；引擎 `jobSummaries` 一次读多个 Job 摘要；
    - 前后端 croner 契约向量 `modules/schedules/test/fixtures/cron-vectors.json`，含三个夏令时向量。
  - 2B 删除与回收站（ADR-0020）：
    - I8 / I9：先锁件再查持有者，409 + `holders[]`；
    - items 回收站种类 `ITEM`：按来源链排序，清除时同事务重判派生件、台账记无引用时刻；
    - albums 回收站种类 `ALBUM`：恢复时清掉失效格并列进 `cleared_cells`；清除后仍在跑的册 Job 按 `ALBUM_DELETED` 失败；
    - `modules/trash` 的 T1–T3：按删除时间归并分页；同批按种类与来源链排序；一个事务，每项一个保存点；
    - 全平台锁序有集成测试守住：把锁序改回「先件后阶梯」，用例会复现 40P01 死锁。
  - 2C 档位阶梯编辑（ADR-0023 §4）：
    - 接口：L1–L5，墓碑，ETag 含代码默认摘要；
    - 失效处理：运行时阶梯失效时件判 `PENDING`，报配置问题 `GRADE_LADDER_INVALID`；
    - 性能修复（d77f3a4）：判档改为一条语句。每条来源路径只 JOIN 一次，类型守卫与转换各算一次，判档语句内关 JIT。
  - 2D 操作记录与配置问题（ADR-0021）：
    - `modules/audit` 的 U1–U4：差异用 microdiff 加约 15 行适配；
    - U2 流式导出：可重复读快照，先计数再写响应头，键集分批边取边写；断开或出错时销毁连接并回滚；
    - 保留期清理 Job `audit.purge_expired`；
    - Y2 由 host 汇总全部配置检查器，images 加 `IMAGE_PROVIDER_NOT_SET`。
  - 2E Job 批量、件导出、开发命令：
    - Job 批量：J7 标记已处理；J8 / J9 一个事务、每项一个保存点，取消在提交后执行；
    - 件导出：I10 `items.export`，用平台 ZIP 线程池，512 MB 上限，同输入字节相同；
    - 开发命令：D1 与 `erp4 dev clear-items`，`erp4 dev new-game <id>`；
    - 维护 Job：三个 `INTERNAL` 类型（`jobs.purge_files`、`items.reclaim_blobs`、`images.purge_evidence`）；
    - W1 产品投影收回 `GamesService.declaredProduct`，删掉 play 里的副本。
- **第 3 步 系统定时接线**：`schedules.scan` 经引擎 `register({ scanners })` 交给每分钟 tick。api 启动时同步四个系统定时（Job 临时文件每小时、原件回收与证据过期每日、操作记录保留期每游戏每日），worker 不做同步。顺带修了两处进程崩溃：事务借出的连接被终止（8d60230），连接池里的空闲连接被终止（0661053）。
- **F1 / F2 / F3 工作台**：
  - F1：新建生产加「执行方式」（立即 / 一次性 / 重复 / 条件、未来 5 次预览、`validate_only`）；操作记录页（筛选、平台范围、按请求串联、前后差异、导出、保留期）；
  - F2：定时生产页与定时抽屉；回收站页（批量恢复、输入确认文字后清除、逐项结果）；素材库批量删除与下载原件 ZIP；生产记录批量重试 / 取消 / 标记已处理；件、Job、定时详情的「操作记录」节；
  - F1 / F2 对接（f557140）：定时「修改」沿用新建表单，创建后打开定时抽屉，操作记录节「查看全部」；
  - F3：产品与档位的阶梯编辑（试算、回到默认、412 重载、错误指针定位）；首页待处理；系统状态「平台维护」；游戏接入的配置问题页签；带入项（试玩分享筛选、卡片与 Job 产出的试玩入口、卡片标题对齐、步骤标题）。
- **第 4 步 接通**：
  - 种子：card-lab 补货定时（每天 9 点、`ITEMS_STOCK_BELOW`、`card_lab.card_draw`），一个一次性定时，一册加一条来源链的回收站数据；重跑不重复。
  - e2e 主链路：建定时 → 立即执行 → Job 成功 → 删件被册阻止并列出持有者 → 删册 → 删件 → 回收站批量恢复 → 操作记录按 `request_id` 串联 → 导出 CSV。
  - e2e 件导出：经真实 worker 执行，J12 下载 ZIP 后逐条目核对字节（8bc837a 改用 fflate 读 ZIP）。
- **测试治理**（9b8d99e，用户「按建议 实现 1 和 2」）：`TEST_WORKERS` 控制测试并发；类型检查限并发 6 并开 incremental；子 agent 只跑 `test:affected` 和自己的 integration，全量 verify 由主 agent 合入时跑。3cdd0fc：依赖规则排除包根的 `*.config.ts`。
- **规范**（用户同意后改 AGENTS §7）：代码注释改中文（6b68b80）；写清错误相关内容的语言（ce8d2f1）。

**验证**：
- 主 agent 在收口暂存树上运行 `pnpm verify:full`，数字见收口提交。
- 各块的验证命令与结果见各自提交的「验证：」段。
- perf 由主 agent 单独跑。

**性能**（本机实测，引自 d77f3a4、937384b 提交）：
- 档位阶梯十万件（其中 10% 已删，阶梯按上限形状 50 档 × 8 组 × 20 条）：
  - L3 保存经 HTTP 端到端 1.9–4.2 s，L5 试算约 1.2 s，门槛 ≤ 5 s；
  - 机器负载 29 时 L3 为 6.7 s，余量不大（已登记待议）。
- 根因是 JIT：旧编译器每组、每条路径一个 `EXISTS` 子计划，计划代价越过 `jit_above_cost` 后，PostgreSQL 对巨型表达式做 JIT 编译。50 件即需 101 s，关掉 JIT 只要 0.35 s。
- 改法：判档改成一条语句，判档语句内关 JIT（ADR-0023 记录了 SQL 形状和关 JIT 的理由）。差分测试用 250 套阶梯 × 400 件，比对新旧判档结果一致。
- 回收站一批 100 项：`batch-delete` 213 ms、`batch-restore` 130 ms、`batch-purge` 239 ms。

**样板截图**（agent 自查，用户事后查看；R5）：
- 真实数据截图（开发库种子数据）：`/private/tmp/claude-501/-Users-admin-Code-Game-other-game-assets-erp3/12f179ef-0644-4cbe-8e1f-10ebe395ae6f/scratchpad/m5/real/`。共 8 张：01 首页、02 定时生产、03 定时抽屉、04 回收站、05 操作记录、06 新建生产（条件）、07 系统状态、08 阶梯编辑。自查发现回收站册行缺缩略图，已在 50f4c66 修复。
- mock 截图（组件测试数据）：同目录下的 `m5/shots/`，共 19 张：操作记录（列表、差异、保留期）、执行方式（重复、条件）、定时页与抽屉、回收站、素材库与生产记录批量、F3 各页。

**用户裁定**（本阶段原话）：
- 自动推进授权：「后面你来裁决吧,自动推进可以吗」。计划、样板截图、依赖、ADR 修订与技术取舍由 agent 裁决并记录。
- 测试治理：「按建议 实现 1 和 2」，即测试并发可控，以及类型检查增量化与限并发。
- 代码注释改中文：「按建议」，见 AGENTS §7。
- 错误相关内容的语言：「按建议」。错误码、日志事件名与开发者诊断信息用英文；problem 的 `title`、`detail` 用中文。
- 「先不调研,先把 erp4 完成」：Pixel Bus 玩法重设计的同类游戏调研不与 M5 并行，M5 收口后再开（见 §5 待议「Pixel Bus 玩法与难度重设计」）。

**agent 裁决清单**（均已写进对应 ADR，注明「agent 裁决，M5」「M5 审查」或「M5 调研」）：
- R1–R12（见上文「M5 细化计划 · 裁决」）：
  - R1：一次性定时到点一律 DONE；
  - R2：连续失败口径（受理时的业务拒绝记 `REJECTED` 并计入，CANCELED 跳过）；
  - R3：暂停中允许「立即执行」；
  - R4：库存口径；
  - R5：截图自查；
  - R6：删 Y1 `config_issues`；
  - R7：P1 不带 `Location`（ADR-0006 偏差）；
  - R8：`modules/audit`（ADR-0012）；
  - R9：依赖（ADR-0004）；
  - R10：D1 遇持有者整体拒绝（ADR-0038）；
  - R11：ZIP 任务进平台（ADR-0012）；
  - R12：步骤标题由 SDK 声明（ADR-0027）。
- A1–A8：
  - 不用 DBOS 动态定时（ADR-0017 备选方案）；
  - 日与星期按「或」；
  - 平台注册表装配前建、冻结后可调用（ADR-0013 §2）；
  - J8 / J9、T2 / T3、I9 一个事务、每项一个保存点（ADR-0009 §4、ADR-0015 §6、ADR-0020 §3）；
  - 维护 Job 为 `INTERNAL`，临时文件每小时、其余每日（ADR-0017 §3）；
  - `erp4 dev new-game` 进 M5（ADR-0038）；
  - perf 测 L3、L5（ADR-0023 §4）；
  - 收口逐条对照能力编号（本节下表）。
- 第 0 步审查修正 M1–M6、S1–S9（ADR-0013、0014 §7、0016、0017、0020 §3、0021、0023 §4）：
  - M1：扫描在保存点之外一次锁全，失败行本轮不再取；
  - M2：扫描与 `:trigger` 一律以 `source = SCHEDULE` 受理；
  - M3：按响铃逐条结算，增加结果码 `REJECTED` / `MISSED`；
  - M4：全平台锁序 阶梯行 → 件 → 册行 → 格；
  - M5：croner 选项固定，夏令时契约向量；
  - M6：恢复件时来源可以已被清除；
  - S1：`next_run_at = nextRun(now)`；
  - S2：时区以 `Intl.DateTimeFormat` 能否构造来校验；
  - S3：DBOS 客户端先于定时登记；
  - S4：注册表与 `engine.freeze` 同处冻结；
  - S5：重写 ADR-0017 备选方案；
  - S6：审计导出边写边发，登记为 ADR-0016 的例外；
  - S7：perf 形状；
  - S8：桩与文件边界；
  - S9：健康按 `previousRuns(3)` 判超期。
- 实施中的自裁：
  - J8 / J9 改为锁树根，不锁 Job 行（ADR-0015 §6）；
  - `items.export` 为 `PLAIN` + `PUBLIC`（ADR-0040 I10）；
  - U4 超范围回 400 `INVALID_REQUEST`、L4 补 `PRODUCT_DEACTIVATED`（ADR-0040）；
  - 原件保留期作为系统定时的 Job 参数 `retention_days = 30`，不用环境变量；
  - 判档关 JIT（ADR-0023）。

**自研说明**（AGENTS §4）：
- **定时扫描与判定表**：「这次响铃怎么处理」是一张纯函数判定表，外加扫描事务（一次锁全，每行一个保存点）。DBOS 动态定时读过实现：暂停与修改靠轮询生效，下次时刻只在进程内存，cron 方言不同，没有一次性规则，`automaticBackfill` 就是补跑；条件、不叠加、失败计数还得写进引擎。所以只用它做每分钟 tick（ADR-0017 备选方案）。cron 解析用 croner，没有自写。
- **差异整形**：microdiff 之上约 15 行（数组整体比较、RFC 6901 转义）。放弃的库：jsondiffpatch（自有 delta 格式，转 JSON Patch 丢旧值，NaN 变 `null`，292 KB）、fast-json-patch 与 rfc6902（输出不带旧值）。
- **回收站归并分页与同批排序**：每个种类取前 `page × page_size` 条，按删除时间归并；同批按 `restoreAfter`、来源链与请求顺序排序，每项一个保存点。这是业务编排，没有对应的通用库；数据量大时改键集分页（已在待议）。
- **审计导出流**：可重复读快照、先计数再写头、键集分批、断开时销毁连接。CSV 用 papaparse 分批 `unparse`。放弃 csv-stringify：设了 `record_delimiter` 后，含换行的字段不加引号（实验复现）。
- **全平台锁序**：是一条规则，不是代码库，由集成测试守住（死锁复现用例）。

**实施偏差**：
- 第 1 步：
  - ZIP 从平台主入口导出，没有走子路径；
  - 系统定时的 cron 校验由 host 在装配第二段之后调 `SchedulesService.cronProblem`，一次报全；
  - 引用检查器只静态声明；
  - 系统定时唯一性用 `coalesce` 表达式索引；
  - 批量上限在 handler 里判，OpenAPI 不带 `maxItems`；
  - `grade_ladders` 加 `updated_at`，`runs` 加 `job_state`；
  - `ComputeTask.moveResult` 由 runner 移回。
- 2A：
  - S3 响应映射改为展开写；
  - `SchedulesService` 加 `syncSystem`，引擎加 `jobSummaries`（避免 N+1）；
  - 自裁的口径：从未成功时健康以 `created_at` 为参照；错过次数上限 10000；恰好 5 分钟宽限算未错过；一次性 `at` 须晚于现在；列表默认 `next_run_at` 升序；系统定时的规则或 Job 变化时重置 `counted_from`；连续失败只读最近 20 条。
- 2B：
  - `TrashEntry` 加 `actions`；件的 `actions.delete` 与删除同一判定；
  - `ALBUM_DELETED` 用于清除后仍在跑的册 Job。
- 2C：
  - 试算用一条 `MATERIALIZED` CTE（计划写两条），只计在库件；
  - L4 遇已离开代码的产品回 422 `PRODUCT_DEACTIVATED`（0040 原未列，已补）；
  - 回到默认时丢掉的运行时档位进墓碑；
  - L2 挪进 `edit-ladders`；
  - 上限阶梯一度无法达到性能门槛（50 件 104 s），根因 JIT，经 d77f3a4 解决，上限没有收紧。
- 2D：
  - Y2 接线改了 6 个文件（`ApiAppOptions.configIssues` 等）；
  - 「同时最多一个导出」做成排队，不拒绝；
  - 导出上限 10 万条，语句超时 30 s，空闲事务超时 60 s；
  - U4 超范围回 400 `INVALID_REQUEST`（0040 原写 422，已改为与平台统一的 schema 校验一致）。
- 2E：
  - J8 / J9 锁本批 Job 所在树的根，不锁 Job 行，避免与树序成环（已补 ADR-0015 §6）；
  - `items.export` 为 `PLAIN` + `PUBLIC`，因为没有单一目标（已补 ADR-0040 I10）；
  - 受理后软删的件照常导出，已清除的件报 `ITEM_CONTENT_MISSING`；
  - images 清理按游戏、分批执行；
  - D1 产品不在目录时回 404；
  - `clear-items` 需要 `--confirm`（已补 ADR-0038）。
- 第 3 步：
  - 集成测试用 SQL 把 `next_run_at` 挪到过去来模拟到期，不注入引擎时钟，避免与健康判定用的真实时钟错位；
  - 「重启后回看」以新进程连跑两次 tick 代表；
  - `SYSTEM_TIMEZONE` 移进 schedules 合同；
  - 装配的 `Owned` 带模块名。
- F1 / F2 / F3：
  - 导出用 fetch 取 blob，读 `Content-Disposition` 得文件名；
  - 重复规则同时提供「每 N 分钟」与「每 N 小时」；
  - `BatchBar` 加 `BatchOutcome`；`useSelection` 记住看过的行；`ApiError` 加 `holders`；
  - 下载弹窗不复用 `ExportPanel`；
  - 操作记录节有三份重复实现（已登记待议）；
  - 首页配置问题计数共用 `page_size = 200` 的查询；系统状态的新块不轮询；平台对象不链接；
  - 试玩分享的「创建时间」用预设区间（当时不知道 dayjs 已显式引入，可改 `RangePicker`）。
- 依赖：dayjs 1.11.23 改为 `apps/web` 显式依赖；fflate 加为 `@erp4/server` 的 devDependency；cronstrue 最终未引入（ADR-0004「M5 依赖」已补登）。
- G3 返回全量类型（含 `INTERNAL`），新建生产页只列可提交的 `PUBLIC` 类型。

**遗留与带入后续**：
- 已登记 §5 待议：
  - 两个回收站批量交叉可能死锁；
  - images 清理被 500+ 条绑定证据卡住；
  - hijack 后导出请求没有完成日志；
  - images 配置检查器只沿游戏的 `child_types`；
  - ConditionBuilder 接近白名单行数上限；
  - 操作记录节三份重复；
  - L3 在高负载下余量不大。
- 风险：
  - 定时的结算发生在下次到期时，健康与暂停滞后一个周期；
  - CANCELED 跳过只有 unit 覆盖；
  - 定时列表一次取 200 条；
  - e2e 跨整点时可能多出一条 `jobs.purge_files`（断言已按具体 Job，不按总数）；
  - 按游戏隔离的清理缺跨游戏测试；
  - 回收站册的缩略图可能指向已清除的件；
  - `ladder-editor.tsx` 381 行。
- follow-up：
  - items 与 albums 各有一份「按媒体类型选压缩级别」的函数，可收进平台 zip；
  - 试玩分享「创建时间」改 `RangePicker`；
  - `schedules` 在 `package.json` 与 `depends` 里声明了 `games`，但代码只读注册表、不调 games 服务；下次改动时核实是否删除。
- 后续阶段：
  - 能力编号推迟的 7 项（见下表）；
  - Pixel Bus 玩法与难度重设计（待议不变）；
  - M4 留下的手机扫码手工验证仍待用户。

**能力编号对照**（需求基线 §3 共 70 条：C-albums-06 已被 §9「曲线评估」裁定删除；其余 69 条中实现 62 条、推迟 7 条。接口编号见 ADR-0040）

| 编号 | 实现位置 | 里程碑 |
| --- | --- | --- |
| C-games-01 | G1、G3、G9；SDK `defineGame` | M1–M2 |
| C-games-02 | host 两段装配校验（`apps/server/host/assembly/`），一次报全 | M1 |
| C-games-03 | `erp4 dev new-game <id>`（`apps/cli/src/new-game.ts`） | M5 |
| C-games-04 | 游戏接入页 + Y2 配置问题页签 | M2、M5 |
| C-games-05 | M9 交付（游戏工具，用户 2026-12-06） | G10、G11 |
| C-games-06 | 推迟（按游戏启用平台模块，触发条件未出现） | — |
| C-products-01 | G2；启动同步与停用（`games`） | M1 |
| C-products-02 | items 建件与导入的属性、媒体类型、内容校验（I11、产件建件） | M2 |
| C-products-03 | 来源角色（SDK 产品声明、`items.item_sources`） | M2 |
| C-products-04 | L1–L4；墓碑、建件即判、保存重判 | M2、M5 |
| C-products-05 | L5 试算 | M5 |
| C-products-06 | G2 产品投影（关键属性、单位、枚举中文、报告结构、图标与代表色） | M1–M2 |
| C-items-01 | 产件建件经 `items` 服务；原件内容寻址、报告附件 | M2 |
| C-items-02 | I2、I3 | M2 |
| C-items-03 | I4–I7、A18 | M2–M3 |
| C-items-04 | I6 | M2 |
| C-items-05 | I8、I9；素材库批量删除 | M5 |
| C-items-06 | I10 + J12（原件 ZIP）；并排对比与属性表 CSV 在前端 | M3、M5 |
| C-items-07 | I11 | M2 |
| C-items-08 | 系统定时 `items.reclaim_blobs`（30 天） | M5 |
| C-items-09 | D1 + `erp4 dev clear-items` | M5 |
| C-production-01 | J3、G3 | M2 |
| C-production-02 | 引擎父子 Job、编排与叶子（`packages/jobs`） | M1–M2 |
| C-production-03 | `production` 产件、偏好排名、`matched` | M2 |
| C-production-04 | `production` 批量（冻结计划、如实失败、条目复用） | M2 |
| C-production-05 | 游戏上下文读原件、报告与内容校验 | M2–M4 |
| C-production-06 | 线程池（`ComputeTask`）；Pixel Bus 搜索 | M4 |
| C-production-07 | J6、J9；超时 | M2、M5 |
| C-production-08 | J5、J8 | M2、M5 |
| C-production-09 | Job 类型声明式自动重试（`retry`：次数、退避、错误码） | M2 |
| C-production-10 | 队列并发、限速、分区（`defineQueue`）、优先级（J3 `priority`） | M2–M3 |
| C-production-11 | DBOS 步骤检查点与每分钟对账 | M1 |
| C-production-12 | J3 `validate_only` | M2 |
| C-production-13 | G4 | M2 |
| C-production-14 | A14 | M3 |
| C-production-15 | J11 | M2 |
| C-production-16 | J1、J2、J7；生产记录批量操作 | M2、M5 |
| C-production-17 | 推迟（按类型运行统计） | — |
| C-production-18 | 推迟（跨 Job 费用统计；单个 Job 的费用与根合计已在 M4 随 C-images-04 实现） | — |
| C-production-19 | 推迟（Webhook，待议「Job 外部回调」） | — |
| C-schedules-01 | S1–S3、S6、S7、S10；新建生产「执行方式」 | M5 |
| C-schedules-02 | S8、S9、S11；扫描判定表 | M5 |
| C-schedules-03 | 条件 `ITEMS_STOCK_BELOW`（items `countStock`） | M5 |
| C-schedules-04 | S1 系统定时只读与 `health` | M5 |
| C-schedules-05 | 前端 croner 未来 5 次预览（与服务端契约向量一致） | M5 |
| C-images-01 | M3、M4；`images.generate`、只买一次台账 | M4 |
| C-images-02 | 假供应商 | M4 |
| C-images-03 | 购买熔断、停止购买 | M4 |
| C-images-04 | 费用记在尝试上、根合计 | M4 |
| C-images-05 | M1、M2；凭证据重选 | M4 |
| C-albums-01 | A2–A4、A6、A7、A10 | M3 |
| C-albums-02 | A11、A12、A19 | M3 |
| C-albums-03 | A8、A9 | M3 |
| C-albums-04 | A14、A16、G6 | M3 |
| C-albums-05 | 曲线分配算子；测试版关卡导出器 按曲线行校验 | M4 |
| C-albums-06 | 已删（需求基线 §9「曲线评估」） | — |
| C-albums-07 | A11（册编辑册位地图） | M3 |
| C-albums-08 | A1 | M3 |
| C-exports-01 | A17、J12 | M3 |
| C-exports-02 | A17、G7 | M3–M4 |
| C-exports-03 | A17 `failure.problems[]` | M3 |
| C-exports-04 | 推迟（写盘交付，待议） | — |
| C-trash-01 | T1–T3；回收站页 | M5 |
| C-play-01 | G8、P1、W1–W3 | M4 |
| C-play-02 | 件详情「图」预览 | M4 |
| C-play-03 | P2、P3 | M4 |
| C-audit-01 | U1–U4；操作记录页与详情「操作记录」节 | M5 |
| C-system-01 | Y1、Y2；系统状态页「平台维护」 | M1、M5 |
| C-system-02 | 推迟（调用链可观测，待议 OpenTelemetry） | — |
| C-cli-01 | Y3；`apps/cli` | M1 |

### M6–M8 平台收口、Job 链路、出关链路（2026-12-03 起）

**诉求**（用户 2026-12-03）：借鉴 Kiln（不强行对齐）把 ERP4 收口到最佳规范——**稳定的收进平台、可变的留给游戏模块**；先夯实架构基建（入口、测试规范与门禁、游戏接入合同、链路体检），项目整体收口后再夯实 Job 链路与出关链路，目标是**稳定出关、耗时可控**。

**判据**（第一性原理）：每加一款游戏都要重写的归游戏；每款游戏都要、且必须一致的归平台，并由门禁保证而不靠自觉。平台与游戏的唯一接口是 `@erp4/sdk`。

**做法**（supervisor）：每个里程碑节点先就地改写对应主题的 ADR（一题一篇，按 ADR-0002 §5 直接改写旧结论）→ 只读子 agent 对抗审查 → 子 agent 在 worktree 实现 → 主 agent 审核、验收后 `--no-ff` 合入 main → 下一节点。只写节点，不预先写全部细化计划。

| 节点 | 主题 | ADR | 验收要点 |
| --- | --- | --- | --- |
| M6-1 入口与运行 ✅ `b73fa6c` | `./run.sh` 只管环境（`up` 等就绪、`status` 报就绪与崩溃循环、`.env` 为进程配置唯一来源、`logs` 含 players，删 `verify` / `test`）；`pnpm` 管质量与生成；`erp4` CLI 补请求体与 `job wait`、`status`；退出码 0 / 1 / 2；唯一命令索引 + 一致性测试 | ADR-0038 | 命令索引测试通过；`up` 返回即就绪 |
| M6-2 测试规范与验收证明 ✅ `90c76a8` | perf 移出 `verify:full`、单列 `pnpm perf`；`verify:full` 写证明（暂存树哈希、各层数字、最慢用例）；耗时预算；`testing.md` 扩为完整规范，规则与强制手段成表 | ADR-0037 | `verify:full` 稳定全绿并有证明 |
| M6-3 游戏接入合同 ✅ `2e39680` | Job schema 严格性装配校验；`@erp4/sdk/testing` 提供引擎同形的 `runJob` 夹具（对照表 + 对照测试）与 Job 接入测试（可跑、同种子字节相同、类型全覆盖）；游戏交付清单（必备 / 有则必须 / 可选）。先只对 pixel-bus 强制 | ADR-0027 | pixel-bus 通过 Job 接入测试；new-game 指南更新 |
| M6-4 整体收口 ✅（合入 main，2026-12-03） | `pnpm drill:game`（临时 worktree 用脚手架建游戏 → 按结构化接入步骤接入 → 验证 → 清理；接入步骤由 `integrationSteps` 一份数据生成打印文本与演练动作）；ARCHITECTURE、指南与路线图同步 | ADR-0038、0027 | `pnpm drill:game` 通过；`verify:full` 全绿 |
| M7 Job 链路夯实 ✅ `5f9a76e` | 引擎、编排、重试、取消、超时、恢复的稳定性；已知输入：结果不合 schema 时现为可重试的 `INTERNAL_ERROR` 且不带路径（M6-3 审查） | ADR-0014、0015 | ① 开发库连续 50 个 `level_make`（含 4 / 8 候选与一批 8 条 `levels_make`，假供应商）链路层失败 0，算法失败以登记码或 `JOB_EXECUTION_ERROR`（不可重试、带 detail）出现；② `INTERNAL_ERROR` 且可重试且无 detail 的失败为 0，`JOB_RESULT_INVALID` 三处路径各有测试；③ 空闲机器单关 1 候选端到端 P95 ≤ 5 s，子 Job 提交到开跑 P95 ≤ 0.3 s；④ 批量 8×8：基线与改后对比 P95 与最早完成时间，queued / running 可分辨；⑤ 负载 ≥ 2×核数下 jobs、images integration 连跑 5 次全绿；⑥ crash 测试三种全绿；⑦ 截止语义测试；**实测**（负载 6–13）：59 个根 Job、686 个 Job 失败 0；单关链路开销 p50 0.48 s、最大 0.78 s，子 Job 排队 p95 204 ms（空闲补测：开销最大 0.75 s、排队最大 222 ms）；批量 8 树依次完成（47→216 s）；④ 不再要求改前基线（旧代码无法在同一环境复现，出队顺序由 `priority.test.ts` 确定性断言证明，agent 裁决）；⑤ 20 个满载进程（负载 28–42）下 jobs + images integration 连跑 5 次全绿（修了 crash-recovery 按真实时间赛跑，`91f5c59`） |
| M8 出关链路夯实 ✅ `bdc8a3b` | 稳定出关、耗时可控（含 perf 门槛校准与优化）；已知输入：pixel-bus 旧 perf 门槛（每次评估 p95 20 / 100 / 200 / 400 ms）实测 40 / 205 / 462 / 551 ms 全部未达标，但每次评估与单关耗时不对应；unit 软预算超出 9 例，在 pixel-bus；P2 时 `mixed-hard` 偶发求解器断言失败已修。进度（分支 `m8-level`）：耗时构成实测（父局面复制缓存不做、开发库慢在排队）；B2-0014 §4 门槛改为单候选 build + measure CPU 秒（testset-v3 每尺寸 2 张，`candidate-cpu.test.ts`）加确定性快照（`candidate-snapshot.test.ts`），`pnpm perf` 与用例开跑前等负载 ≤ 1.5；结算核心不改输出的常数优化（各色堆按需建、移位键、popcount 表等），testset-v3 同配置出关逐例哈希一致；B2-0010 `level_build` 超时曾降到 10 分钟，按 R52 回到 30 分钟；门槛已在空闲机器校准（38×52 城市夜景 41 s 等）。**收口**：main 上 `pnpm perf` 25 例 24 过，1 例（火箭升空）因负载守卫等满 300 s 负载仍 1.81 失败、单跑通过；守卫阈值随后按本机空闲常态改为 3（B2-0014 §4），重跑见下；开发库空闲单关端到端 17×18 0.5 s、24×28 3 s、30×32 4.5–14 s、38×42 12–19 s、38×52 12–17 s，9 / 9 成功 | B2-0010、0014 | ① B2-0014 §4 门槛在空闲机器 3 轮校准并冻结（2026-12-03 已校准），`pnpm perf` 全绿；② 优化前后 testset-v3 同配置出关 `content_sha256` 逐例一致、`rules-core-parity` 与 `pipeline-golden` 不变；③ 单关端到端按尺寸实测记录（空闲、单个 `level_make`、1 候选）；④ 单关耗时：用户裁定 R52 现阶段不设上限、单关超 30 分钟才考虑调优；冻结样本实测最慢 55.5 s（原 162 s）、p50 5.7 s |

### B2 Pixel Bus 接入（2026-11-30 完成）

出关的排布、加难选择、对局与搜索预算可按 Job 指定（B2-0010 §1）。

**结论**：正式游戏 `games/pixel-bus`已接入 ERP4，在真实 api + worker 进程上走通「主题 → 画作（真实生图）→ 编排出关 → 曲线分配 → 发布 → 导出 → 试玩」。它是**游戏接入验证**，不是平台里程碑：不新增接口、合同里程碑不变；平台只补了接入时缺的四项基建。出关比旧版快几个数量级（旧版单关最慢 47 分钟，现在真实画作单关约 10 s），难度区间仍是暂定值，待用户试玩校准。设计与理由在游戏内 ADR [`games/pixel-bus/docs/`](../games/pixel-bus/docs/README.md)（B2-0001–0012），本节只写交付。

**用户诉求**（原话与要点，2026-11-30）：
- 新建 `games/pixel-bus` 作正式项目（测试版游戏已于 2026-12-09 删除）；在游戏模块内按主题写 ADR 式文档；关卡生成用 Job 编排（多步），不是一步执行；平台能力不够就补基建。
- 旧版「两处都拆」：规则与设计意图取设计包 旧版设计包，代码取 ERP3 测试版游戏。
- 「只需要把出关好好设计下,整体其实不用变,就是感觉载客数有时候太多了 超过五六十了 ,而且感觉是规格档位没调好,想关指标没设计好 竞聘没这么多,可以适当调低规格参数,降低档位难度,你该解决的是如何优化出关的算法,更快更好的方式求解」——规则整体不变，调低规格与档位，出关算法更快更好。
- 「开发中就用真实生图」（agent 自设上限：pixel-bus 开发累计 ≤ 5 USD，到 4 USD 告知用户）。
- 「你自己裁决吧…今晚你负责把 beadbus2 接入 erp4」：全部技术与设计取舍由 agent 裁决并记录。
- 竞品资料用户说「可能不准」：竞品数字不作依据。

**做了什么**（分支 `b2`，`git log main..b2` 的提交正文含各块的动机、改动、验证）：
- **调研与拆解**：只读拆解设计包 D2 / D3 与 ERP3 测试版游戏（规则、代码地图、旧版出关管线与耗时、旧求解器、参数与指标诊断、试玩器与导出、可保留的测试向量），并做求解与生成调研（含原型）。结论写进 B2-0001 的「旧版三个问题」：量太大（常态 45–55 车、平均座位 35–50）、指标不量「量」、出关慢（单关最慢 47 分钟）。调研材料在会话临时目录、未入库，用到的数字已写进各篇正文。
- **游戏内 ADR**（922c8a7、e03ab08）：12 篇，定位与范围、规则、关卡格式与见证、主题、画作、编排、求解器、指标与档位、试玩器、导出、测试与向量、平台缺口。开工前派只读子 agent 对抗审查，must-fix M1–M5、should-fix 1–12 与 follow-up 全部采纳（e03ab08：编排吞吐与截止、画作按曲线行、预算三态、命名空间 `pixel_bus.*`）。实现中每块把偏差写回对应篇的「实现修订」。
- **平台基建**（合入 5f57325；B2-0012 的 G1、G4、G7、G8）：
  - G1 CPU 队列（1a67cf9）：`jobs` 登记 `jobs.compute`，并发取 `compute_threads`，装配拒绝把编排类型放上去；SDK 新增封闭枚举 `GAME_QUEUES`，游戏 Job 的 `queue` 收紧为只能取它（ADR-0014、0015 §3、0026、0027）；
  - G4 多色假供应商（688023f）：`fake-multi` 画白底居中椭圆、按扇形分 N 色，N 读提示词，同输入同字节（ADR-0019 §2）；
  - G7 游戏内 ADR（1c0b779）：ADR-0002 §1 文档清单加「游戏内 ADR」一类，ADR-0030 Pixel Bus 第二步指向 pixel-bus；
  - G8 脚手架改类型名（8a305aa，另有 843b2b3 不复制增量缓存）：`erp4 dev new-game` 把模板 Job 类型改到新游戏 id 的命名空间（ADR-0038 §2、ADR-0027 §6）。
- **合同先行**（c330472）：产品主题、画作、关卡及属性；默认档位阶梯（入门 / 休闲 / 挑战，挑战按列数分两组）；Job：`theme_record`、`art_generate`、`art_select`、编排根 `level_make`、CPU 叶子 `level_search` / `level_measure`（`INTERNAL`、`jobs.compute`）、批量 `levels_make`（`MATCHED`、每批 ≤ 8、plan 写显式种子）；错误码 `PIXEL_BUS_*`；曲线分配算子 `level_curve`、导出器 `pixel-bus.levels`、三个试玩器入口；host `GAMES` 加入。`pnpm verify` 通过、`contract:export` 无变化。
- **2B 主题与画作**（08c20dc、3f60ffe）：16 条主题预设；画作管线（CIEDE2000、四边定背景色、全图判背景、包围盒裁剪、按行选网格、格内投票、颜色合并、准入逐条）；`art_generate` 买 2 挑 1，`art_select` 凭证据重选不新增生图；harness 用 fake-multi 走通三档。
- **2A 规则核心与求解器**（2f95298、6c6677f）：规则只有一份的结算核心（紧凑状态字节、A1 增量距离场、A3 锁定、等待上限），会话层、关卡读取器（重放见证不赢即拒收）与求解器都调它；精确 DFS + 精确转置表、三态、两档读数；search / measure 子 Job 经 `ctx.compute` 跑线程池；perf 层求解门槛。
- **3C 编排与导出**（04c198f、f8c851c）：`level_make` 按步骤 `admit` → 分波（每波 4 个 search 子 Job × 2 种子）→ 便宜档命中全部精测 → 挑选 → 落件（关卡件 + 见证 + 出关报告「差在哪条」）；关卡导出校验一次列全，客户端包只含清单、发布正文及对应 Schema（当前合同见 B2-0013）；主链路 harness 画作 → 出关 → 曲线分配 → 导出两次字节相同。
- **3D 试玩器**（3da7de1、1d1e8ab）：`src/shared/play/` 的舞台几何、呈现时间线与对局状态机（整数 tick，与帧率无关）；三个入口：关卡试玩、预览（沿获胜见证自动演示）、画作查看。
- **长边修复**（0c92b7a）：画作网格长边从「按档固定」改为由曲线行的珠子区间推出（下文「真实生图」问题 1）。
- **出关改进**（403f7a6、7cdc46e、b291994，合入 17ce136）：颜色遮挡度、遮挡变体车队、偏置多起点搜索；报告写出被遮挡颜色（下文「真实生图」问题 2）。规则、难度区间、量的硬约束都不变。
- **接通**（90e61aa）：CLI 种子 `seedPixelBus`（3 条预设主题、5 张画作、一次同档批量出关 + 两次单关、一册四关按曲线分配并发布，重跑只重放）；e2e 在真实 api + worker 上走 fake-multi → 主题 → 画作 → 出关（子 Job 登记在 `jobs.compute`）→ 分配发布 → 导出 ZIP → 试玩网关 W1–W3 与撤销后 404。

**验证**：收口暂存树上 `TEST_WORKERS=4 pnpm verify:full` 通过（unit/http/contract/web 1427、integration 393、e2e 9、layout 35），perf 层单独 9/9；以下为各块提交「验证：」段：
- 合同先行：`pnpm verify` 通过（141 个测试文件 1264 条）。
- 长边修复：`pnpm test:affected` 159 文件 1415 用例通过；出关改进：本游戏 unit 20 文件 181 用例、`pixel-bus-levels` integration 8 用例通过。
- 接通：`pnpm exec vitest run --project e2e` 5 文件 6 用例通过；测试库种子首跑 78 s 全部命中目标档，重跑 0.1 s 数据不变。
- 试玩器：`pnpm players:build` 成功，体积试玩 1.42 MB / gzip 370 kB、画作查看 4.7 kB。

**关键数据**（Apple M5、单线程；引自各篇「实现修订」）：

| 项 | 数字 | 出处 |
| --- | --- | --- |
| 精确求解 | p50 0.09 ms、p99 1.1 ms、最长 23 ms（275 关固定集） | B2-0007 实现修订（2A） |
| 便宜档读数 | 64 局 p95 9.9 ms；1 024 局 p95 128 ms | 同上 |
| 全枚举 | 272/275 关在 20 万状态内，最长 1.9 s | 同上 |
| 单关出关（设计包降采样画作） | p50：p1 17 ms、p4 2.1 s、p8 1.4 s、c3 1.6 s；最长 6.4 s；首波即停，精测命中 100% | B2-0006 实现修订（3C） |
| harness（真实 worker、1 线程） | 入门三关一批 2.4 s；c3 挑战单关 2.0 s | 同上 |
| 精测命中率（2A，爬山） | 入门 100%、休闲 70–84%、挑战 97%（降采样画作，偏乐观） | B2-0006 实现修订（2A） |
| 出关改进：真实热气球 c1、c2、p8 | 命中 0/6 → 6/6；单关 p50 137 s → 9.7 s | B2-0006 实现修订（出关改进） |
| 出关改进：其他样本 | 设计包休闲 52/52 不变、p50 2.1 → 1.5 s；挑战 c3 8/8 不变、p50 2.1 → 5.0 s（更难）；入门最长 560 → 977 ms | 同上 |
| 旧版对比 | 每搜索节点 1.8–4.6 ms，单关最慢 47 分钟 | B2-0001 背景 |

**真实生图**（OpenAI，开发库；用户授权「开发中就用真实生图」）：
- 共 6 张、0.038 USD（上限 5 USD，未到 4 USD 告知线）；收口后开发库 pixel-bus 生图切回 FAKE。
- 两条真实链路：
  - 橘猫画作 → 第 6 关（入门）出关 9.1 s 命中；
  - 热气球（凭证据重选，不新增生图）→ 第 9 关（休闲）出关 12.1 s 命中（`pRand` 0.42、`pGreedy` 0.56、`critical` 2）。
- 第一轮冒烟（4 张 0.0253 USD）：红苹果按 p3 两张都因只有 2 色被准入拒（主题与行不匹配，属预期，记待校准「主题预设标注适合行」）。
- 暴露的两个问题与处理：
  1. **网格长边够不着行的珠子区间**：热气球按 c1（156–180 珠）两张都被拒，按档的长边 12–18 只出 56–142 珠。改为长边 ∈ [⌈√珠子下限⌉, ⌈√(珠子上限 ÷ 0.3)⌉] ∩ [8, 24]（0c92b7a，B2-0005、B2-0008 实现修订）。
  2. **真实画作造不出休闲档难度**：32 个种子全停在 `pRand = pGreedy = 1`。诊断是真实图主体四周留白、多数颜色从侧面就够得着，同色连片被一辆车顺色剥开，只有被别色挡住的颜色能制造等待。改为按遮挡度拆车与偏置开局（403f7a6，B2-0006、0007、0008 实现修订）。

**截图**（agent 自查，不作验收证据）：
- 工作台真实数据（开发库）：`/private/tmp/claude-501/-Users-admin-Code-Game-other-game-assets-erp3/12f179ef-0644-4cbe-8e1f-10ebe395ae6f/scratchpad/b2/real/`，共 3 张：`level-detail`（关卡详情）、`level-play`、`level-play-tap`（试玩）。
- 试玩器 mock（假网关）：同目录下的 `b2/shots/`，共 15 张：开局、发车、上车、中局、反馈、预览两帧、画作查看、等待上限两张、复活两张、任选、第六车位、通关。

**agent 裁决清单**：
- 设计裁决 12 条（规则、座位量级、规模、难度旋钮、出关指标、求解器、编排、画作、主题、试玩器、导出、测试向量）与 README 裁决记录 8 条（未命中怎么办、等待上限按档 4 / 3 / 2、道具露出、量与曲线草案、游戏标题「珠车 2」、蒙特卡洛局数、平台缺口、对抗审查采纳），见 [`games/pixel-bus/docs/README.md`「裁决记录」](../games/pixel-bus/docs/README.md)；12 条原文在会话临时目录 `scratchpad/beadbus/decisions-b2.md`（未入库，要点已进 B2-0001 与各篇）。
- 实施中的裁决（均写进对应篇）：一批同档、混档批量整批失败（B2-0006，3C）；长边由行推出、下限取硬界（B2-0005、0008）；准入加「被遮挡颜色车数 ≥ 上限 + 1」暂不采纳，真实样本只有两张（B2-0008，记待校准）；`fake-multi` 画法、`GAME_QUEUES` 只含 `jobs.compute`、new-game 的命名规则（平台 ADR 注明「agent 裁决，B2」）。

**自研说明**（AGENTS §4）：
- **求解器**（B2-0007「备选方案与放弃理由」）：紧凑状态编码、增量距离场 A3、精确 DFS、精确开放寻址转置表（FNV-1a + 整字节比对）、便宜档与全枚举读数。考察过：Zobrist 哈希（chess.js）、`pathfinding` 的 IDA* 与双向 BFS、`cpsat-js`、`cadical-wasm` 与 `logic-solver`、`minizinc`。放弃理由：A3 不可逆不能反向搜索；SAT / CP 要把规则再编码一份（违背「规则只有一份」）且慢 2–3 个数量级、包体与常驻内存大；游戏包只许依赖 `@erp4/sdk`。
- **画作管线**（B2-0005「备选方案」与自研说明）：CIEDE2000、背景判定、包围盒裁剪、格内投票、颜色合并，约 400 行纯 TS（ADR 初估 300 行）。考察过 `culori`、`image-q`、`flood-fill` 一类小包。放弃理由：游戏只依赖 SDK；这些是公式级的确定计算，没有并发与失败边界，ERP3 有同口径实现可对照。
- **出关搜索**（B2-0006 实现修订）：定向局部搜索（交换两车爬山）、遮挡变体车队、偏置多起点。这是本游戏的业务规则，没有对应的通用库；参数取值的实测依据写在 B2-0006。

**实施偏差**（各篇「实现修订」有全文）：
- 合同先行：`src/shared` 放档位表、曲线、上限与随机数；种子宽度 uint32 / uint64；`art_generate` 超时 15 分钟；关卡的 zod 在 `src/server`（`src/shared` 不许 zod）；plan 只写种子，整批一个 `target_grade`（B2-0006 原写「plan 为每条写 `target_grade`」，平台 plan 不许写保留键）。
- 2B：「可派生」要求每色都能拆成合法座位（只看车数之和不够，B2-0005 更正）；`validate_content` 加做准入；harness 两张候选同字节，只证链路。
- 2A：D2 例 8、14 按等待上限口径改写；读取器不查可推出的几条；复活只在画面静止时；求解器放 `src/shared/solver`；结构校验手写。
- 3C：混档批量整批失败（平台批量语义）；发布文件加 `wait_capacity`；查重按关卡内容；编排分支测试放 unit，harness 只证主链路；每波全部便宜档命中都精测。
- 3D：首版没有暂停浮窗、速度升级与进站演出；预览为开局一帧报 `PREVIEW_DONE` 后沿见证循环演示（B2-0009 已改）；呈现细节照搬 ERP3；颜色与形状是占位；试玩器测试单独 tsconfig，已补进游戏的 `typecheck` 脚本。
- 长边修复：初裁下限 ⌈√(珠子下限 ÷ 0.8)⌉ 会拒掉铺满包围盒的主体，改为硬界 ⌈√珠子下限⌉。

**待校准与遗留**：
- 待用户：难度区间试玩校准（B2-0008 §3，暂定值）；试玩手感与占位美术。
- 待校准（等更多真实生图样本）：小网格辨识度（橘猫 9×13 可辨认但偏小）；主题预设标注适合哪些行；准入加遮挡检查；命中关结构单一（热气球命中关读数都是 0.56 / 0.56 / 1）。
- 已登记 §5 待议：G9 编排根按游戏 / 类型限并发；难度区间校准；准入加遮挡检查。
- 3C 未做：线程 1 与 4 逐字节一致、worker 被杀后续跑、真实引擎下子 Job 失败重试、单关与批量的 perf 门槛（B2-0011 实现修订）。
- 风险：休闲档便宜档到精测的命中落差 16–30%；挑战档变难（p50 5.0 s）；perf 层需要 Docker；ERP3 黄金向量 345 KB；fake-multi 狐狸这类只有一色被挡的画作要 24–32 个种子才命中（单关最长 144 s）；细线主体像素化后会断。
- 游戏根目录还没有细节层 README（产品、Job 类型、错误码），设计全在 `docs/`。

**平台改动的门槛**（ADR-0002 §3）：
- ADR-0002 §1 加「游戏内 ADR」一类：源于用户要求「游戏模块内按主题写 ADR 式文档」，视为用户同意。
- ADR-0015 §3 的 CPU 队列原则、SDK `queue` 收紧为 `GAME_QUEUES`、假供应商 `fake-multi`、new-game 改类型名：属技术方案，按用户授权「你自己裁决吧」由 agent 定，相关平台 ADR 注明「agent 裁决，B2」。
- 没有新建平台 ADR，没有新增接口；没有新增第三方依赖（试玩器的 phaser、vite、jsdom 与 测试版游戏同版本）。

### M9 游戏工具（2026-12-06 完成，`3a21f40`）

**范围**：平台通用的「工具」合同（需求 C-games-05，用户 2026-12-06「按建议」裁定：同步即时返回、对齐 MCP 工具规范、工具只收纯值不解析 id）。设计见 [ADR-0027](adr/0027-game-sdk.md) §8，接口 G10、G11 见 [ADR-0040](adr/0040-api-inventory.md)，命令见 ADR-0038。

**交付说明**：
- SDK：`defineTool`（name、title、description、input、output、run、examples）；`invokeTool` 是调用语义（入参解析 → `run` → 出参解析）的唯一实现，G11 与测试共用；`toolExternalName` 与 `TOOL_EXTERNAL_NAME_MAX`；`GameDeclaration.tools`；`@erp4/sdk/testing` 的 `describeToolContract(game)` 逐个执行各工具的 `examples`。
- 装配校验：工具名与字段名 snake_case、对象 strict、不含 `x-ref`、对外名长度上限、有标题与说明。
- `games` 模块：G10 `GET /tools`、G11 `POST /tools/{tool_name}:call`；入参不合 422、未知工具 404 `TOOL_NOT_FOUND`、工具出错 500 `TOOL_FAILED`、结果不合出参 500 `TOOL_OUTPUT_INVALID`；每次调用写日志 `games.tool_called`。合同里程碑推进到 M9。
- CLI：`erp4 mcp`（官方 MCP SDK 的低层 Server，stdio；每次列出工具都经 api 现取清单）；不设逐工具命令；仓库根 `.mcp.json`。
- 一键插拔：一个工具一个文件 + `TOOLS` 一行；依赖规则 `game-tools-leaf`（游戏代码不得引用 `src/server/tools/`，ADR-0003 §3）。
- pixel-bus：首个工具 `picture_readings`（画面读数），入参只收行字符串。

**验证**（引用提交 `3a21f40` 正文）：`pnpm test:affected` 2044 例中 2041 例通过（2 例新增端点导致的路径断言已更新、单跑通过；1 例 `level-make` 满载下 5 s 超时、单跑通过）；contract 层、games http、CLI（含 MCP）、装配校验与 pixel-bus 工具测试通过；`pnpm deps`、Biome、各包 tsc、`pnpm drill:game` 通过；`./run.sh up` 后真实冒烟（stdio MCP 列出并调用 `pixel-bus_picture_readings`，38×52 一次 91 ms；入参错误返回 `isError`，未知工具 `-32602`）；拔工具演练（删工具文件、清空 `TOOLS` 后 tsc 与依赖规则仍通过，已复原）。

**实施偏差**：
- 为让 `pnpm deps` 恢复全绿，pixel-bus 拆出 `art/process/strategy.ts` 与 `features/grid.ts`，消除 4 个循环依赖（其中 3 个由 R64 引入），不属工具本身。
- 工具超时与隔离执行、按引用读平台数据、平台级全局工具均未做，登记在 §5 待议。

### M10 基建收口（进行中，2026-12-06）

**起因**：M9 加两个端点时手改了四处路径清单；盘点发现文档状态行、计数与实现多处漂移；R59 收窄色数区间后金样本准入摘要 18 例与 perf 3 个样本被准入拒收，长期没人发现；负载高时提交钩子反复 5 秒超时。用户 2026-12-06「按建议」，并要求：清单从 OpenAPI 推出、不多处维护（借鉴 Kiln 的生成基线）；测试只验证可用与不变量，不锁会调整的区间。

**计划**（开工前派只读子 agent 对抗审查，采纳：不做 owner=tag 推导、不新增 golden 测试层、提交钩子不等空闲、工具合同测试不进交付门禁）：
1. 合同清单单一来源：删 api-types 路径联合、Y3 路径清单、装配测试的有序路由清单、openapi-rules 写死的数量与里程碑；改为推导的不变量（模块路由不 `schema.hide`、开发端点数取自 0040 §2.11、Y3 响应等于应用生成的文档）；ADR-0040 删计数；ADR-0005 §2 写原则。
2. 测试不锁可调值：测试集按当前预设放进色数区间（超上限用 `mergeToN`）；金样本规格写成字面量；新增 unit `testset-admission`；写死的注册清单（游戏、维护定时时刻等）改成推导。
3. 模板与演练：example 补 README、示例工具与工具接入测试，测试改经 `runJob`；脚手架与 `drill:game` 覆盖工具。
4. 文档漂移：roadmap、ARCHITECTURE、各 README、conventions 注释语言、ADR-0003 规则表；条件构建器拆分并加白名单行数门禁测试（读 ADR-0032 表）。
5. 超出 1 秒软预算的 unit / web 用例减负（注入小参数、拆分或换层），根治负载下的超时。
6. 收口：perf 中合并样本的快照与门槛在空闲机器上重录，`pnpm verify:full` 通过。

**进度**（2026-12-06）：`pnpm verify:full` 已在登记表收口之后通过（暂存树校验，见「登记表基建」的「基建收口」条）；还剩 perf 合并样本的快照与门槛在空闲机器上重录。

### 报告记录图与证据钉住（2026-12-06 完成）

用户 2026-12-06：画作报告要给出每张原图与每个策略的最终候选、缩略图可点击放大、增删策略时报告稳定；「生图证据 7 天后就过期删除……以实际记录为准，删产品的时候级联删除」。开工前派只读子 agent 对抗审查（采纳：不用 OpenTelemetry——游戏服务端不得引用 npm 包、DBOS 续跑时 span 不幂等，记录从步骤结果推出；小图内嵌报告、不另设附图存储与接口；钉住走产件事务加锁、清理排除钉住的行）。

- 平台：`ReportDocument` 加 `IMAGES` 块（`EVIDENCE` 引用证据、`INLINE` 内嵌 ≤ 32 KB 的 PNG，ADR-0023 §2）；证据被件的报告引用即钉住、不过期，件永久清除时解钉（`images.evidence_pins`，ADR-0018 §4、ADR-0019 §5）；`Evidence` 加 `pinned`；前端 `ReportImages`（缩略图、点击放大，ADR-0032）。
- pixel-bus：画作报告「⑦ 加工」按固定记录点给出每张原图一组图（B2-0005 §4.5，含增删策略的规范做法）。
- pixel-bus 出画骨架收口（同日）：回环改为链路内束搜索（每步入围 `loop_candidates`、保留 `loop_keep` 个，每条链路交出 `loop_keep` 个候选）；链路内挑选、最终挑选各是一张带版本的登记表（`picks.ts`），生成参数点名，凭证据重放即生效；报告加回环每步的入围表与保留状态图；「不加工」方案改名「无固定步骤」（B2-0005 §4.3、§4.5）。下一步：在骨架上加策略、按记录的结果反向调优。
- 未做：钉住以前产出的画作，报告里没有图，它们的原图是否过期取决于保留设置（默认永久）。

### 登记表基建（2026-12-06）

用户 2026-12-06：同一类策略内部做法各异、输入与交付格式稳定，要像 Job、工具一样由平台提供不关心业务的登记机制，游戏只遵守；「不能让所有函数都注册成为工具,一定有一个演进机制」。开工前派只读子 agent 对抗审查两轮（采纳：数据与策略分两个模板、尺子模板等第二个实例再加；合同错误归程序错误不重试；降级不能破坏已持久化的身份；去掉快照与表大小上限；跨表引用由装配统一检查）。

- 平台：`@erp4/sdk` 的 `defineRegistry`、`strategyContract` + `defineStrategyRegistry`（`run` 每次校验交付与约束，失败抛 `RegistryContractError`，引擎归 `JOB_EXECUTION_ERROR`）、`describeRegistryContract`；`defineGame` 加 `registries`；装配校验工厂标记、`kind` 唯一与 `refs`（ADR-0027 §9、§10，ADR-0013 §5）。
- pixel-bus 第 ① 批：十张表全部换成平台登记表（`kind` 为 snake_case），经 `registries` 列出；删除 `src/shared/registry.ts` 与加工方案的手写引用检查（改由 `refs` + 装配校验）。共用代码不得引用 SDK，所以出关三张表移到 `src/server/registries.ts`，`harden`、`buildBase`、`checkSpec`、`resolveSpec`、阶梯改为收实现对象或表（ADR-0027 §9.4 补记）。
- 第 ② 批：加工策略、排布、不可达策略换策略模板（`apply(input, ctx)`，经 `run` 调用、每次校验交付）；加工合同核对尺寸、空格、颜色数上限与落点，取代 pipeline 与方案里的手写核对；`registry-contract` 测试覆盖全部策略项；随机数消耗顺序不变（黄金输出未变）。
- 第 ③ 批：报告里登记表的项一律写身份 `kind/key@版本`（显示记录下来的版本，SDK `ref(key, version?)`），取代 `v1`、「第 N 版」等混写；黄金输出的版本键同步改为身份。回环种子标签不改（是种子输入，改了即改回放结果）。登记表迁移收口。
- 准入门槛复审（用户：「我设计登记的意义是让项目更好维护,如果什么都要登记,就失去维护的意义了……登记是需要有准入门槛的」；对抗审查后「按建议」）：ADR-0027 §10 改为三条准入（竞争、尺子、在期对比）+ 项级引用 + 收口时降级，修掉「有参数可选即升级」的循环论证与「已持久化就不降」的单向门。十张表留四张（提示词策略、加工策略、加工方案、难度模型）；画面模型、两处挑选改为带身份常量的普通代码，排布、加难选择、不可达时的处理并入出关骨架（随骨架版本），出关配置删组件槽、关卡属性删 `layout`；删除没人引用的项（`p1`、`p2`、`peel_cluster`、`peel_seeded`、`weighted`、两条备用方案与 `recolor_components`）。默认路径黄金摘要不变；顺带补齐第 ① 批漏改的 `enumValues()`。
- 基建收口（用户：「刚才新增了登记功能,你再全局给我盘点下,再做一次基建收口,后面我们就可以继续画作了」；盘点后「按建议」）：默认方案、默认回环策略改为显式列表，生成参数加 `loop_strategies`（回环试哪些策略）。新策略登记后不自动进入默认，先点名对比再转正（B2-0005 §4.5 v13），默认生产与黄金摘要不变。ARCHITECTURE 的自研登记补上登记表，`new-game.md` 加登记表接入一条；删掉没人用的导出（游戏 5 个、`packages/jobs` store 3 个函数）；integration 补上前两批漏改的断言（关卡属性 `layout`、出关配置 `search` 槽、迁移 0015 与 `images.evidence_pins`），迁移版本改为从迁移日志推出。
- 工艺 / 尺子 / 工序（用户：「我要的策略很简单就是注册一个策略,内部写自己的逻辑,不同策略互相独立,公共方法可以抽象成工具」「为啥还有 run 你还是打算设计成 job 这种么」；术语「同意 工艺」、尺子保留叫尺子；规范落点「按建议」；开工前对抗审查两轮）：SDK 只留一种工厂——`registryContract({ kind, meta?, input, output, invariants?, context?, examples })` 定义合同，`contract.define(info, fn)` 写项（项即带校验的函数，每次调用核对交付与约束），`defineRegistry` 造表；删除数据模板、`refs`、`run` / `apply` 与策略模板；`kind` 须以 `_craft` / `_ruler` 结尾（造表时检查），装配只查工厂标记与 `kind` 唯一。pixel-bus：提示词策略 → 画风工艺 `prompt_craft`；加工方案 → 加工工艺 `process_craft`（参数 `crafts`，公共的 `fixedSteps` / `beamLoop` 产出全部记录），7 个加工策略降为工序（普通函数 + `checkStep`），删除参数 `loop_strategies`；难度模型 → 难度尺子 `difficulty_ruler`（项 = 精测读数，`meta` = 玩家、区间、局数、按尺寸计划，工厂改为普通函数 `policyFor` / `siblingFor` / `quickPlan`）；共用代码改收项或 meta；属性 `prompt_craft`、`process_craft` 各带版本。加工特征摘要与出关黄金摘要不变（出关黄金的版本键表名随之改为 `difficulty_ruler`）。
- 画面锁（用户：「轮廓就是分区域……隐藏的玩法就是解锁某一片区域,找缺口,制造缺口」；调研与测量后「按建议」）：B2-0006 §8.10 加只记录的画面读数锁住占比 `locked`、漏缝占比 `leak`（`p3@3` 开局区口径，属性与报告 ⑧、工具「画面读数」同步），竞品中位 0.58、我方 0.03。试用：加工工艺 `lineart`（补线 → 线稿，B2-0005 §4.3）已登记、不在默认，离线在 30 张我方网格上把 `locked` 中位从 0.03 推到 0.40（≥ 0.1 的 26/30），改动中位 7.7%；下一步走真实加工链路与默认工艺同种子对比（不用 `locked` 判输赢：看去掉它的画面损失、保真分 0.80 护栏与观感），赢了转正并定 `locked` 区间进损失（`p3` 版本 +1），没赢就删。真实链路结果：锁中位 0.03 → 0.41，但不含锁的损失中位 1.30 → 2.55（可选色下降、保真贴 0.80 护栏），未赢。同时试用画风工艺 `scenic_outlined`（分块背景 + 闭合线稿，B2-0005 §3.5）：付费 5 张（生图 0.031 USD），模型的线约 1% 画宽、各部件用自己色相的深色，切格后锁约为 0；但「它的原图 + `lineart`」5 张里 4 张损失不高于默认、保真代价更小。待用户裁定：扩大这一组合的样本、让锁进损失，或删除两个工艺。提示词改构图需要付费试图，待用户授权预算。
- 出画链路与程序生图（R68，B2-0016）：插画生图冻结，出画改为多条独立的出画 Job，共用评估器（`artwork_evaluate`，加结构读数 `region_cv`、`max_gate_share`、`lock_depth`，指标总表与行业术语见 B2-0006，保真分可缺项）与选择器（登记表 `pick_craft`：`profile` 与现行最终挑选逐例一致、`admitted`；工具 `artwork_pick`）。首条新链路 `pixel_bus.art_procedural`（免费，候选 4 选 2，旋钮可定值、区间或按候选抽）已接通。三档可达已验证（B2-0016 §6.1：同一张「10 色、30 区域、描边 1」的程序画命中轻松 0.895、常规 0.717、难 0.414）。评估器以「量出与竞品的差距」为目标（B2-0006 §9.1）：直觉对到指标，竞品基准显示主差距是区域分块（竞品约 250 块、平均 8 珠，我方约 110 块、17 珠）；`p3` 版本 4 让平均区域面积进损失、38 宽孤立像素率加下沿，新增记录指标色彩度、局部模式 KL 散度、区域面积分布距离，预处理工具 `artwork_decode`。2026-12-07 夜（无人值守）：评估器 `p3` 版本 5（局部模式 KL 散度改双向、与区域面积分布距离及平坦区孤点占比作 38 宽上限守卫，竞品命中 18/21，随机色块撒点等对抗样本被拦）；像素画链路底座（`chains/kit.ts`：共用参数、评估→挑选→报告→落件、与竞品对比图）与 13 条链路（B2-0016 §7）：免费的噪声抖动、程序 Q 版、程序角色、花纹 + 图标、瓦片拼接、波函数坍缩、元胞斑块、像素化重绘，付费的 OpenAI 像素画、OpenAI 角色 + 程序背景、模型画矢量、模型直写网格；真实出图 7 张全部准入、花费 0.060 USD。单候选命中率最高的是程序 Q 版 13/16、瓦片拼接 14/16。下一步：真实付费链路多跑几批看稳定性；各链路把门控占比 `locked`（多数 0.1–0.4，竞品 0.59）与局部模式 KL 散度往竞品拉；链路自有属性（题材、模型）进画作属性；跨链路批量挑选；二分标定推迟到需要时做。
- 高仿竞品（2026-12-07，用户「我们就是要做高仿」，先只做 38×52）：调色板换成竞品画作的 51 色（同图两两 CIEDE2000 ≥ 7，38×52 上限 19 色，R24）；竞品 112 张开局截图还原成标准像素画，评估器 `p3` 版本 6 用其中 81 张标定、31 张留出验证（留出命中 30 / 31），新增画风读数有效色数、左右镜像率、边界平均色差，每行颜色数进损失（B2-0006 §9.1）；OpenAI 像素画链路按竞品画风调优到提示词版本 8（场景与配饰按子种子抽），8 轮 40 张约 0.25 USD，最后两轮 10 / 10 命中、竞品基准外项数中位 4–5（竞品自己 5）。开发库旧画作与关卡已清空。2026-12-08 接出关：提示词版本 10 按竞品分布抽颜色数、配色方案按种子抽；38×52 单车上限 45 → 36（竞品座位中位 33）；修复 51 色大写键让出关失败的问题并重录黄金摘要；新增画作导入 Job `art_import`，竞品 112 张导入开发库各出轻松 / 常规 / 难三档校准出关（本机，不发布）。下一步：用户看汇总报告；38×52 稳定后再定其他尺寸。

### P-关卡页 关卡页原型（完成，2026-12-09；待用户试玩确认学习版与二创的样板）

用户 2026-12-09 夜（无人值守、全权授权）：「复刻竞品作为试玩器 2，二创作为试玩器 3，录屏里没有的机制你需要补齐」「高仿是希望你模拟起机制作为学习版，方便试玩器 3 做参考，毕竟不可能每次重新分析视频」「不仅仅是实现游戏画面，还需要把所有机制、状态机、音效、动画相关槽位梳理清楚，方便后续移植 cocos 和 unity」「如果缺少项目基建，你可以先搭基建」。学习版只学行为、状态、时序与反馈槽，不复刻竞品外观、图标、角色、文案与音频。

| 节点 | 产出 | 门槛 |
| --- | --- | --- |
| N1 多试玩器基建 ✅ `3536422` | ADR-0029 改写 → 对抗审查（1 must-fix、8 should-fix 并入）→ 工作台「试玩」拆分按钮可选试玩器；全游戏 title 唯一、同产品多 PREVIEW 装配拒绝；零新接口 | 现有试玩器行为不变 |
| N2 展示关 ✅ | 现有参数（常规 + 重机制）出 15 关、5 关四种齐全，按属性挑定 `01a256af-4b5e-78b2-9085-1f314380cacb`「卷饼打工鼠 · 常规 · 重机制」：38×52、62 车、冰冻 2 / 双车 3 / 神秘 2 / 隧道 2、胜率 0.66；「每种至少一辆」的参数不做（见待议） | 试玩器 1 可打开 |
| N3 竞品研读 ✅ | 逐帧与音轨：节拍表、状态流转、道具行为、反馈清单（只留本地 research） | 录屏全部事件有记录 |
| N4 B2-0018 关卡页表现合同 ✅ | 机制表、状态机、cue → 动画槽 / 音效槽、方案与版面注入；对抗审查 10 must-fix、15 should-fix 全部并入；任选改为发出时扣次并新增取消（B2-0002、B2-0012） | must-fix 清零 |
| N5 试玩器 2 学习版 ✅ `f692d60` `8538ba9` | 共享核心：cue 事件流、时长方案与版面注入、任选发出时扣次 + 取消、T1–T6 与 11 份 cue 金样本；学习版灰盒（四机制、任选整体上移、重排、×2、第六车位、弹窗）、cue → 槽映射表、WebAudio 合成 13 个音效槽 | 四机制与全部道具可玩 |
| N6 试玩器 3 二创 ✅ | 拼豆工坊（拼豆板、珠子小人推托盘、蜡封 / 连接扣 / 翻牌 / 布帘、便签弹窗、归位 → 熨烫 → 装框通关）；与学习版共用 `view/cue-scene.ts` 底座、cue → 槽表、命中与发声管理，只换主题与画家 | 同上 + 截图自查 |
| N7 收口 ✅ | `test:affected` 2602 用例通过、`./run.sh up` 就绪；展示关在三个试玩器真实打开（38×52、62 车）帧间隔 p95 16.8 ms、无报错 | — |
| N8 Cocos（有余力）✅ 底座 | 旧 Cocos 原型仓库（已停用，由 Pixel Bus 的 Cocos 工程承接）：Creator 3.8.8 工程骨架、移植 ADR、`src/shared` 单向同步、cue 金样本 11/11 与规则向量 190/190 对拍一致、Cocos 构建内运行核心；须关闭「脚本宽松模式」；视图未做 | — |

### pixel-bus 出画收口（2026-12-10 完成）

用户 2026-12-10「按建议收口」「默认隐藏，可勾选显示」（R74）：

- 删除插画链路 `art_generate` / `art_select`，连同只服务它们的加工工艺、画风工艺、可读性评审、旧报告与只由它们写的画作属性；删除 B2-0016 的九条实验链路；程序生图 `art_procedural`（标定工具）与程序 Q 版 `art_chibi`（免费对照）保留（用户「程序生图 + Q 版都恢复」）。现行出画：OpenAI 整张出图、分开出图（角色件 + 背景件 + 合成）、外部导入、两条程序链路。删除链路里可借鉴的手法（外描 / selout、Scale2x、补线 → 线稿、PixelOE）记在 B2-0016「备选」。
- `art_import` 开放五个预设尺寸；开发种子、服务端集成与 e2e 改用它导入设计包画作（免费、确定）。
- 工作台：列表展开的子 Job 跟随「含内部类型」，Job 树默认隐藏内部子 Job、可勾选显示（ADR-0036）。Job 类型可见性不变：只作子步骤的构造、精测、生图、写故事是内部类型；角色件、背景件、合成能单独跑，保持公开。
- 未做：开发库里已删类型的旧 Job 记录（`level_search`、`theme_record`、`themes_generate`、`art_openai_sprite`）与测试版游戏的旧数据保留，清理另须用户同意。

### 整体收口与关卡导出重做（2026-12-10 完成）

用户 2026-12-10：「整个项目再收口，查漏补缺，夯实基建，还有关卡数据导出……是否是配置项……不写死」「数据只负责导出把，把数据格式规定好就行了」。开工前派只读子 agent 全仓查漏、对抗审查导出 ADR（5 must-fix、10 should-fix 并入）。

- 导出（[B2-0013](../games/pixel-bus/docs/adr/0013-export-and-handoff.md)）：`pixel-bus.client` 单 ZIP，清单 `pixel-bus-pack@4`、发布正文 `@2` 与两份 JSON Schema。发布前验证原件合法可解与接收尺寸。测量证据保留在件记录中，册位按需筛选，发布本身不要求精测。
- 一把尺子：画面层模拟局数统一为 256（`PICTURE_GAMES`），画作属性的画面损失与评估器一致（查漏 must-fix：64 局与 256 局在测试集 13 张里有 6 张损失不同）。
- 查漏：过时注释与文档（插画链路遗留、README、B2-0008/0010、ARCHITECTURE、ADR 路径）、死代码（`CUE_PRIORITY`、`isChoiceKey`、`DifficultyRulerEntry`）。
- 试玩器（R76）：只留「关卡试玩」模拟基础玩法，删除学习版、二创页面（约 3000 行，含 WebAudio 合成与二创主题）；关卡预览、画作查看保留；Vite 入口改为按根目录 html 推出，测试核对声明与 html 一致。
- 补回有实测效果的出画功能（R77）：可读性评审（本机 CLIP，`images.match` 重新有调用方）接回整张出图收尾；补线成工具（对现行出图 66 张实测变差，不接进链路）；插画转像素接进导入；其余写进 B2-0016「已删除链路与算法目录」。
- 出画层收敛（R78）：付费单张链路工厂 `definePaidChain` + 清单 `paid-chains.ts`；分开出图失败码修正（合成失败、素材不合格不再提示可重试）；合成、导入改单张底座；程序生图记 `chain`。
- 图件报告与属性收口（R79）：画作、角色件、背景件报告改为结论 + 按链路顺序的步骤 + 生效配置；画作补记 p3 的五项画风与纹理读数；故事字段加中文名。
- 未做：性能快照（`test/perf`）在调色板与 Smax 改动后可能过期，需空闲机器跑 `pnpm perf` 复核；未用导出的盘点工具（knip）未引入。

### M11 内容产品与音频、M12 册即交付包（2026-12-12 定）

**里程碑拆分**（ADR-0042 §19，用户 2026-12-13）：阶段 1、2a 系列与 3a 属 **M11 内容产品与音频**（合同含 V1–V4）；阶段 2b 与 3b 属 **M12 册即交付包**（合同含 A20 与册字段）。下文阶段表仍按阶段编号写。

**起因**：做出一款能上架的精品 Pixel Bus，需要画风、皮肤图、界面图、音效、音乐与宣发图，并按包交付给游戏仓库；素材生产收口进 ERP4，game-asset-hub 退役。用户 2026-12-12「按建议」采纳 [ADR-0042](adr/0042-content-products-and-delivery-albums.md)（裁定原话见需求基线 §9「内容产品与交付包」）。产品平铺声明，平台只加通用能力，不写素材特例；接口与里程碑归属见 ADR-0040（A20、V1–V4 与改字段的行）。

| 阶段 | 范围 | 验收 |
| --- | --- | --- |
| 1 参考与风格 | 产品声明加 `measure_content`、`importable`、`media.max_bytes`、来源角色 `required_on_restore`；I11 按产品上限、`metadata` 在前、拒收 `MEASURED`；产件受理把风格的直接来源并入原料加锁；`images.generate` 加 `references` 与模型能力标记；工作台导入入口；pixel-bus 声明 `reference_image`、`style`；件详情：参考图与画风两行（ADR-0042 §12「各产品的件详情与报告」：画风按字段展示 + 参考图墙，缩略图取第一张参考图） | 工作台导入一张参考图，`MEASURED` 属性由服务端量出；定版一件画风后带参考出一张图，证据与报告记参考摘要；参考被永久清除后画风不能恢复；客户端传 `MEASURED` 被 422 |
| 1.5 效果验证 | 用阶段 1 定出的画风 v1，经真实图像供应商试出几件代表性素材（车、小人 4 帧序列、按钮），只用阶段 1 的能力，不建册 | 用户看过效果：满意则开工阶段 2；不满意先调参考图与画风说明，或评估 3D 渲染出图路线，再动册重构 |
| 2 皮肤图、界面图与交付包 | `skin_image`、`ui_image`（九宫格、帧数与状态通道）；网格转横条、九宫格规整工序；A2 必填交付导出器、A17 投影；册位 `spec`、`conditions`、`state`；A20 `:apply-manifest`；`slot_attribute` 分配优先；`pack.json`；导出上限按输出计；边距预览；件详情：皮肤图与界面图两行（ADR-0042 §12：横条原图、帧视图、播放与洋葱皮、背景切换、2–4 件同步并排，界面图状态帧按状态名标注；`FrameView`、`FramePlayer`、`FrameCompare` 已登记在 ADR-0032 白名单） | pixel-bus 两类清单经 A20 建册（`validate_only` 差异与正式一致）→ 生产 → 自动分配（同名槽优先）→ 发布 → 导出，游戏同步后对账零缺口并提交；不满足条件的件放不进格；改名与失效槽按规则处理 |
| 3a 音频基建 | ADR-0042 §7、§8、§12、§19：`@erp4/sdk/audio`（WAV、规整、按乐句截取、循环交叉淡化、本地合成、量法、波形、短时傅里叶变换）；`audio` 模块的证据、设置、价格与熔断，`FAKE` 与 Gemini 生成入口（V1–V4、只买一次、证据钉住与定时清理）；导入原样 WAV、MP3、OGG；`erp4 api --file`、`erp4 audio`；取件 `Range`；件详情、列表、对比、报告 `AUDIO` 块的音频部件；合同推到 M11；工作台算子页音频设置与 Job 候选音频。产品与生成 Job 按阶段 3c 重做 | 假供应商跑通规整与读数，读数由服务端量出；抽屉里可播放、拖动、循环听接缝；只买一次与崩溃测试照 `images`；报告四张图回答问题（SDK 与工作台已落地；本机旧件待重启后按件回填） |
| 2c 引擎无关的素材交付格式 | ADR-0044：`erp4.asset-pack` 1.0 的 schema、示例与 `@erp4/sdk/asset-pack`（`readAssetPack`）；平台导出器 `asset-pack` 与产品的 `delivery` 映射；清单与册位加 `target`、`part`、`variant`（一次性回填），同名分配改用匹配名；合同推到 M13；删 `pixel-bus.skin`、`pixel-bus.audio`、`erp4.pack/1` 与 `pack_attributes`，已有素材册迁到 `asset-pack`（下文「阶段 2c 细化计划」） | 示例包与导出结果都过 schema；pixel-bus 四类包用 fake 图与规整音频走通「清单 → 建册 → 分配 → 发布 → 导出」，游戏导入零缺口 |
| 3b 音频交付 | 语音包；与游戏一起在微信、抖音真机核对游戏侧转码后的播放与循环点；ERP4 不做 MP3 转码（ADR-0044，前置：2c、3c） | 语音包走通交付；真机各播放一次，循环无空隙 |
| 3c 音频产品重做与模型能力基建 | 单一产品 `audio`（按 `type` 分音效、音乐、语音）；`audio.generate` 结构化参数、Interactions 入口、模型能力字典；`PRODUCED` 属性（产件写入、客户端只读）；三个生产 Job；迁移旧产品（下节「阶段 3c」） | 假供应商跑通三个 Job 与迁移；第一次真实调用经用户批准后核对 |
| 4 宣发（上架前） | `promo_image`、宣发导出器按上架平台分目录、平台宣发规格清单、裁切或外扩工序；件详情：宣发图一行（ADR-0042 §12，按平台尺寸框线） | 按一个上架平台的规格清单导出图标、分享卡片与商店截图，尺寸与比例全部合规 |
| 5 gaa 停用（先问用户） | ERP4 覆盖 pixel-bus 的素材生产后停用 game-asset-hub；历史数据只导入已通过的版本 | 用户确认后执行；pixel-bus 不再调用 gaa |

阶段 1–3 依次开工，每阶段走 §4 的流程；阶段 1.5 放在最重的册重构之前，先验证生成效果（agent 2026-12-12 裁定：风险最大的不确定性前置）；阶段 4 在上架准备时开工；阶段 5 动手前先问用户。

阶段 2 拆成两半（用户 2026-12-12「按建议」）：**2a 皮肤图与界面图**先让游戏能生产出可用的帧素材（产品、网格转横条与九宫格规整工序、两个生产 Job、件详情的帧视图、播放与并排），真实出图由主 agent 另行安排；**2b 册与清单**再做交付包重构。阶段 2 的验收在 2b 收口时整体核对。

| 半段 | 范围 | 状态 |
| --- | --- | --- |
| 2a 皮肤图与界面图 | `skin_image`、`ui_image`；网格转横条、九宫格规整工序；皮肤图生成、界面图生成两个 Job；件详情的帧视图、播放与洋葱皮、背景切换、2–4 件同步并排（见下文「阶段 2a 细化计划」） | 已完成（2026-12-13） |
| 2a+ 着色分层与零件 | 皮肤图分层（`shade` / `detail` / `highlight`）、锚点、零件套；抠色键拆层工序；皮肤图生成的键色模式与成套组图；件详情的逐层 / 叠加查看、任意颜色实时上色、锚点标记、按铰链旋转（见下文「阶段 2a+ 细化计划」） | 已完成（2026-12-13） |
| 2a++ 组图与切图 | `asset_sheet` 组图产品、组图生成与组图切分 Job、SDK 切图工序（见下文「阶段 2a++ 细化计划」） | 已接通，支持跨格宽件与逐件帧尺寸（`35e614db`） |
| 2b 册与清单 | A2 必填交付导出器、A17 投影；册位 `spec`、`conditions`、`state`；A20 `:apply-manifest`；`slot_attribute` 分配优先；`pack.json`；导出上限按输出计；界面图边距预览；音频原样导出 WAV（见下文「阶段 2b 细化计划」） | 块 1–9 已完成（2026-12-13），块 10 在游戏仓库 |
| 2c 引擎无关的素材交付格式 | 交付包改为 `erp4.asset-pack`，平台一个导出器，游戏写导入器（见下文「阶段 2c 细化计划」） | 平台侧已落地，Pixel Bus 首页插画已接入 |

#### 阶段 1 细化计划（agent 定稿，2026-12-12；已在分支 `m11` 完成，待合入）

分支 `m11`（worktree `../game-assets-erp4-m11`），按块提交，不合入 main。合同里程碑保持 M9：阶段 1 没有新端点（A20、V1–V4 属阶段 2、3），只改 `Product` 与 I11 的字段和校验。

| # | 块 | 内容 | 验证 |
| --- | --- | --- | --- |
| 1 | SDK 与装配 | `ProductDeclaration` 加 `measure_content`、`importable`、`media.max_bytes`；`SourceDeclaration` 加 `required_on_restore`；`InputItem` 加 `sha256`（游戏把参考摘要交给 `images.generate`）；装配校验；G2 `Product` 投影加 `importable`、`media.max_bytes`、`sources[].required_on_restore`；`api-types` 重新生成 | unit（装配校验）、http（G2）、contract |
| 2 | I11 与产件 | multipart 要求 `metadata` 在文件之前（否则 400 `INVALID_REQUEST`）；上限按产品 `max_bytes`，缺省沿用 `ERP4_ITEMS_IMPORT_MAX_BYTES`；客户端传 `MEASURED` 属性 422；声明了 `measure_content` 的产品由服务端量出写入（导入与产件同一函数，幂等键比对用量出后的属性）；产件同样按产品上限校验体积 | unit（用例）、http（multipart 顺序与上限）、integration（导入） |
| 3 | 回收站 | 来源角色声明 `required_on_restore` 时，来源已永久清除即拒绝恢复（新码 `TRASH_SOURCE_PURGED`）；列表的 `actions.restore` 同口径 | integration（恢复） |
| 4 | 参考通道 | 生产与批量受理时，顶层单件件引用所属产品里声明 `propagate` 的来源角色，其直接来源并入 `job_inputs`（角色 `<参数>.<来源角色>`）并 `lockAlive`；`readInput("style.references", i)` 按来源顺序读；本根可用的参考 `{ item_id, sha256 }` 冻结进根依据 `image_references`、子 Job 继承（批量取并集）；根受理即按冻结模型核对参考张数；`images.generate` 收 `references: [{ sha256 }]`，只放行依据里的摘要，按摘要读原件并核对；模型字典加能力（参考张数上限、原生透明），子 Job 受理即拒 `IMAGE_MODEL_UNSUPPORTED`（422）；OpenAI 有参考时走图像编辑接口；证据记参考的件 id 与摘要（新列，迁移） | unit（并入、能力、适配器 msw）、integration（受理加锁、生图读参考） |
| 5 | pixel-bus | `reference_image`（PNG、可导入、量宽高；可选来源 `style`）、`style`（`application/vnd.erp4.style+json`，`references` 多件且 `required_on_restore` + `propagate`，`media.fields` 按字段展示）；Job：画风定版 `style_finalize`、参考图生成 `reference_image_generate`（可选带画风：前缀与禁止事项并入提示词，参考图经参考通道传给生图；报告记生效提示词、模型、参考件与摘要、证据图） | unit（`runJob`、接入合同） |
| 6 | 工作台 | 素材库对 `importable` 产品显示「导入」：选文件 → 前端算 SHA-256 生成 `import_key` → 填 `GIVEN` 属性 → I11；产品声明了上限就在提交前拦下超限文件；件详情：声明了 `media.fields` 的 JSON 按字段显示，图片来源排成图墙 | web（msw） |
| 7 | 文档 | 受影响 ADR 的实施偏差、模块 README、本节状态 | — |

**风险**：① 并入规则要通用而不点名 `style`：落地时与恢复约束分开，另设来源角色的 `propagate`（评审意见：恢复必需与随件消费是两回事），写进 ADR-0042 §6；② 批量的子 Job 继承批量的依据（父依据优先），所以根依据里的参考白名单取全部条目的并集，单条目的并入映射用批量不写的键；③ `images` 不依赖 `items`：参考字节按内容寻址从对象存储读并核对摘要，白名单来自根依据，不需要装配后延迟绑定的端口（实施偏差）；④ 旧开发库里产品注册快照没有新字段：迁移 `0016` 按声明快照回填（缺省 `false` / `null`）。

**落地结果**（分支 `m11`）：七块分八个提交（SDK 声明、I11、回收站、参考通道、`media.fields`、pixel-bus、工作台、文档）；与计划的出入：并入判据改为 `propagate`；`images` 不设 host 端口，授予冻结在依据；参考图生成的 Job 名为 `pixel_bus.reference_image_generate`、`pixel_bus.style_finalize`（类型名只能两段）；新增通用声明 `media.fields`（画风按字段展示）；`describeJobContract` 对声明了 `measure_content` 的产品先量再查。

**不做**：`slot_attribute`、册与清单（阶段 2）；`RefKind.EVIDENCE` 改名与 `AUDIO` 块（阶段 3）；真实付费生图（阶段 1.5 由用户授权后进行）。

#### 阶段 2a 细化计划（agent 定稿，2026-12-12；已完成 2026-12-13）

直接在 `main` 上按块提交（单 agent 顺序开发）。合同里程碑保持 M9：2a 没有新端点，只给 G2 `Product` 加一个声明字段。

| # | 块 | 内容 | 验证 |
| --- | --- | --- | --- |
| 1 | SDK 声明 | 产品声明加可选 `media.frames: { count, labels? }`：原件是横条时，帧数取哪个 `INTEGER` 属性、各帧状态名取哪个 `LIST`（`STRING`）属性；前端按它切帧与标注，不认具体产品（同 `media.fields` 的做法）；装配校验（只限图片媒体类型，属性存在且类型对）；G2 投影加 `media.frames`，迁移 `0018` 回填 `null`；`api-types` 重新生成 | unit（装配校验、投影）、contract |
| 2 | SDK 工序 | `@erp4/sdk/png` 加普通函数，各带身份常量 `{ id, version }` 写进报告：面积平均缩放 `resizeRgba`；内容框 `contentBox`；网格选择 `pickGrid`（在游戏给的画布档位里挑与帧宽高比最贴近的网格）；网格转横条 `gridToStrip`（按格切开 → 各帧取内容框 → 共同比例缩放 → 底边居中、留白；不透明时铺满裁切 → 横向拼接；读出每格是否为空、是否触边、多画的格）；九宫格规整 `nineSliceFit`（按交付尺寸与边距：四角等比搬运、边带单向拉伸、中心双向拉伸，再把边带沿拉伸方向取平均，读出规整前的边带残差）。全部纯 TS、确定性 | unit（尺寸、对齐、空格、边距、确定性） |
| 3 | pixel-bus 产品与 Job | `skin_image` 皮肤图、`ui_image` 界面图：PNG；`GIVEN` 目标槽 `target_slot`、帧数 `frames`、帧宽 `frame_width`、可选状态通道 `channel` 与状态名 `states`，界面图另有九宫格边距 `slice_top` / `slice_right` / `slice_bottom` / `slice_left`；`MEASURED` 宽、高、透明 `alpha`；`validate_content` 核对宽 = 帧宽 × 帧数、状态名个数 = 帧数、边距放得进一帧。来源角色 `style`（必填）、`derived_from_skin` / `derived_from_ui`、`derived_from_reference`（多件可选）。Job `pixel_bus.skin_image_generate`、`pixel_bus.ui_image_generate`：带画风（`style.references` 经参考通道交给生图），指定帧数与可选网格，一次买一张网格图 → 网格转横条或九宫格规整 → 一件。报告按 ADR-0042 §12：结论 → 生成（生效提示词、模型、画风与参考摘要、网格布局、出图证据）→ 网格转横条 → 规整。新错误码 `PIXEL_BUS_GRID_UNMET`（该有内容的格是空的） | unit（`runJob`、内容校验、报告、接入合同）、integration（假供应商跑通生产） |
| 4 | 工作台 | 白名单部件 `FrameView`（横条原图、按帧切开标 1…N 或状态名、网格与可移动基线、棋盘格 / 深 / 浅背景、按像素放大）、`FramePlayer`（播放、暂停、循环、单步、速度默认 8 fps、洋葱皮）、`FrameCompare`（2–4 件同一时钟）；件详情对声明了 `media.frames` 的产品显示「帧 / 播放 / 原图」；素材库「对比」对这类产品在属性表上方同步并排播放 | web（msw）、component-lines |
| 5 | 文档 | ADR-0042、0023、0027、0032 的实施偏差；模块 README；本节落地结果 | — |

**风险**：① 模型画的网格未必整齐（格间漂移、跨格、少画）：各帧按自己的内容框底边居中对齐，触边与多画的格写进报告；该有内容的格为空即失败（`PIXEL_BUS_GRID_UNMET`，重买由用户决定）；帧间一致性只读出不判（ADR-0042 §16 帧抖动检查待触发）。② `measure_content` 只拿到字节，量不出帧数：帧数与帧宽是 `GIVEN`（取自槽的规格），由 `validate_content` 按解码后的宽核对整除（实施偏差：ADR-0042 §1 表里帧数写作 `M`）。③ 衍生参考（`derived_from_*`）在 2a 只作来源：现行授予规则只授予 `propagate` 并入的件（ADR-0042 §6），直接引用的件要经参考通道交给生图需要改授予规则，2a 不做，登记待议请用户裁定。④ 缩放是自写的面积平均（几十行）：sharp 是原生二进制（ADR-0004 已因此不选），pica 面向浏览器 canvas；为此引入新运行时依赖要过 ADR-0004，不值得。

**不做**：册与清单、边距预览（2b）；真实付费生图（主 agent 另行安排）。

**落地结果**（`main`）：五块分五个提交（SDK 声明 `media.frames`、SDK 工序、pixel-bus 产品与 Job、工作台三个帧部件、文档），计划文档另一个提交。与计划的出入：① 多加一个错误码 `PIXEL_BUS_PROMPT_TOO_LONG`（画风前缀、禁止事项、画面与逐帧说明合起来超过生图 4000 字上限时不买图即失败，不截断）；② 界面图生成在提示词里写明九宫格友好（装饰只在四角、边与中心平直、不写字），状态名逐帧写进提示词；③ 帧视图的「脚底基线」做成可上下移动的参考线（前端不读像素，不认素材的留白令牌）；④ 皮肤图与界面图的 `alpha` 属性按「有不完全不透明的像素」量出，结论里与要求对照，不符只标「不符」不判失败。Job 参数与真实出图的调用方式见 pixel-bus README。

#### 阶段 2a+ 细化计划：着色分层与零件（用户 2026-12-13「按建议」；agent 定稿）

**为什么加这一块**：游戏里的车和小人在运行时按珠子颜色上色，但车窗、灯、轮子、车牌和高光不能跟着变色，黑车也要有高光。2a 的皮肤图只有一张原色图，没法只给要上色的部分上色。所以在 2b 之前补上分层、锚点与零件，2b 的清单 `spec` 可以直接引用这些属性。

**件模型的裁定**（agent 裁决，记进 ADR-0042 实施偏差）：
- **分层 = 一件一个 PNG，层按行纵向叠放**。宽 = 帧宽 × 帧数，高 = 帧高 × 层数。各层同尺寸、同帧布局，层名由 `GIVEN` 属性 `layers` 按从上到下的顺序给出。没有选「每层一件」或「一件多文件」：ADR-0042 的件模型是一件一个原件，一件多文件要改存储、合同与导出；每层一件则会让一个槽对应多件，打破「一槽一册位一件」。导出器在 2b 按行切开即可。
- **通用声明**：`media.frames` 加可选 `layers`（层名所在的 `LIST` of `STRING` 属性）与 `anchors`（锚点所在的 `LIST` of `STRING` 属性）。前端只按声明读，不认具体产品。
- **着色约定**（平台通用，写进 ADR-0042 §12）：
  - `shade` 是灰度明暗，运行时乘以颜色；
  - `detail` 是原色细节，不上色；
  - `highlight` 是白色，alpha 为强度，以滤色叠加，不上色。
  - 合成顺序：`shade` × 颜色 → `highlight` 滤色 → `detail` 正常盖上。
- **锚点**：写成 `名字@x,y`，x、y 是相对帧的归一化坐标（0–1，原点在左上），与交付尺寸无关。生成时参数按**内容框**的相对位置给（如左门铰链 `hinge@0.05,0.5`），由 Job 换算成帧坐标后写入，因为 AI 画在帧里的什么位置事先不知道，按内容框给更稳。
- **零件**：每个零件是一件，有自己的 `target_slot`（写游戏的槽 id，如 `car.body`、`car.body.doorL`、`car.body.doorR`），仍然一槽一件。同一套零件由一次 Job 在一张图里一起画，保证画风一致；它们靠 `GIVEN` 属性 `assembly`（套名）与同一个产出 Job 关联。没用来源关系，因为来源只能引用已入库的件，同一次产出的兄弟件互相引用不了。

| # | 块 | 内容 | 测试 |
| --- | --- | --- | --- |
| 1 | SDK 工序 | `@erp4/sdk/png` 新增 `splitKeyLayers`：按色相距离与色度算每像素的键色权重（边缘是过渡值）；键色部分按「明暗 × 键色，再滤色高光」的模型反解出 `shade` 与 `highlight`，`shade` 按区域亮度上限归一、`highlight` 减去底色；其余像素反混合后进 `detail`。另有 `composeLayers`（同一合成公式）与 `stackRows` / `rowOf`，读数包括键色占比、残留键色量、亮度上限与高光底色。键色限六种纯色（红、绿、蓝、青、品红、黄）。身份常量 `KEY_SPLIT_PROCESS` | 单元：合成图拆完再合回去，误差在阈值内；抗锯齿边缘在 `detail` 里不留键色；黑色上色仍有高光 |
| 2 | SDK 声明 | `media.frames.layers`、`media.frames.anchors` 加装配校验与 G2 投影，迁移回填；`parseAnchor` 辅助函数 | unit、assembly |
| 3 | pixel-bus | `skin_image` 加 `layers`、`anchors`、`assembly`、`key_color` 属性与校验（高能被层数整除、层名不重复、锚点格式与范围）；`skin_image_generate` 加 `key`（键色与要上色的部分）与 `anchors`；零件套以组图为原件，切分成单帧分层皮肤图；报告加「拆层」步 | unit、job-contract、integration（fake） |
| 4 | 工作台 | 白名单部件 `LayerView`：逐层与叠加查看、颜色选择器与黑 / 白 / 红一键对比、锚点标记、选一个锚点按它旋转（角度用滑块调）；件详情对声明了 `layers` 的件显示「分层」页签 | web（msw，`canvas` 打桩）、`composeLayers` 单元 |
| 5 | 文档 | ADR-0042、ADR-0023、ADR-0027、ADR-0032、ADR-0040、README、roadmap 落地结果 | contract |

**风险**：
- 键色拆层依赖 AI 把要上色的部分画成干净的键色，色相接近键色的细节会被误拆。报告给出键色占比与残留量，由人判断，不判失败。
- 分层件的帧 / 播放页签暂不按层切（只给「分层」与「原图」），动起来的分层预览留到需要时再做。

**不做**：不新增运行时依赖；不做零件之间的装配预览（各零件只在自己的件详情里看锚点与旋转）；导出时按层切开留到 2b。

**落地结果**（`main`，2026-12-13）：五块分五个提交，计划另一个提交。与计划的出入：
① 成套组图通过逐件帧尺寸控制比例，同尺寸的零件共享缩放系数（见「阶段 2a++」）。
② 分层件在素材库「对比」里不并排播放，因为帧高里包含了全部层。
③ 键色权重的容差写成 SDK 的 `DEFAULT_KEY_TOLERANCE`（色度 0.03–0.10；色相原为 20°–45°，2a++ 真实出图后改为 40°–60°），Job 暂不开放调整。
④ 用真实样本（正前俯视小轿车，品红车身）补了两处：一是键色区外 4 px 以内去溢色，反混合后的细节再去一次溢色，黑、白上色后的粉边像素从约 150 降到 0；二是深色上色改为按明暗做亮度偏移（`tintBase`），黑车也看得出体积和高光。

#### 阶段 2a++ 细化计划：组图与切图（用户 2026-12-13「按建议」；agent 定稿）

**为什么**：一关的车、小人、托盘，或一辆车的整车、车身、左右门，在一张图里一起画，画风和比例才一致，也少调几次生图。本地试样已经确认可行，用户裁定直接在 ERP4 里用 TS 实现，并在 ERP4 里打磨。

**件模型的裁定**（agent 裁决，记进 ADR-0042 实施偏差）：
- **组图 `asset_sheet` 是一件**：原件是一张透明底大图。布局清单写在 `GIVEN` 属性里：
  - `columns`、`rows`：行列数；
  - `cells`：按格顺序，每格一条 `产品:目标槽`，如 `skin_image:car.body`；
  - `anchors`（可选）：每条 `目标槽:名字@x,y`，按内容框坐标；
  - `key_color`（可选）：键色。
  每格画什么只写在生成报告里。
- **切分出的每一块是一件皮肤图或界面图**，来源角色 `sliced_from` 指向组图，所以组图在被引用期间不能删除。
- **一个生产 Job 只产一种产品**，所以组图切分拆成两个生产 Job：切出皮肤图的一个，切出界面图的一个，各取清单里目标产品对得上的格。

| # | 块 | 内容 | 测试 |
| --- | --- | --- | --- |
| 1 | SDK 切图工序 | `@erp4/sdk/png` 新增以下函数，身份常量为 `SHEET_SLICE_PROCESS`，失败时抛出带全部问题的错误：<br>- `cleanAlpha`：清掉 alpha ≤ 15 的像素，以及不实心（< 64）且离实心区超过 2 px 的像素；alpha ≥ 240 的抬到 255；返回读数。<br>- `labelComponents`：8 连通标号。<br>- `sliceSheet`：<br>&nbsp;&nbsp;· 按重心把块归到格里；<br>&nbsp;&nbsp;· 在两格里都占足面积的粘连块，在格线处劈开后格内重新标号；<br>&nbsp;&nbsp;· 丢掉贴格边且小于本格主体 30% 的碎片，以及小于最小面积的噪点；<br>&nbsp;&nbsp;· 校验件数，空格或多出物体时报错；<br>&nbsp;&nbsp;· 按包围盒裁切并留边，整张用一个缩放系数，也可按目标尺寸缩放；<br>&nbsp;&nbsp;· 每块读出包围盒、有效尺寸、是否越格、丢掉的碎片。 | 单元：合成组图（越格、粘连、碎片、空格、多件） |
| 2 | pixel-bus | `asset_sheet` 产品；`skin_image` 与 `ui_image` 加来源角色 `sliced_from`。Job：<br>- `pixel_bus.asset_sheet_generate`：带画风，按网格模板拼提示词（参考调研的模板：格内容、统一视角与光照、透明底、禁止项），提示词上限 2500 字；可选键色；<br>- `pixel_bus.asset_sheet_slice` → 皮肤图（可按组图键色拆层，锚点换算成帧坐标）；<br>- `pixel_bus.asset_sheet_slice_ui` → 界面图（可给九宫格边距）。<br>报告记每块读数。 | unit、job-contract、integration（fake） |
| 3 | 文档 | ADR-0042、README、roadmap | contract |
| 4 | images | `IMAGE_SIZES` 加 `1536x1536`（2.36 MP，在官方非实验范围内），fake 供应商同样支持 | unit、contract |
| 5 | 指定参考 | 来源角色加 `reference: true`：生产受理把这个角色直接绑定的件，经现有参考通道授予生图（只收 PNG，与画风参考一起受模型参考上限约束）。皮肤图、组图、参考图生成加 1–2 张指定参考，排在画风参考之前；报告记派生关系。这一项改动 ADR-0042 §6 的授予规则，同时关掉待议「衍生参考授予」。 | unit、http / integration |

**出图能力补强**（2026-12-14，pixel-bus 界面件垂直切片暴露的缺口，agent 裁决）：① 九宫格判定成真检查（`NINE_SLICE_RESIDUAL_MAX`、圆角与描边量法、建议边距、边距小于圆角即不通过，ADR-0042 §6）；② 透明底单次生成同样清 alpha 雾（`cleanAlpha` 单一出处）；③ 不透明背景放大到 @3x 的显式工序（`resizeLanczos`、`upscale` 参数、大边长只对声明的槽放宽，已落地）；④ 组图切分支持跨格宽件（`span` / `spans`）与逐件目标尺寸（`item_frames`），已落地。四项全部完成。后续（同日）：界面图切分先裁到内容框再规整；皮肤图与界面图放置加锚点 `fit_anchor`（皮肤 `bottom`、界面 `center`，ADR-0042 §6），原待议「块带 `padding` 透明边进九宫格规整」已关闭。

**不做**：不新增运行时依赖；组图的件详情暂不画格线（原图照常显示）；切图读数只记录、不判定画得对不对（自动化只能验几何）。

**排期调整**（用户 2026-12-13「按建议」）：块 1–3 做完后，按以下顺序继续：
1. 块 5「指定参考」提前做。
2. 用真实供应商出图打磨：车（键色）与由整车派生出的车身和门、小人组图、画板托盘界面图；有上限的花费。
3. `erp4 png` 本地命令。
4. 块 4「1536 画布」。组图提示词上限 2500 已在块 2 落地。

试样表明，车身和门在一张图里一起画对不上：门大了约两倍，角度也不对。所以车门改走「先定整车，再以整车为指定参考派生」的路线。零件套保留给小人多姿态这类不需要精确对位的场景。

**块 1–3 落地结果**（2026-12-13）：
- SDK `sliceSheet`：粘连的判定改为「至少两格各占最大一格面积的 0.3」。原来按总面积算，一块均分在四格时每格只有 25%，劈不开（fake 供应商的集成测试发现）。另外每格的期望块数可以逐格给（0 = 应空）。真实样本（1024² 小轿车）切一格约 0.3 秒。
- 组图生成会试切，但件数不符时只记录在报告里，不判失败；判失败的是切分 Job（`PIXEL_BUS_SHEET_UNMET`）。
- 皮肤图与界面图的 `style` 改为非必有来源：切出的块只有 `sliced_from`。
- 组图只有 `asset_sheet_slice` 与 `asset_sheet_slice_ui` 两个切分 Job，没有一次切两种的组合 Job，需要时分别提交。

**块 5「指定参考」落地结果**（2026-12-13，用户裁定「按建议」）：
- SDK 来源角色加 `reference`（装配时核对该角色的产品交付 PNG）。
- 生产与批量受理时，直接绑定在这种角色上的件排在 `propagate` 之前，授予生图。
- Pixel Bus 的衍生角色都标为指定参考。皮肤图、界面图、组图、参考图的生成 Job 各角色合计可带 1–2 件，提示词与报告写明派生关系；分层的皮肤图不能作参考（`PIXEL_BUS_REFERENCE_UNUSABLE`）。
- 待议「衍生参考经参考通道交给生图」已关闭。

**真实出图打磨**（2026-12-13，OpenAI，质量 high，画风 `v1-asset`；花费约 1.10 美元、8 张，单张 0.13–0.15 美元）：
- 车：键色整车，以样本整车参考图作指定参考。拆层后红、黑、蓝、白四色都干净，粉边像素为 0。车身与左右尾门也各自以样本整车作指定参考派生；车身的门锚点落在车顶后两角，门的铰链锚点在门板外端，开到 115° 时像两片翼。
- 小人：3 格组图，切图、拆层后三姿态等比。发现键色表面的轮廓光向红偏，上色后留一圈橙红边，于是键色色相容差由 20°–45° 改为 40°–60°；纯红、纯蓝仍在 60° 外，不受影响，样本车也不受影响。
- 画板托盘：发现两处问题。一是界面图模板里「装饰只在四角」让模型在素净的托盘四角加了彩色装饰，模板改为「不加没描述的东西」；二是模型画出的托盘带透视（梯形），侧边带与四角对不上，模板改为要求正投影、对边平行。九宫格拉平边带改为取两端紧挨角的像素（`nine_slice` v2）。修改后四条边带残差都在 0.8 以下。
- 组图提示词：画风前缀加禁止事项约 1340 字，组图模板也写得长，第一次超过 2500 上限（没有买图）。模板改得更简短，各节标题不变。
- 组图切分的报告里，拆层一节不再显示空括号。

**`erp4 png` 本地命令**（用户 2026-12-13 确认 ADR 改动草案，「按建议」）：ADR-0038 §3 与 ADR-0003 改为 CLI 只经 HTTP 的两个例外（`dev new-game`、`png`），`apps/cli/src/png/` 只许依赖 `@erp4/sdk/png`（依赖规则 `cli-png-only-sdk-png`）。9 个子命令：clean、slice、layers、tint、sheet、strip、nine、resize、measure；SDK 新增 `measureImage`、`contactSheet`、`drawText`。`png` 不认件 id，取件原件用 `erp4 api getItemContent … --out <文件>`（`erp4 api` 新增 `--out`，只用于 GET）。示例见 `apps/cli/README.md`。

**1536 画布**（块 4）：`IMAGE_SIZES` 加 `1536x1536`，fake 供应商按尺寸出图无需改动。只有组图用这一档（`SHEET_CANVASES`，排在最前，格形状相同时优先），所以 2 × 2、3 × 3 这类方网格每格从 512 变为 768；皮肤图与零件套仍用原来三档，免得每张都按大图付费（agent 裁决）。

#### 阶段 3a 收尾细化计划（agent 定稿，2026-12-13，已按对抗审查修订）

**为什么**：3a 已落地 SDK 工序、`audio` 模块的生成与证据、导入与规整、合成和工作台的试听。还差几件事，补齐后音频的「生成 → 规整 → 看证据」才是完整的基建：
- V1–V4 的路由已写好，但没有挂上合同；
- 工作台不能设音频供应商，也看不到音频证据；
- 游戏 Job 读不到音频证据，也没有调用模型的生产 Job。

用户 2026-12-13 定下这一步只做基建，不出具体内容、不花钱。

| # | 块 | 内容 | 测试 |
| --- | --- | --- | --- |
| 1 | 合同推到 M11 | `modules/audio/module.ts` 把 V1–V4 并入返回的 `routes`；`CONTRACT_MILESTONE` 改为 M11；`pnpm contract:export` 并重新生成 `api-types`。ADR-0040 改两处：`AudioSettings` 与 V4 请求体改为按 `kind` 的两对 `{ sfx, music }`（与代码一致）；A20 与册字段的说明改记 M12，里程碑列表补 M12。roadmap 按 ADR-0042 §19 拆成「M11 内容产品与音频」与「M12 册即交付包」 | contract |
| 2 | 平台：游戏读音频证据 | production 的 `AudioPort` 加 `readEvidence`；SDK `GameContext` 加 `readAudioEvidence(id)`，在 `gameContext` 接线；证据过期同样报 `EVIDENCE_EXPIRED` | unit、integration |
| 3 | 工作台 | 算子页加音频一节：两对默认值（音效、音乐）共用一个 `ETag`、一起保存，密钥变量名 `ERP4_GEMINI_API_KEY`；不硬套图片的单对表单。Job 详情加音频证据：V1 按 `job_id` 子树筛（照图片证据），V2 播放，过期显示 410 的原因 | web unit、e2e（fake） |
| 4 | Pixel Bus：模型生成 | 新建两个 `ORCHESTRATED` 类型 `pixel_bus.sfx_generate`、`pixel_bus.music_generate`（`child_types: [audio.generate]`）。现有的合成、规整、定版保持 `LEAF`，不花钱，不冻结音频设置。<br>流程如下：<br>1. 必绑一件声音风格。<br>2. 表单的描述是提示词主体，原样写入件；名称、分类为必填参数。<br>3. 提示词 = 风格前缀 + 描述 + 时长与结构（如「2 秒，上扬后收住」）+ 禁止事项。<br>4. 提交子 Job 前，按冻结模型核对提示词上限与时长，超出用游戏自己的失败码。<br>5. 子 Job 返回后，`readAudioEvidence` 解码，按乐句截取（音效与音乐都可截；音乐还可循环），再规整产出件。<br>6. 来源与报告记模型、完整提示词、证据（`AUDIO` 块）；规整失败时，失败信息带上 `evidence_id`。<br>表单说明写明：音效的模型生成只用于有音高的短提示音，写实音效用合成。参考音频不加生成 Job（声音风格靠导入就够，暂无使用方） | unit（注入一段 MP3 证据，走解码路径）、job-contract、integration（fake） |
| 5 | 文档 | ADR-0042：§7 官方核对（已写）；§6 的 `audio.generate` 统一为不收 `references`；README、本节落地结果 | contract |
| 6 | 全量测试 | 机器空闲时跑全量 | 全量 |

**不做**：
- 不发真实付费调用。第一次真实调用要用户批准：Clip 与 3.5 各试一次，约 $0.12，核对入口和 3.5 的实际时长；先单次，确认后才开批量。
- 不出具体音效与音乐。
- gaa 复用挂起，留到内容打磨阶段。

**落地结果**（2026-12-13）：
- 块 1 合同推到 M11（`374f298`）：audio 模块返回 V1–V4；`CONTRACT_MILESTONE` 为 M11；OpenAPI 与 `api-types` 已重新导出；ADR-0040 的 `AudioSettings`、V4 请求体改为按 `kind` 的两对 `{ sfx, music }`，A20 与册字段说明改记 M12，里程碑列表补 M12；本文拆出 M11 内容产品与音频、M12 册即交付包。
- 块 2 平台（`f0cbd02`）：production 的 `AudioPort` 加 `readEvidence`；SDK `GameContext.readAudioEvidence(id)` 在游戏上下文与编排上下文接线，过期同样 `EVIDENCE_EXPIRED`；假上下文与 `runJob` 夹具加 `audio_evidence`。
- 块 3 工作台（`f7a9fa1`）：算子页「音频供应商」一节，音效与音乐两对共用一个 `ETag`、一起保存，只写密钥变量名 `ERP4_GEMINI_API_KEY`，不套单对表单；Job 详情对会到达 `audio.generate` 的类型显示「候选音频」（V1 按 `root_job_id` 或 `job_id` 子树筛，V2 经 `AudioToggle` 播放，播放失败时再取 V2 显示 410 的原因）；只用白名单里的 `AudioToggle`。
- 块 4 不落（2026-12-13 用户裁定重做音频产品，由下节「阶段 3c」替代）：`pixel_bus.sfx_generate`、`music_generate` 不合入，未提交的补丁作参考。其中两条设计结论并入 3c：编排类型允许 `AUDIO_PURCHASE_HALTED`、`AUDIO_MODEL_UNSUPPORTED`、`AUDIO_PROMPT_TOO_LONG`，`audio.generate` 计入付费类型与停止购买；规整抽出 `conformReference` 供生成与导入两种来路共用。「游戏读冻结模型能力的接口」列为 3c 待议。
- 未跑：工作台 e2e（需要 Docker，留给全量）。

#### 阶段 3c 音频产品重做与模型能力基建（2026-12-13，平台与生产已接通）

**为什么**：3a 的音频产品照生图模型的样子拆成 `reference_audio`、`sound_style`、`sfx`、`music` 四个产品，模型参数也按 `kind` 两对。用户 2026-12-13 裁定：声音模型要有自己的产品。改为一个 `audio` 产品，按 `type`（SFX、MUSIC、VOICE，引擎音频总线）分，参考与成品只记来源；`audio.generate` 改为结构化入参、按模型能力字典受理即拒；生成的件的模型是产件 Job 写入的只读属性 `model`。设计见 [ADR-0042](adr/0042-content-products-and-delivery-albums.md) §1、§4、§7、§8、§19，[ADR-0040](adr/0040-api-inventory.md) V3、V4，[ADR-0023](adr/0023-products-attributes-grades.md) §1（`PRODUCED`）。

**前置**：3a 收尾块 1–3 已落地；块 4 的补丁不合入。

| # | 块 | 内容 | 测试 |
| --- | --- | --- | --- |
| 1 | 平台：音频模块与属性来源 | Interactions 入口（`client.interactions.create`，`maxRetries: 0`、`store: false`、不用后台、不续传）；`audio.generate` 结构化参数与结果 `{ evidence_id, model, text? }`；适配器把结构化字段译成各模型的写法（Lyria 的歌词段与标签、TTS 的音色与说话人），实际请求体进证据；模型能力字典（类型、参考张数、时长、输出格式、歌词与段落、说话人与音色、提示词上限）受理即拒 `AUDIO_MODEL_UNSUPPORTED`；价格表按次与按 token 两种，独立文件，条目带生效日期（TTS 2027 起加倍），TTS 照 `modules/images/domain/pricing.ts` 的 `tokenCost` 计、无用量记 `PENDING`，`lyria-3-pro-preview`（官方每首 $0.08）进表；能力字典按模型记请求超时；TTS 的裸 L16 PCM 由适配器包上 WAV 头，证据记原始 mime；`modules/audio/domain/models.ts` 里 `generateContent` 的注释随入口改。三对设置 `{ sfx, music, voice }`（V3、V4，`AudioSettings`，V3 带只读 `models: [{ id, title, capabilities }]`）：根受理三对一起冻结，某一对可为空，`audio.generate` 受理时自己 `type` 的一对为空即 `AUDIO_PROVIDER_NOT_SET`；V4 默认模型不服务该对的 `type` 即 `AUDIO_MODEL_UNSUPPORTED`；迁移给已有的两对设置行补 `voice: null`；`audio.generate` 的 `model?` 必须属于该 `type` 冻结的供应商并过能力核对。`audio.custom` 与 CLI `erp4 audio generate`（ADR-0038 §3）。<br>属性来源加 `PRODUCED`（产件 Job 写入，客户端只读），要改的代码位置：`packages/sdk/src/enums.ts` 的 `ATTRIBUTE_SOURCES` 与 `api-types` 的 `AttributeSource`；装配校验 `apps/server/host/assembly/validate-products.ts`（`PRODUCED` ⇒ `required: false`）；回填 `modules/products/application/backfill.ts` 与工作台确认对话框跳过它（永不回填），生命周期不碰它；导入 `modules/items/application/import-item.ts` 的 `measuredOf` 与将来的属性编辑同 `MEASURED` 一样拒 422。<br>图片参考的授予分消费方：授予键常量从 `@erp4/mod-images` 移到平台包（`audio` 不依赖 `images`）；`modules/production/application/attach.ts` 的 `grantReferences` 按消费方（生图、音频）用该消费方冻结的模型核对张数；`audio.generate` 受理时核对自己的 `image_references` 都在授予里，否则 `IMAGE_REFERENCE_NOT_GRANTED`；PNG 规则不变 | unit（请求体快照、能力字典受理即拒、请求头与参数）、msw（503 只发 1 个请求；无音频块 → `AUDIO_NO_OUTPUT`，计费）、contract（V3、V4 形状）、unit（`PRODUCED` 装配必须可选、导入与回填拒 422；V4 默认模型类型不符 422；子 Job 自己类型的一对为空即 `AUDIO_PROVIDER_NOT_SET`；音频受理核对授予）、unit（价格的生效日期与 TTS `PENDING`） |
| 2 | 平台：非规范音频只读文件头 | 在 `@erp4/sdk/audio` 写文件头读取（现有 `sniffAudio` 只认格式）：WAV、MP3、OGG 的格式、采样率、声道、时长，MP3 时长按帧头扫描，OGG 按最后一页的 granule 位置，都不解码；`canonical` 只看格式；`measure_content` 保持同步，导入与产件同一函数，非规范件只写技术参数，规范件另写可选的听感读数（`loopable` 为真时含 `seam_level_db`、`seam_jump`）；全静音不抛错，只是不写听感读数 | unit（MP3、OGG 的时长与采样率与解码结果对照；全静音不抛错）、integration（导入 MP3：`canonical` 为假、只有技术参数；客户端传 `MEASURED` 或 `PRODUCED` 422） |
| 3 | pixel-bus：单一产品、数据文件与三个 Job | 产品 `audio`：`type`、`category`、`origin`、`loopable`（`GIVEN`，可选）、`bpm`、`musical_key`、语音属性、`model`（`PRODUCED`，可选）；技术参数（时长、声道、采样率、`canonical`）与可选的听感读数（积分响度、真峰值、首尾静音、波形、`seam_level_db`、`seam_jump`），不设格式与大小属性（用件的 `media_type`、`size_bytes`）；`media.loop`、`media.waveform`、`media.max_bytes` 64 MiB、`importable`、`measure_content`；删去 `reference_audio`、`sound_style`、`sfx`、`music` 的声明。数据文件 `audio-categories.json`、`audio-conform.json`（每种 `type` 的响度目标、容差、声道）、合成配方预设。Job：`pixel_bus.audio_generate`（`ORCHESTRATED`，子 `audio.generate`；按类型取默认模型；原样传模型支持的全部参数；原始结果进证据；规整为规范件并写 `model`；报告记完整请求、返回的歌词与结构文本、AUDIO 块）；`pixel_bus.audio_synthesize`（`LEAF`，`type` 为 SFX，配方来自数据文件）；`pixel_bus.audio_conform`（`LEAF`，任一音频 → 新规范件，`derived_from` 源件，可选截取与循环；`model` 只在恰好一件来源有值时复制，否则留空）；编排类型允许 `AUDIO_PURCHASE_HALTED`、`AUDIO_MODEL_UNSUPPORTED`、`AUDIO_PROMPT_TOO_LONG`；`conformReference` 供生成与导入共用 | unit（Job 参数、报告、继承规则、受理即拒的失败码）、job-contract、integration（fake 供应商） |
| 4 | 工作台 | 算子页三对设置（音效、音乐、语音）共用一个 `ETag`；生成表单按所选模型的能力字典显示可填项，不支持的项不显示也不静默丢弃；件详情显示类型、模型（取件的只读属性 `model`，不查产件 Job）、循环默认值随 `loopable`；导入表单必填名称、描述、类型；产品页只有 `audio` 的导入入口 | web unit（msw）、e2e（fake，不花钱） |
| 5 | 迁移（本机开发库，ADR-0043 生命周期） | 每一步由用户在工作台逐个确认：① `reference_audio` 改名为 `audio`（声明 `formerly: ["reference_audio"]`），16 件保留，逐件回填 `type`；改名生效后再加一条「按新代码重校」（`erp4 products recheck --product audio`，影响旧件），让已有的规范件补上可选的听感读数；② 现有 12 个 sfx 件与 2 个 music 件全部出自 `pixel_bus.sfx_conform` / `music_conform`（已在本机库核实），逐件取原 Job 的来源音频，用 `audio_conform` 按原 Job 的参数（截取、循环照抄）重新规整为 `audio`（`type` 分别为 SFX、MUSIC），`derived_from` 指向源音频；③ 逐个删除产品 `sfx`、`music`、`sound_style`（`sound_style` 无件），删除前经用户确认 | integration（冻结、回填、删除前的引用检查；改名已生效而引用旧 id 的已停用产品仍在时，产品目录照常加载）；每一步的确认记入交付说明 |
| 6 | 文档与全量测试 | ADR-0042 §19 与 ADR-0040 的音频行已改（前置）；模块 README；本节落地结果；全量测试在机器空闲时跑 | contract、全量 |

**不做**：
- 不发真实付费调用。每个模型第一次真实调用都要用户批准（Clip、3.5、Pro、`gemini-3.8-flash-tts` 各一次），核对入口、实际时长、返回格式与用量，之后才开批量；未核对的模型不开批量。
- 不做音频输入（参考音频）、声音风格、语音的音色设计与克隆（Voices API）、种子与负面提示词、延长与编辑、`lyria-realtime-exp`（2026-12-15 停用）。
- 不出具体音效、音乐与语音内容。

**动手前的决定**（agent 裁决，2026-12-13，已并入 ADR-0042）：
- ① **导入不在 api 进程解码**：`measure_content` 保持同步，只读文件头量技术参数，包括格式、采样率、声道、时长和 `canonical`。MP3 的时长按帧头扫描得出，OGG 的时长按最后一页的 granule 位置得出，两者都不解码。积分响度、真峰值、首尾静音和波形这些听感读数是可选的 `MEASURED` 属性，只有规范格式的件才有。非规范的件经「规整」得到完整读数。
- ② **语音包随 3b 一起定**：音频导出器按 `type` 分包（音效包、音乐包、语音包），册位条件按 `type` 筛选。3c 不做。
- ③ **未核实价格的模型不进字典**：价格表必须有条目，所以 3c 不放 `gemini-3.8-flash-lite-tts`，核实价格后另起一个提交加入。Lyria 3.5 与 Pro 的最长时长，在首次真实调用时核对。
- ④ **游戏读冻结模型能力，用编排上下文的 `audioModelProblems(needs)`**：由平台按根受理时冻结的设置核对，游戏用自己的失败码结束（沿用前次方案）。
- ⑤ **V3 返回各模型的能力**：`AudioSettings` 带只读的 `models`，内容是能力字典的投影，工作台的生成表单按它渲染。ADR-0040 V3 行同步改。
- ⑥ **语音的规整目标写进游戏数据文件**，与音效、音乐同一个文件 `audio-conform.json`：单声道，初值 −18 LUFS、真峰值 −1 dBTP，是可调令牌。
- ⑦ **对抗审查后的补充**（agent 裁决，2026-12-13，已并入 ADR-0042、0040、0023、0004）：非规范件到处只读文件头，全静音不报错只是不写听感读数；`canonical` 只看格式，能进交付包另要积分响度在目标 ± `loudness_tolerance_lu` 内且有 `target_slot`；`PRODUCED` 必须可选、永不回填、生命周期不碰、导入与编辑拒 422；`model` 显示取件属性，规整只在恰好一件来源有 `model` 时继承；图片参考授予分消费方；三对设置可有空对，空对在子 Job 受理时报；`model?` 覆盖必须属于该类型冻结的供应商；字典只放 `gemini-3.8-flash-tts` 一个 TTS。

**落地结果**（2026-12-13，块 1–4、6；块 5 的迁移由主 agent 经用户逐步确认执行）：
- 块 1（`f1cb49c`）：Interactions 入口（`maxRetries: 0`、`Api-Revision`、`store: false`）；`audio.generate` 结构化参数与结果 `{ evidence_id, model, text? }`；能力字典与按模型的请求超时；价格表带生效日期、TTS 按 token、无用量记 `PENDING`；TTS 的 L16 由适配器包 WAV；三对设置与迁移 `0026`；V3 `models`、V4 `AUDIO_MODEL_UNSUPPORTED`；`audio.custom` 与 `erp4 audio generate`；图片参考授予分消费方（授予键移到 `@erp4/platform`）；`PRODUCED` 来源；SDK `audioModelProblems`；`pnpm contract:export` 已重生成。工作台的音频设置页同一提交改为三对，使提交自洽。
- 块 2（`3d5f118`）：`@erp4/sdk/audio` 的 `readAudioHeader`（WAV、MP3 帧头扫描并跳过 ID3v2 与 Xing/Info、OGG Vorbis 末页 granule）与 `measureAudioContent`（非规范件只给头；规范件全静音时听感读数为 `null`，不抛错）。
- 块 3（`8776503`）：产品 `audio`（`formerly: ["reference_audio"]`；`model` 为 `PRODUCED`）取代 `reference_audio`、`sound_style`、`sfx`、`music`；`audio-conform.json` 按 `type` 给目标（语音单声道 −18 LUFS）；Job `audio_generate`（编排）、`audio_synthesize`、`audio_conform`；错误码 `PIXEL_BUS_AUDIO_NOT_BOUGHT`。块 5 的集成测试「改名已生效而停用产品仍引用旧 id 时目录照常加载」在 `apps/server/test/integration/products-lifecycle.test.ts`，通过（目录无需改代码）。
- 块 4（`a9127b2`）：新建生产表单对买音频的 Job 按所选模型的能力隐藏不支持的参数，已填的列出并可清除，不悄悄丢。类型标签、件详情的 `model`、导入表单由产品声明与既有的通用渲染承担，没有新增页面代码。
- 块 6：本节、`modules/audio/README.md`、`docs/guides/commands.md` 的 `erp4 audio generate`。

**实施偏差**：
- `audio.generate` 的证据没有 `references` 列：参考摘要记在证据文档的 `request` 里（图片只留摘要）。证据的 `media_type` 是交付的类型（TTS 是包了头的 WAV），原始 mime 在文档的 `original_media_type`。
- 根受理时音频的授予核对是「冻结的三对里有一对的模型能带这么多张」；精确核对在 `audio.generate` 受理时（按自己的类型）。
- `AUDIO_PROVIDER_TIMEOUT_MS` 取字典里最长的模型超时 300 s，`ecosystem.config.cjs` 的 worker `kill_timeout` 从 200 s 升到 320 s（有单测守住）。
- V3 的 `models` 是顶层数组（带能力），与 `providers[].models` 的 `{ id, title }` 并存。
- `measure_content` 只拿到字节、不知道 `loopable`，所以接缝读数对所有规范件都写；是否有意义看 `loopable`。
- 产品的关键属性上限 8 个：`name`、`type`、`target_slot`、`category`、`loopable`、`duration_ms`、`loudness_lufs` 是关键属性，`bpm`、`musical_key`、`true_peak_db` 不是。
- `audioModelProblems` 只返回信息（不带码），游戏统一用 `AUDIO_MODEL_UNSUPPORTED` 结束；子 Job 受理时的 `AUDIO_PROMPT_TOO_LONG`、`AUDIO_PROVIDER_NOT_SET` 原码交还。
- `audio_conform` 一次规整一件来源（来源角色 `derived_from` 声明为 1–4 件，Job 只取 1 件）；`type` 不填就继承来源的。
- 未跑：工作台 e2e（需要 Docker）；全量测试。`packages/platform/test/unit/config.test.ts` 的「`.env.example` 是合法配置」一条在本次之前就失败（`.env.example` 里的 `ERP4_*_EVIDENCE_RETENTION_DAYS` 不是已知变量），与本次无关，未动。
- 仍待首次真实调用核对（用户批准后）：见 `modules/audio/README.md` 的「待核对」。

#### 阶段 2b 细化计划（agent 定稿，2026-12-13，已按对抗审查修订）

**为什么**：2a 系列与 3c 做完后，ERP4 能产出皮肤图、界面图和规范音频，但交给游戏仓库这一段还缺：册不知道自己是哪个包，册位没有规格，规格不对的件也能发布，游戏拿到导出包对不上自己的槽。2b 把「一本槽位册 = 一个交付包 = 一次导出 = 游戏里一个同步单位」落成代码（[ADR-0042](adr/0042-content-products-and-delivery-albums.md) §9、§10）。做完后的流程是：游戏导出槽位清单，经 A20 建册，生产、分配、发布、导出，游戏同步后对账零缺口。

**已定的产品决定**：
- **包的划分**（用户 2026-12-13 选「每皮肤四包（推荐）」）：每个皮肤四个包 `<皮肤>.art`、`<皮肤>.ui`、`<皮肤>.sfx`、`<皮肤>.music`，各一本册。默认皮肤的 art、ui、sfx 进首包；音乐与其他皮肤远程加载。
- **验收素材**（主 agent 定）：用 fake 出图加已有的规整音频，不花钱。

**动手前的决定**（agent 裁决，2026-12-13，按对抗审查修订，已并入 ADR-0042 §9、§10，ADR-0040，ADR-0023 §3）：
- ① **册位只存 `spec`，条件由它推出、不存**：产品声明 `slot_spec: { schema, conditions(spec) }`。`conditions` 是游戏的纯函数，可以读游戏令牌，如音频的响度目标与 `loudness_tolerance_lu`。条件在放件、候选、分配与发布时现算，A3 把算出的 `conditions` 返回，只读。这样调令牌不必重新应用清单，产品生命周期改属性名时也没有存储要迁移。
- ② **条件只在放件与发布时核对，导出不再核对**：调令牌后，配置检查器对「已发布、但已不满足条件的册」告警（ADR-0013 §3）。
- ③ **条件操作符加有序列表相等**：`EQ` 可用于 `LIST`，按 jsonb 相等比较（有序），写进 ADR-0023 §3，实现在 `modules/items/domain/conditions.ts`。层名、状态名、锚点名都用它比较。锚点只比名字：皮肤图加 `LIST` 属性 `anchor_names`（来源 `PRODUCED`），由产件 Job 与 `anchors` 一起写入；坐标不比。
- ④ **清单摘要由 ERP4 计算**：请求里不带摘要，两个仓库也不共用规范 JSON 写法。ERP4 对 `{ format, game_id, pack, slots }` 求紧凑的规范 JSON（SDK 的 `slotManifestDigest`，与 `modules/albums/domain/export.ts` 的 `canonicalJson` 不是同一个函数），取 SHA-256，存在册上，由 A20 返回，并写进 `pack.json`。游戏把清单与返回的摘要一起提交。
- ⑤ **A20 的前置条件只有 `base_digest`，不用 `If-Match`**。差异是一个纯函数，`validate_only` 与正式应用调用它，结果相同。差异分新增、更新、改名、失效、恢复、换产品、冲突七类；`renamed_from` 幂等：旧名缺席、新名已在时不算变化；一个槽同时有几种变化时，记为改名加上其余各类；差异为空时不写库。
- ⑥ **同名槽优先**：`recommended_first` 第一轮给每个目标格挑「`slot_attribute` 的值 = 册位名（去掉轮换后缀 `.<n>`）」且满足条件的件。第二轮「按条件补齐」是显式模式（A14 的 `fill_unmatched`）：产品声明了 `slot_attribute` 时缺省关闭，没挑到的格留空并写明原因。`target_slot` 一律写游戏的槽 id，零件也一样，如 `car.body.doorL`。候选按「产品 + 条件」分组读，每组读取上限 = 该产品的目标格总数。游戏的分配算子会拿到册位名与算出的 `conditions`，输出的件不满足条件即判 `ALLOCATION_RESULT_INVALID`。
- ⑦ **导出上限只有一道 512 MB**，载入的件字节与导出器输出各自都不得超过它。导出器声明 `needs_source_bytes: false` 时不载入来源件字节。
- ⑧ **一槽一个文件；别名只在游戏侧处理**：清单脚本按皮肤登记的路径去重，同一路径只导出一个属主槽；同步时把文件写到共用该路径的每一条登记。ERP4 保持「一件在一本册里只占一格」。
- ⑨ **`pack.json` 的 `files[]` 带 `attributes`**：交付导出器声明带出哪些属性，至少包括锚点、帧宽、帧高与九宫格边距。游戏的同步脚本把它们写回皮肤登记。
- ⑩ **`(game_id, pack)` 在整张表里唯一，已删除的册也算**：绑定的册在回收站时，A20 报 `ALBUM_DELETED`，要先恢复或永久清除。
- ⑪ **已有册的交付导出器回填为 `zip`**；关卡册导出关卡格式时，在 A17 填 `format` 作为投影。
- ⑫ **2b 的音频导出器原样导出规范 WAV**（`<槽名>.wav`）；MP3 转码与真机验证在 3b。
- ⑬ **A2、A6 不收 `spec`**，只有 A20 写入；复制册时保留 `spec` 与状态，不复制清单绑定。
- ⑭ **九宫格预览用浏览器原生的 `border-image`**，由 `media.nine_slice` 指向四个边距属性。

| # | 块 | 内容 | 测试 |
| --- | --- | --- | --- |
| 1 | SDK 声明与快照 | 产品声明加可选的 `slot_attribute`（必须是 `STRING` 属性）、`slot_spec: { schema, conditions(spec) }` 与 `media.nine_slice: { top, right, bottom, left }`。导出器声明加 `needs_source_bytes?`（缺省为真）与 `pack_attributes?`（`pack.json` 带出的属性名）。`ExportSnapshot.album` 加 `exporter`、`format`、`manifest: { pack, digest } \| null`，`slots[]` 加 `spec`、`state`、`title`。`AllocationInput.slots[]` 加 `name` 与 `conditions`。新增 SDK 纯函数 `slotManifestDigest`、`packManifest(snapshot, files)`。G2 投影加 `slot_attribute`、`slot_spec: { schema } \| null`、`media.nine_slice`，重新生成 `api-types` | unit（装配校验、摘要与 `packManifest` 的确定性）、contract |
| 2 | 册的数据与交付导出器 | 迁移：`albums` 加 `exporter`（已有行回填 `zip`）、`manifest_pack`、`manifest_digest`，`(game_id, manifest_pack)` 全表唯一；`slots` 加 `spec`、`state`、`title`、`brief`。A2 必填 `exporter`，同步改 `apps/web` 的 `create-dialog.tsx` 与 `apps/cli/src/seed.ts`。A3 返回新字段与算出的 `conditions`。A6 对绑定了清单的册只允许移除 `STALE` 册位，其余改动报 `ALBUM_MANIFEST_BOUND`。A10 复制时带上导出器与 `spec`，不复制清单绑定。A17 的 `format` 改为可选。配置检查器加两项告警：「册上的导出器已不存在」「已发布的册不再满足条件」 | unit、http、integration（迁移回填、全表唯一） |
| 3 | 条件把关 | `modules/items/domain/conditions.ts` 给 `LIST` 加有序 `EQ`（jsonb 相等），守卫与编译成 SQL 的路径同其余操作符。albums 按产品声明由 `spec` 推出条件；items 合同加「这些件是否满足这些条件」。A12 与 A16 不满足时报冲突 `CELL_SPEC_MISMATCH`。A8 发布要求每格满足条件（`ALBUM_SPEC_UNMET`）且没有失效册位（`ALBUM_SLOTS_STALE`），`problems[]` 定位到格。A19 加可选 `slot_id`。皮肤图加 `anchor_names`（`PRODUCED`） | unit（`LIST` 的有序 `EQ`、条件推出、判定顺序）、integration（A12、A16、A8、A19） |
| 4 | 分配 | 候选按「产品 + 条件」分组读，每组上限 = 该产品的目标格总数。同名匹配去掉轮换后缀。A14 加 `fill_unmatched`：声明了 `slot_attribute` 的产品缺省关闭。游戏算子拿到 `conditions`，输出按条件核对 | unit（同名匹配、后缀、补齐开关、上限）、integration（自动分配 → 应用） |
| 5 | A20 `:apply-manifest` | 校验 `format`；`game_id` 必须等于路径上的游戏；`pack` 的字符集；槽名在包内唯一且符合文件名规则；`product_id` 已登记且声明了 `slot_spec`；`spec` 按产品的 schema 校验；不超过 1000 个槽；冻结产品报 `PRODUCT_FROZEN`。ERP4 计算摘要。按 `(game_id, pack)` 找册，找不到就建草稿册；还会报 `ALBUM_EXPORTER_MISMATCH`、`ALBUM_DELETED`、`ALBUM_PUBLISHED`，已有册缺 `base_digest` 报 428，不符报 409 `ALBUM_MANIFEST_DIGEST_MISMATCH`。七类差异见决定 ⑤；失效册位保留格里的件，直到它被移除。成功后修订号 +1，写审计 `ALBUM_APPLY_MANIFEST`。`CONTRACT_MILESTONE` 推到 M12，执行 `pnpm contract:export` | unit（各类差异的金样本、`renamed_from` 重放、组合变化、按槽名比对 `validate_only` 与正式结果）、http、integration（同包并发只建一本） |
| 6 | 导出 | 快照按 `needs_source_bytes` 决定是否载入来源件字节。载入与输出都按 512 MB 判（`ALBUM_EXPORT_TOO_LARGE`）。交付导出器用 `packManifest` 写 `pack.json`（含 `manifest_digest` 与各文件的 `attributes`） | unit（上限、`pack.json`）、integration（线程池导出，投影与交付两种格式） |
| 7 | pixel-bus | `skin_image`、`ui_image`、`audio` 声明 `slot_attribute: "target_slot"` 与 `slot_spec`（ADR-0042 §10）。产件 Job 写 `anchor_names`。`ui_image` 声明 `media.nine_slice`。新增两个导出器：`pixel-bus.skin`（每槽 `<槽名>.png`；带出锚点、帧宽、帧高与边距；同一个分层槽的零件必须来自同一次生成（`assembly`），混用即拒绝）与 `pixel-bus.audio`（每槽 `<槽名>.wav`，只收规范件）；两者都是 `needs_source_bytes: false`。关卡导出器不变。B2-0013 补上交付导出器。部件说明里的零件槽名示例改为游戏的写法 | unit（`spec` → 条件、两个导出器、混用零件被拒）、job-contract、integration（fake：A20 建册 → 生产 → 分配 → 发布 → 导出） |
| 8 | 工作台 | 建册对话框选交付导出器。导出对话框默认用册上的导出器，可选投影。册编辑页显示包键与摘要、册位的规格与算出的条件、`STALE` 标记（可移除）、不满足条件的格，候选按 `slot_id` 取；A14 对话框加「按条件补齐」开关。件详情「所在册位」显示槽的 `title` 与 `brief`。新增 `NineSlicePreview`，登记进 ADR-0032 §2 | web unit（msw）、component-lines、e2e（fake） |
| 9 | 文档 | ADR-0026、0027、0032 与 README；需求 C-albums-01、C-albums-10、C-exports-02；`docs/guides/commands.md` 加 `erp4 api applyManifest` 与下载导出包；本节的落地结果 | contract |
| 10 | 游戏侧（主 agent 负责，在游戏仓库提交，ERP4 不改它） | ① `sprite` 登记补 `frameW`、`frameH`，新增界面图登记（九宫格边距）。② 清单导出脚本：读槽表与各皮肤，按包生成清单，按登记路径去重，选定属主槽。③ 同步脚本：先用 `validate_only` 看差异，再应用清单，把清单与返回的摘要一起提交；下载交付包，核对 `pack.json` 的 `delivery`、`manifest_digest` 与各文件的 SHA-256；把文件写到所有共用该路径的登记，把 `attributes` 写回登记；对账零缺口后提交。④ 远程包按需加载：游戏现在一次加载一个皮肤的全部图片，首包与远程还没有分开 | 游戏仓库的单元测试（去重与属主、对账时的缺件与多件、属性写回） |

**验收**（同 M11 阶段 2）：pixel-bus 的皮肤图、界面图两类清单经 A20 建册（`validate_only` 的差异与正式应用一致）→ 生产 → 自动分配（同名槽优先）→ 发布 → 导出，游戏同步后对账零缺口并提交。不满足条件的件放不进格。改名的槽沿用旧册位与件；缺席的槽标 `STALE`，挡住发布，只能移除，或在清单里恢复。音效、音乐两类清单用已有的规整音频走通同一条链路。素材用 fake，不花钱。

**不做**：
- MP3 转码、语音包与真机验证（3b）；宣发包（阶段 4）。
- 册位的 `style.*` 条件（见 §5 待议）；发行清单资源；ERP4 主动推送到游戏仓库。
- 不新增运行时依赖。

**风险**：
- ① 调令牌后，已发布的册不再自动拦下，只有配置检查器告警；重新发布前要先分配一次。
- ② `anchor_names` 是 `PRODUCED`，永不回填：已有的皮肤图件没有它，锚点条件不满足，要重新产件。
- ③ 已有的关卡册回填为 `zip` 后，导出关卡格式时要显式填 `format`。
- ④ 一个音乐包载入的 WAV 可能超过 512 MB（单件上限 64 MiB）：超出即失败，不截断。
- ⑤ 验收要等块 10 补齐 `frameW`、`frameH` 与界面图登记。
- ⑥ 产品被删除或改名后，游戏侧要同步改清单，否则报 `PRODUCT_NOT_FOUND`。

**后续**（记录在案）：
- 零件套必须来自同一次生成（`assembly`），游戏导出器拒绝混用（块 7）。
- 交付包带规范 WAV；转运行时编码归游戏侧（ADR-0044），ERP4 不改扩展名。
- A2 的迁移会连带改动 `apps/web/src/pages/albums/create-dialog.tsx`、`apps/cli/src/seed.ts` 与 A17 的 `format`（块 2）。
- 失效的册位在移除之前，格里的件一直保留。

**落地结果（块 1–9，2026-12-13）**：
- 清单合同与样例：`games/pixel-bus/test/fixtures/delivery/slot-manifest.json`（请求体）、`expected-validate.json`（`validate_only` 的期望应答，摘要由 SDK `slotManifestDigest` 算），由 `games/pixel-bus/test/unit/delivery-manifest-fixture.test.ts` 守住。应用清单：`erp4 api applyManifest --param game_id=pixel-bus --body @manifest.json`（加 `--param validate_only=true` 只看差异）；导出交付包：A17 `exportAlbum`，`format` 缺省为册的导出器，文件经 J12 下载。
- 实施偏差：
  - 块 2、3 合并提交，块 3 的一部分落在块 4 的提交里。
  - `ExportSnapshot.album.manifest` 多带 `game_id`；`needs_source_bytes: false` 时 `snapshot.sources` 为 `{}`。
  - 同名分配按「分组 × 槽名」各开一个选择器（上限 = 要这个名字的格数），不按产品总目标数读一次分组：后者会漏掉同名件。
  - A17 的默认格式在受理时定下并写进 `basis.format`，Job 参数 `format` 可选。
  - `ManifestDiff.updated.fields` 用字符串数组（枚举规则）；A20 的 `validate_only` 应答是 `{ ok, digest, diff }`，不是册；空差异的 A20 返回册上已有的摘要。
  - A19 的候选与槽的产品不符时报 422 `VALIDATION_FAILED`（`NOT_ALLOWED`）。
  - 新增审计动作 `ALBUM_APPLY_MANIFEST`、配置检查器 `EXPORTER_NOT_FOUND` 与 `ALBUM_SPEC_UNMET`；A6 改绑定册时，产品变了的册位清掉规格。
  - 块 7 的全链路集成测试补在 `apps/server/test/integration/pixel-bus-delivery.test.ts`：皮肤包与音效包各走一遍 A20（`validate_only` 与正式应用的差异按槽名一致）→ fake 生产 → 同名优先分配 → 发布 → `pixel-bus.skin` / `pixel-bus.audio` 导出，`pack.json` 零缺口；不满足条件的件放不进格（`CELL_SPEC_MISMATCH`）。音效用 `audio_generate`（fake 模型）出件：`audio_synthesize` 的 `ui_click` 预设响度约 -24 LUFS，不在音效目标 ±容差内，放不进音效槽（待议：合成预设是否也按目标响度规整）。
  - 块 8 的工作台部分已做：`NineSlicePreview`（CSS `border-image`，已登记 ADR-0032）接入界面图件详情；件详情「所在册位」显示槽的 `title` 与 `brief`（读册头，不改 A18）；册编辑器选中册位显示规格与算出的条件，并列出未满足的格（失效册位、条件不符、必填空格）及原因。为列出条件不符的格，`AlbumCells`（A11）加了 `problems[]`（既有响应加字段，复用发布判定；ADR-0040 同步），前端不做条件判定；候选请求带 `slot_id`。

#### 阶段 2c 细化计划：引擎无关的素材交付格式（agent 定稿，2026-12-14，已按两轮对抗审查修订）

**为什么**：用户 2026-12-14「erp4 必须能够为 phaser cocos unity 项目提供资产美术构建能力,成为游戏项目的工具」「是否可以导出固定格式,游戏项目按需采用呢,该如何设计比较通用」「今夜无人值守,你自己裁决」。2b 的 `erp4.pack/1` 用内部属性名作合同、导出器归游戏，换游戏或换引擎就要重写。决定见 [ADR-0044](adr/0044-engine-neutral-asset-pack.md)。合同推到 **M13**（快照与册位字段是 SDK 合同变化）。

| # | 块 | 内容 | 测试 |
| --- | --- | --- | --- |
| 1 | 合同 | SDK 的 zod 定义生成 `packages/sdk/schema/asset-pack-1.schema.json`（draft 2020-12，`$id` 带 major）与漂移测试；示例包 `packages/sdk/examples/asset-pack/`：正样本含分层行序 ≠ 合成顺序、零件、轮换、循环，锚点与边距不对称；负样本见 ADR-0044 §7 | contract（示例过 schema、负样本按预期失败、生成物无漂移） |
| 2 | 读取器 | 零依赖、跨运行时的 `@erp4/sdk/asset-pack`：类型、`readAssetPack`（格式、major、必需扩展、未知 `kind` 跳过并告警、未知枚举拒收条目、SHA-256 用纯实现或注入的哈希） | unit（示例与负样本；不引 `node:*`） |
| 3 | 平台导出器 | `exporterOf`、`hasExporter` 加平台导出器来源；`asset-pack`（`needs_source_bytes: false`）：`delivery(item, media, slot)` 生成条目、按 schema 校验、唯一与连续规则、尺寸整除、`ASSEMBLY_MIXED`、确定性 ZIP；`ExportSnapshot.slots[]` 加 `target`、`part`、`variant`，件加 `sample_frames`；删 `erp4.pack/1`、`packManifest`、`PackFileInput`、`pack_attributes` | unit（条目、排序、校验失败定位到格、ZIP 逐字节可复现）、integration（线程池导出） |
| 4 | 册位与清单 | 迁移：册位加 `target`、`part`、`variant`，对全部册（含回收站、手动 `:set-slots`）按旧规则回填一次；`ManifestSlot` 加三项，差异与计划按字段级更新，摘要省略缺省值；同名分配改用匹配名；A2、`:set-slots`、A20 对 `asset-pack` 册拒收没有 `delivery` 的产品、校验册位名字符集与不区分大小写唯一；发布前跑映射列 `problems[]`；规格要求循环而件不可循环在放件与发布时报问题；ADR-0040 同步（A2 迁移例外、M13） | unit（回填规则、缺省值不改摘要、匹配名）、integration（迁移、A20 差异、A2 与发布的拒收） |
| 5 | pixel-bus 与迁移 | `skin_image`、`ui_image`、`audio` 声明 `delivery`；删 `pixel-bus.skin`、`pixel-bus.audio`；部署前等导出 Job 跑完，迁移把绑定它们的册改为 `asset-pack` 并写审计，已完成的导出照常可下载；全链路集成测试改为导出 `asset-pack` 并用 `readAssetPack` 读回；游戏侧导入器在同一次交付里切换 | unit（三个映射）、integration（`pixel-bus-delivery.test.ts`、迁移） |
| 6 | 文档 | ADR-0026、0027、0040 与 README；`docs/guides/commands.md`；需求 C-exports-05 | contract |

**验收**：生成的 schema 无漂移，示例与导出结果都过 schema；pixel-bus 四类包（art、ui、sfx、music）用 fake 图与已有规整音频走通「清单 → 建册 → 分配 → 发布 → `asset-pack` 导出」，游戏仓库的导入器读同一批包零缺口；同一修订号两次导出的 ZIP 逐字节一致。

**落地结果（2026-12-14，块 1–5 平台侧，提交见 git log）**：
- 册位 `target`、`part`、`variant` 与一次性回填（迁移 0028）；`@erp4/sdk/asset-pack`（schema、示例、读取器、写入端）；平台导出器 `asset-pack`；pixel-bus 的 `skin_image`、`ui_image`、`audio` 声明 `delivery`；迁移 0029 把 `pixel-bus.skin`、`pixel-bus.audio` 的册改为 `asset-pack` 并写审计 `ALBUM_MIGRATE_EXPORTER`；删旧导出器、`erp4.pack/1`、`PackFileInput`、`pack_attributes`；全链路集成测试改为 `readAssetPack` 读回。
- **与计划的偏差**：① 映射签名是 `delivery(item, slot)`，`media`（`sample_frames`，由平台从 WAV 头读）放在 `item.media`，不是 `(item, media, slot)`；② 读取器用 zod 校验，不是字面零依赖（仍不引 `node:*`）；③ `sample_peak_dbfs` 恒为 null（ERP4 不量采样峰值）；④ 回填认的零件名只有 `doorL`、`doorR`，`.0` 与带前导零的后缀不是轮换；⑤ SDK 加了 `ajv` 作 devDependency，只给合同测试用；⑥ 不做投影导出器 `asset-pack.v1`（还没有上一个 major）；⑦ 新增错误码 `ALBUM_DELIVERY_UNMET` 与审计动作 `ALBUM_MIGRATE_EXPORTER`；⑧ 发布预跑要读 WAV 头：已发布册不预跑，未发布册预跑时按摘要记住读数。
- 游戏侧已验证 Pixel Bus Cocos 首页插画导入，覆盖 JPEG 投影和素材锁。其他素材种类与引擎按各自的消费场景验收。旧环境迁移前等进行中的旧导出 Job 跑完。

**不做**：图集、引擎专有文件、运行时加载器、CDN 上传、MP3 转码（ADR-0044 §9）；待定种类（字体、粒子、Spine、视频、多语言、@2x、平台变体）。

### 三维生产资产 · 管理与隔离出图（2026-12-18 已接通）

[ADR-0045](adr/0045-model-asset-lifecycle.md) 定义自包含 GLB、静态准入与生命周期。[ADR-0046](adr/0046-blender-execution.md#何时调用-blender) 限定 Docker 固定镜像和内置 Python 脚本。已用 Linux arm64 镜像完成正交预览和透视单帧出图，实测取消清理及独立 120 秒截止。部署、复验和停用见[操作手册](../tooling/blender/README.md)。缺执行环境时仍可管理资产。

### M14 模型详情与按需导出（2026-12-18 用户确认）

离线烘焙扩展（2026-12-20 用户确认）　I17 与 I12 见 [接口清单](adr/0040-api-inventory.md)。沿用 items 的出图表和生命周期，不增表或跨表关系。通过 [CLI 登记](../apps/cli/README.md#登记离线烘焙图)和[本机复产](../tooling/blender/README.md)串联专用图集与模型详情。已核对 9 件模型的 25 张出图、8 个历史件编号和 2 本已发布册。

[ADR-0047](adr/0047-on-demand-export.md) 与 [I12–I16、I10](adr/0040-api-inventory.md) 统一工作台与 CLI。两张表归 items。model_renders 以任务 UUID 为主键，所属件 ID 关联本模块 items 表，清除随件，封面以每个模型唯一标记维护。render_presets 按游戏 ID 作主键，保存有修订控制的命名参数集合。跨模块只存 ID。沿用原件账本、既有 Job 和册，无新运行依赖。验收覆盖预设并发、来源归属、封面、回收、实际出图、按选择交接、正式转皮肤、CLI 和工具。

- 已接通[真实出图与转皮肤验证](../apps/server/test/integration/pixel-bus-models.test.ts)。在隔离库用 [CLI](../apps/cli/README.md#三维原件导入与渲染) 和工作台核对模型详情、封面、共享预设和选图导出。两个模型记录各生成两张图，修改预设后按记录 ID 导出，核对交接清单、原件摘要和参数快照。MCP 只新增渲染计划工具。
- 旧环境需先查看产品计划，按 ADR-0043 单独确认。存在旧配方、预览或不合规皮肤时需先评估影响。建模包、贴图烘焙和退役机制留待后续裁定。
- [交付集成测试](../apps/server/test/integration/pixel-bus-delivery.test.ts) 使用带白色识色面的假图，走完整的产件、分配、发布和正式导出流程。存量件即使符合新登记的属性与媒体要求，也须在撤回已发布册前检查册格的交付问题，逐像素校验可能阻止原样重发。

### M15 建模代码管理与模型构建（第三期，2026-12-19 本机样例已验证）

用户已同意继续第三期，并要求为 Pixel Bus 生产模型和渲染图，替换首页本地建模来源。按 [ADR-0045](adr/0045-model-asset-lifecycle.md) 与 [ADR-0046](adr/0046-blender-execution.md) 先做一个随部署发布的小巴建模器。沿用游戏生产任务、三维模型、任务查询、文件账本和渲染记录，无新平台表、HTTP 路径、运行时依赖或素材产品。开发者通过 CLI 封存源码和管理部署，用户从生产类型选择建模，任务留存参数、版本、源码及镜像摘要。

验收从已审查的源码包出两套不同参数的小巴，核对 GLB、可追溯性、缺环境拒绝、旧模型离线可读、跨版本重试拒绝及实际渲染。首个应用是第 2 关橘园站，检查车头朝左、铭牌、画作、图标和两种手机画幅。贴图烘焙、任意脚本上传、线上热更新和贴图商城交付不在本期。

本机样例用已标识的未提交快照验证。两种涂装和行李开关均已生成 GLB，带行李样例走通入库、设置渲染封面和交接包导出。专用场景从登记模型恢复玻璃与车漆，生成两张独立透明图层，排版端可离线复现两种画幅。[操作手册](../tooling/blender/README.md)记录发布与换版步骤。旧镜像、未配置和新镜像分别做集成验收。高负载下站台可能触及容器时限，复产时应错开全量测试。

异机复产验收使用从正式提交封存的同一源码包和固定镜像，在另一台机器重跑橘园小巴样例，核对源码、镜像、参数和 GLB、渲染图的摘要。该样例的游戏端应用随对应资产交付验收。

### Pixel Bus 游戏美术图（2026-12-20）

按 [ADR-0042 §4](adr/0042-content-products-and-delivery-albums.md) 保留自由生图，增加按主题生成首页图。不同主题共用[首页构图规则](../games/pixel-bus/README.md#游戏美术图的用途与主题)，不按关键词预设场景。验收覆盖单填主题、单独指定像素画、补充场景创意、可选画风与参考、游戏内按用途和主题检索。工作台和 CLI 共用[参数示例](adr/0033-forms.md#job-参数合同与生成规则)，查看示例不改变待提交值。沿用同一个游戏产品，不增加平台工具。模拟供应商验证生产链路，具体画面质量另行审图。

首页图采用原生竖屏画布，素材详情支持主体框与多屏预览。验收从免费模拟生成、取景派生、选件发布到导出后还原两个锚点。取景预览按游戏声明的 22 组样本统计，允许回填生成参数。海岛、深海两张原生竖图经人工量框分别有 19、18 组可直接铺满，超长屏仍需补边。新图仍须逐张审查。

ERP4 `f28bc9f2` 支持从发布册预览原图、追溯源件并按册位导出 JPEG 或 WebP。Pixel Bus `fb9cdd5` 接收 `home.island.portrait` 修订 1 的海岛插画 JPEG（质量 85），供两站首页与启动加载复用。游戏的 `tools/content.lock.json` 记录导出 Job、源件和成品摘要。本轮核对了 JPEG 文件摘要。游戏提交记录包含两站首页浏览器回归及 Web、微信、抖音本地构建资源清单验证。

### B2 程序动效（2026-12-20）

用户「继续,分阶段实现 p2 -p4」。按 [B2-0019](../games/pixel-bus/docs/adr/0019-procedural-motion.md) 推进。复用现有产品、件、试玩、册和 CLI 合同，不新增平台接口、表、依赖或任务。

| 阶段 | 交付 | 验收 |
| --- | --- | --- |
| P2 | 游戏登记程序动效、模板清单、可导入的参数件与 CLI 样例 | 正常件可解析，陌生版本、篡改摘要和非法参数明确失败。验证检索、来源与恢复。 |
| P3 | 代表帧与交互试玩，抽取小猫纯 TS 源，游戏使用校验锁定的同源副本 | 固定时刻审图，取消、就绪、重播和暂停可验证。游戏保持原交互。 |
| P4 | 单槽游戏配置册，发布后只导出配置，游戏离线验收与构建检查 | 正反样本和发布导出往返，错游戏、错模板和坏档拒绝，保留已有可用输入。 |

用户「允许本机接入并发布独立配置册」。已在本机登记「小猫扑像素」，发布独立册 `home.motion` 修订 1 并导出。Pixel Bus `7509c58` 收录交付配置与离线校验，提交记录包含 Creator Web 的快速进关、慢加载和失败重试。ERP4 已验证工作台代表帧、试玩和隔离库的发布导出。微信、抖音发包时在真机复核首次进关、慢加载和失败重试。

追加范围为将白线小巴、小狗追小巴和像素心小巴登记为同一产品的三个候选。三者按留存画面重建，分别核验源码摘要、代表帧和交互，不切换已发布的小猫配置。

### B2 动效生产（2026-12-20）

用户确认「按照建议,优化和收口 erp4」「同意，接入生产前实时预览并重载本机 ERP4」。按 [B2-0019](../games/pixel-bus/docs/adr/0019-procedural-motion.md) 实施。用现有生产、工具与沙箱合同增加单件生产、Agent 计划和表单预览。验收四模板调参、预览无写入、生产可回读、旧件和已发布册不变。只重载本机，未授权改册或切换游戏所用动效。

生产实时预览与素材试玩支持倍速。验收切换时连续播放、暂停后续播、重播沿用倍速，以及素材详情的代表帧仍按固定时刻绘制。

### 内容生产与交付收口

Pixel Bus 其他产品分六步验收。普通图片工艺已在受理前检查专用烘焙用途、产品归属和单帧限制。零件套已并入组图，可从同一原件按格或按轮廓重新切分。后续依次核对专用烘焙、外观装配、音频候选和动效交付。

Pixel Bus 的[新建生产](../games/pixel-bus/README.md#选择生产方式)按公开任务和产品导入声明展示入口。关卡支持单次和批量切换，模型转图按模型选正式渲染，音效试制显式核对合同变化。

Pixel Bus 的[画作生产](../games/pixel-bus/README.md#出画与选片)按成图、角色、背景组织。工作台按用途选择生产方式，CLI 通过 G3 读取同一份单张与批量对应关系。分层支持程序背景和复用原图。

正式册按 [ADR-0026](adr/0026-albums-allocation-export.md) 在发布阶段固定实物。合同素材册按位置选件，Pixel Bus 关卡册发布 `pixel-bus.client` 单个客户端 ZIP。网页与 CLI 使用同一份审核摘要。新建按用途配置，副包不另建册。未归档的旧正式发布可复制重审，替代验收后可按修订移入回收站。验收覆盖审核后换件又换回、归档损坏、撤回后重发与旧任务下载。

本轮汇总截至 `f28bc9f2` 的主干能力。正式收口以本节所在提交的树对应的 `pnpm verify:full` 证明为准。[验收证明格式](guides/testing.md#验收证明)

- 工作台验收覆盖发布册预览与图片导出、模型出图与按需交接、程序动效预览与试玩。样例的册修订、游戏接收提交与验证见各自小节。
- M15 异机复产、微信与抖音真机的过场和音频交付，按各自场景继续验收。M10 的性能样本与门槛在空闲机器上单独校准。

### 导出链路工程收口

- 册导出由 Job 入口开启只读一致性快照，原件导出及模型交接的 Job 入口组织选件读取。用例接收 `Tx` 查询数据，读取对象、图片编码、打包及写出在事务外执行。验收覆盖同修订重复导出、运行前撤回、模型图选择及缺失的原件。
- Pixel Bus 合同 V3 以产品选件，当前样本为 23 个位置、28 个文件，默认乘客和小猫共用光泽。已实测标准册、只换展示图的副本与冬日册往返。另一款测试游戏直接使用单图，未引入组合包装。出发动效走同一素材包，关卡仍独立成册。背景音乐、原件规整与合成短音已按用途随册交付。
- 当前停用旧合同的导出受理，历史数据保留。后续单独验收发布时固定归档、撤回后旧任务下载控制、并发发布与审核内容一致性、关卡包导入恢复。不得把首次导入或换件预演视为以上能力的验收。
- 合同规定首页插画以 JPEG 正式交付。未绑定合同的册可单独投影图片，通用读取器默认拒绝投影。[素材包接收约定](adr/0044-engine-neutral-asset-pack.md#8-游戏导入器的责任)

## 4. 每个里程碑的流程

按 [ADR-0041 §6](adr/0041-fullstack-layers-and-contracts.md) 推进，一个里程碑一个竖切片：

1. **计划**：在本文写当前里程碑的细化计划（任务、风险、验证项），经用户确认。
2. **合同先行**：本里程碑的 zod schema、路由声明、SDK 声明类型先提交；导出 OpenAPI、生成 `api-types`；推进 `tooling/contract-milestone.ts`。
3. **实现**：后端用例与合同同一提交；前端连种子开发库开发（msw 只用于组件测试）；游戏用 SDK 伪造上下文做单元测试。
4. **接通**：integration（含游戏 harness）与 e2e 跑通；需要时做样板切片，截图给用户确认后铺开。
5. **收口**：`pnpm verify:full` 通过（暂存树，日志写文件）；文档同步（模块 README、ARCHITECTURE、受影响 ADR）；按大块提交，不推送。

新增接口、新增依赖、新增自研部件、新增接口规则偏差，一律先改 ADR 并经用户确认（ADR-0002 §3）。

## 5. 待议

| 事项 | 当前决定 | 触发条件 |
| --- | --- | --- |
| pixel-bus 已发布关卡的同图色差（2026-12-14） | 出关门槛已提到 ΔE00 ≥ 10（B2-0005 §4.1）；游戏仓库 40 关里 15 关（6、9、11、16、18、21、23、24、25、28、29、33、35、36、40）低于门槛，`pnpm --filter @erp4/game-pixel-bus levels:distinct <关卡目录>` 只报警告；这些关未改 | 主 agent 决定按新门槛重新出这些关（`POST /api/games/pixel-bus/jobs` 提交 `type: pixel_bus.level_make`（或 `levels_make` 批量），参数同原关的画作、规格与种子；出关的 `mergeToN` 会合并近色）并重新发布 |
| 册位的画风条件（`style.*` 来源路径） | 不做：清单来自游戏仓库，写不了 ERP4 的画风件 id（M12 阶段 2b） | 需要按画风锁定整包，再定条件写在哪（册上或 A20 请求里） |
| pixel-bus 机制「每种至少一辆」 | 规格 `mechanisms` 加 `min_each`：drawCounts 先给权重 > 0 的种类预留、摆不足即 `MECHANISM_SHORT`（B2-0007 §3、B2-0008 §3） | 需要稳定产出四机制齐全的关（如展示关、教学后综合关）时；现阶段按属性 `mech_kinds` 挑选即可（常规 + 重机制约 42% 齐全） |
| 调用链可观测（OpenTelemetry） | 先只做结构化日志（用户裁定）；报告记录不依赖它（报告从步骤结果推出，2026-12-06）。引入时放平台层 `packages/jobs`（DBOS 自带的追踪支持优先），按 ADR-0004 | 主链路跑通后排查成本明显上升，或需要看各 Job、步骤的耗时 |
| Job 外部回调（Webhook） | 不做（用户裁定） | 出现外部接收方 |
| Job 记录保留期 | 不自动清理（用户裁定） | 对外部署前 |
| 多 worker 的恢复归属与租约 | 单 worker | 对外部署或需要横向扩展 |
| 对外部署安全（鉴权、HTTPS、签名下载） | 本机无鉴权 | 对外部署前另写 ADR |
| ProComponents 3.x 替换四个薄封装 | 用 antd 6 原生 | 3.x 发布稳定版并支持 antd 6 |
| Pixel Bus 玩法与难度重设计（真实出关算法、车数与载客数、难度曲线、教学节奏） | 已由正式游戏 pixel-bus 承接（B2，2026-11-30），设计见 [`games/pixel-bus/docs/`](../games/pixel-bus/docs/README.md)；测试版游戏（M4 测试算法）已删除（用户 2026-12-09），平台链路验证由 pixel-bus 承担 | 本行不再触发；pixel-bus 的后续事项见下面三行 |
| 外部原图上传为证据（Pixel Bus `art_import` 的大图） | 不做：`art_import` 的原图随参数传入（base64 PNG，≤ 512 KB），够导入一格一像素与小幅像素画；新增接口要经 ADR-0040 与用户确认 | 要导入超过 512 KB 的原图（高清插画、截图），或工作台要上传原图时，给 `images` 加「上传证据」操作并改 ADR-0040 |
| 编排根按游戏 / 类型限并发（B2-0012 G9） | 不补：编排根在 `jobs.orchestration`（并发 64），没有按游戏或类型的限额；pixel-bus 靠每批 ≤ 8 条与超时（根 60 分钟、子 30 分钟）兜住（B2-0006 §4） | 出现批量出关的并发需求（同时提交多个出关批量，子 Job 在 `jobs.compute` 排队导致截止超时）时，按 ADR-0015 §3 给编排根加按游戏 / 类型的并发上限 |
| 工具入参按引用读平台数据（如「量这件画作」） | 不做：工具只收纯值，调用方先用读接口取内容（用户「按建议」，ADR-0027 §8） | 「按 id 量」在 CLI / agent 里成为高频：由平台在 G11 统一解析入参 schema 里标明的引用，读出内容后交给工具，工具不变 |
| 工具超时与隔离执行 | 不做：工具在 api 进程内同步执行，靠入参上限把最坏耗时压在约 1 秒（ADR-0027 §8） | 出现入参上限内仍要数秒的工具，或工具卡住 api：改为线程池执行并设超时，或把它写成 Job |
| 平台级全局工具（不属于任何游戏、给 CLI / agent 直接调用） | 不预留：跨游戏共用的算法放 `@erp4/sdk`，各游戏写一个薄的工具声明引用它（用户 2026-12-06「写入待议」，ADR-0027 §8） | 出现第一个不属于任何游戏、又要给 CLI / agent 直接调用的工具：`defineModule` 加 `tools` 登记项；加 `GET /api/tools` 与 `POST /api/tools/{tool_name}:call` 两个端点（ADR-0040 §5.5 的无游戏前缀例外，先改 0040 经用户确认）；`erp4 mcp` 多取一次全局清单，对外名用 `<模块>_<工具>` |
| 运行时注册数据的合同快照（Job 参数与结果、错误码目录、游戏工具 schema） | 不做：它们经 G3、G9、G10 运行时读出，不在 `openapi.json` 里，评审看不到 diff；仓内调用方随同一提交编译，定时与预设存的 Job 参数由配置检查兜底（ADR-0005 §2） | Job 参数或工具 schema 的破坏性变更造成过返工：照 Kiln 的 `contracts/<归属>.json` 生成一份投影快照并比对 |
| 合同的兼容性分类（输入只放宽、输出只收窄、删操作或错误码为不兼容） | 不做：未发布前不留兼容层（AGENTS §8），破坏性变化看 `openapi.json` 的 diff 与提交说明 | 出现不随本仓库同一提交编译的调用方（独立分发的 CLI、外部脚本、缓存 schema 的 MCP 客户端），或首次发布 |
| `openapi.json` 按键排序或按模块拆文件 | 不做：按注册顺序写出，只有主 agent 改合同 | 出现整片重排的 diff，或并行 worktree 真的在它上面冲突 |
| pixel-bus 难度区间校准 | 入门 / 休闲 / 挑战三档的量与指标区间是暂定值（B2-0008 §3），只在设计包降采样画作、fake-multi 与两张真实生图上验证过 | 用户试玩后按反馈改 B2-0008 与默认阶梯；同时复核试玩手感与占位美术 |
| pixel-bus 画作准入加遮挡检查 | 不加：准入只看珠子数、颜色数、每色珠子数与可派生；遮挡度只写进出关报告（B2-0008 实现修订，出关改进） | 真实生图样本增多、出现较多「被遮挡颜色太少、命中不了」的画作时，在准入加「被遮挡颜色的车数 ≥ 等待上限 + 1」，提前拒掉 |
| 写盘交付、`current.json` 原子切换、已发布前缀不变 | 只做下载 ZIP | Pixel Bus 交接合同需要 |
| 册版本 | 没有版本（用户裁定） | 需要保留发布快照 |
| 按顺序试玩整册 | 推迟 | 试玩协议增加 `COMPLETE` 消息时 |
| 费用统计（按类型、按时段） | 只在 Job 上记录与合计 | 需要成本报表 |
| 回收站键集分页 | 页码归并 | 已删除对象超过万级 |
| 件详情「全部属性」分组（如画作的身份 / 画面 / 评审 / 画作特征） | 不做：按产品声明顺序平铺，声明里已大致成组（用户 2026-12-04「按建议」） | 某产品属性多到平铺难找时，在 SDK 属性声明加分组字段（平台包改动，先改 ADR-0023 并经用户确认） |
| 多仓库 / 工作区 | 不引入 | 同一游戏需要并存多套互不干扰的原型数据 |
| 估算计数、搜索索引 | 精确计数 | 件超过十万级 |
| 册编辑器选中格面板高于视口时底部被挡（贴顶不滚动） | 面板贴主体顶部 | 出现候选很多或窗口很矮的实际反馈时，面板改为自身可滚动 |
| 设置册位对话框在近千个册位时变慢 | 普通表单 | 实测超过 1 秒或用户反馈时，改虚拟化表单行 |
| 素材库按「或」筛选属性 | 只支持一组「且」，档位筛选承担分类（agent 裁决） | 用户提出需要；给 `ItemQuery` 加与阶梯同构的 `condition_groups`（先改 ADR-0040） |
| 批量失败容忍度可配置 | 固定为 0（用户裁定，与 Kiln 一致）；只有声明了推荐的排名批量例外：有成功条目即成功（用户 2026-12-09「按建议」，ADR-0015 §7） | 需要「尽力而为」等场景时，按 Step Functions 形状（可容忍的失败个数或比例）由类型声明、调用方在上限内覆盖 |
| 新旧代码进程混跑 | 单 worker、本机，重启间隙极短 | 多 worker 或滚动发布时，引入代码版本门禁 |
| 两个回收站批量交叉可能死锁 | 回收站 T2 / T3 按种类各自调 `order`，件分两段加锁（`ITEM` 种类锁一次，`ALBUM` 恢复时 `lockAlive` 格里的件再锁一次）；单人本机下两个批量同时交叉的概率很低，PostgreSQL 检出死锁后一方整批失败、可重试（M5 2B） | 出现 40P01 的实际报告，或回收站要支持多人 / 自动批量时：改为平台级跨种类一次锁全本批涉及的全部件（种类先报出要锁的件 id，回收站统一按 id 排序加锁） |
| images 证据清理被大量绑定的过期证据卡住 | 清理按游戏分批，每批取 500 条最早过期的证据（`FOR UPDATE SKIP LOCKED`），删不掉的（仍被绑定）留下；某批一条也没删就结束本轮，所以最早的 500 条都被绑定时，后面可删的证据本轮不会处理（M4 起就有；M5 2E 改为按游戏执行后仍存在） | 单个游戏同时有 500 条以上被绑定的过期证据，或证据存储明显不回落时：查询排除已绑定的证据，或改为按游标翻页 |
| 审计导出 hijack 后没有完成日志 | U2 接管响应后由处理函数自己写，Fastify 的请求完成日志不再记录这类请求（M5 2D） | 需要排查导出耗时或断开原因时：在导出流结束、出错与断开处各补一条结构化日志（含 `request_id`、条数、耗时） |
| images 配置检查器只沿游戏的 `child_types` | `IMAGE_PROVIDER_NOT_SET` 只从游戏自己声明的 Job 类型出发找 `images.generate`；平台模块类型目前都不提交生图（M5 2D） | 有平台模块的 Job 类型会提交 `images.generate` 时，检查器改为沿全部已登记类型的调用闭包 |
| 操作记录节三份重复 | 件、Job、定时详情的「操作记录」节各写一份（M5 F2） | 下次改其中任一份时：先在 ADR-0032 白名单登记 `components/audit` 的 `AuditList`，再合并三处 |
| pixel-bus unit 用例超 1 秒软预算 | 超出 ADR-0037 §6 软预算（unit 1 秒）的用例都是业务规则，留在 unit；`pipeline-golden` 已于 2026-12-04 移到 integration。M8 未处理。2026-12-06 在负载约 20 的机器上跑 `pnpm exec vitest run --project unit games/pixel-bus`：482 例中 25 例超 1 秒，集中在 `level-make`、`harden`、`art-jobs`、`mechanism-generation`，其中 `level-make` 2 例 5 秒超时（单跑该文件通过）；单跑 `level-make.test.ts`（负载约 15）`teach_ok` 一例 3.8 s，最接近 5 秒上限。负载高，数字偏大，只作量级参考 | `teach_ok` 等用例在空闲机器上超过 2.5 秒（上限 5 秒的一半），或负载不超过核数时提交钩子仍因它们超时（满载下的超时已见于 `3a21f40`，单跑都过）：给这些用例注入更小的参数或拆分；超时一律不放宽 |
| pixel-bus 降低评估上限（少命中换稳定耗时） | 默认评估上限 300（38×52 为 200），不改（M8 只做不改输出的优化） | 用户要求压大尺寸单关耗时时：先在冻结集上做配对对照（命中率、区间误差、CPU p50 / p95），由用户按取舍裁决 |
| pixel-bus 到达后加测改序贯检验 | 快测到达后固定加测 192 局，不改 | 同上；序贯检验改变到达判定与命中，需配对对照后由用户裁决 |
| pixel-bus 把省下的 CPU 投到求解节点预算 | 节点预算不变（读数说不清的比例与耗时都按现值） | 出现读数说不清导致的未命中或用户要求更高的精测覆盖时，配对对照「节点预算 × 耗时」后裁决 |
| pixel-bus 单关耗时调优（后期） | 用户裁定 R52：现阶段不设上限，质量优先；默认配置实测最慢一关 55.5 s | 出现单关超过 30 分钟时：按尺寸评估降评估上限、序贯加测或改候选数，冻结集配对对照后由用户裁决 |
| pixel-bus 批量分开出图 | 不做：`art_split_openai` 是组合 Job，不能做平台批量的条目；想要多张就多提交几次（B2-0017 §4） | 需要一次出多组分开出图时：让组合 Job 可做批量条目（平台改动，先改 ADR-0015 §7 并经用户确认），或给分开出图单独写批量 |
| pixel-bus 出关拆成单张 + 批量推荐 | 不改：`level_make` 仍在一个 Job 里出多候选、按 `count` 挑（R32、R36）；付费像素出图已拆（R71） | 用户要求出关也按「一个种子一件、批量打推荐」时 |
| 批量推荐的空窗 | 排名批量的推荐在全部条目结束后才写：条目逐个落件期间件已入库但没有推荐，`level_curve` 等按「达标→推荐→最新」取件的分配可能先取走它；超时或取消的批量不排名（ADR-0015 §7） | 出现「批量还没结束就被分配取走」或要求超时后补推荐时：给批量加「补排名」对象动作，或分配跳过在途批量的件 |
| 内容产品的延后项（去背景、色板、看图提炼风格、导入 JPEG / WebP、三维模型运行时交付、动画产品、帧抖动检查、宣传视频 `promo_video`、音频以外的检测尺子） | 不做，各项触发条件见 [ADR-0042 §16](adr/0042-content-products-and-delivery-albums.md#16-按触发条件延后) | 见 ADR-0042 §16 |
| 根受理按 Job 参数核对透明能力（审查 F1） | 不做：生产与批量的根受理只核对并入的参考张数；透明背景由 `images.generate` 子 Job 受理核对（游戏 Job 的 `background` 只是它自己的参数，平台读不出哪一个参数表示透明），`images.custom` 受理时核对 | 出现「付费编排在中途才因透明被拒」的实际情况，或第二个游戏也把透明背景做成 Job 参数时：给 Job 声明加「需要的生图能力」（如 `image_needs: (params) => { transparent }`），根受理按冻结模型核对（先改 ADR-0042 §6） |
| 画风参考张数经 I11 导入时不核对（审查 F6 的剩余部分） | `style.reference_count` 由定版 Job 按实际绑定的参考写入并核对；I11 能导入任意产品，`validate_content` 看不到来源，平台没有「属性 = 来源数」的通用核对点 | 画风开放导入，或出现张数与来源不符的件时：给来源角色加「计数属性」声明，由平台在导入与产件时核对（先改 ADR-0023） |
| 参考通道只发 PNG，音频输入另起授予键 | 并入的件不是 `image/png` 即 `IMAGE_REFERENCE_MEDIA_TYPE`；音频的图片参考复用 `image_references` | 音频输入（参考音频）授予键 `audio_references` 等接入能收音频输入的供应商再设（ADR-0042 §6、§16）；2026-12-13 去掉声音风格后，音频不走并入，「非 PNG 只加锁」的例外不再需要 |
| L3 保存阶梯在高负载下余量不大 | 十万件 L3 本机 1.9–4.2 s，机器负载 29 时 6.7 s，门槛 5 s；perf 只由主 agent 在空闲机器上单独跑（M5 2C） | 正常负载下实测超过 5 s，或件数接近十万：改为只更新档位有变化的行，或收紧阶梯上限 |
| multipart 重复的文件 part 整段读进内存 | 不改：`packages/platform/src/http/multipart.ts` 重复字段分支仍 `toBuffer()`，上限为全部产品 `max_bytes` 的最大值 | 产品 `max_bytes` 明显变大（音乐导入），或出现内存告警时改为丢弃数据流 |
| 网格出图的帧间一致性 | 只读出不判：网格转横条报告每格内容框、触边与多画的格；帧抖动检查按 ADR-0042 §16 待触发 | 第一批真实序列帧出现帧间漂移或大小不一时，加帧间一致性读数并决定是否判失败 |
| 批量生产的参考授予是所有条目的并集 | 不改：子 Job 只能用根依据 `image_references` 的子集，条目之间不隔离（ADR-0042 §6） | 出现按条目隔离参考的需求，或「已有授予的根下再受理只能用子集」出现问题时补测试并按条目授予 |

## 6. 用户裁定记录

本轮裁定原话记在[需求基线 §9](requirements.md#9-erp4-新裁定2026-11-28)；ERP3 的产品裁定在需求基线 §4.1。2026-12-12 内容产品与交付包、宣发册、帧动画产品三条裁定见需求基线 §9 同名行，落在 M11。

## Pixel Bus 关卡生产示范线

验收顺序为分级显式启用，画作规格与工艺能力，出关预检及执行，重测和证据追踪，册位约束与跨仓交付，画框产品对照。最后独立审查交叉条件、缺证据、坏包和旧发布隔离。

## 工作台操作体验精修

按需求基线，从生产到交付走查。先记录各产品的操作断点，再统一 Ant Design 主题、页面布局与信息层级。以现有 OpenAPI 核对 Web 与 CLI 的文件结果，然后整理列表、生产表单、详情与册编辑。关卡、音频和三维模型负责验证专业内容，最后用跨页面行为、长内容、不同桌面宽度和合同测试验收。页面范式与部件归 ADR-0032，详情顺序归 ADR-0034，视觉归 ADR-0035，页面清单归 ADR-0036。

### 产品目录与执行追踪

- 从游戏声明统一生产方式的正式产出范围，受理快照、服务端筛选、OpenAPI、Web 与 CLI 按 ADR-0025、0040 执行。已有执行不补写。册名称按本页的 ID 批查。
- 素材库与新建生产共用产品目录。首屏按产品选择比较字段，详情保留原文，失效档位条件须明确清除。配置切换有离开确认。生产记录区分目标与首件，子流程失败后仍可定位已经保存的成果。
- 推广到列表、游戏接入、状态与本机工作台。用 Web 行为测试核对跨页操作和失败路径，用浏览器覆盖桌面、窄窗、键盘焦点与确认框。正式交付、计费和权限沿用各自的验收，不以页面截图替代。
