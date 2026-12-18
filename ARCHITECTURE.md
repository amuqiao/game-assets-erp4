# 架构总览

本文是 ERP4 的骨架摘要：每节几行，规则与理由以所链接的 ADR 为准，本文不复写规则表。需求见[需求基线](docs/requirements.md)，文档体系与改动门槛见 [ADR-0002](docs/adr/0002-docs-and-decision-flow.md)，全部决定见 [ADR 索引](docs/adr/README.md)。

> 状态：已采纳（2026-11-29）；内容对齐 2026-12-10 的现状（M9 游戏工具、P-关卡页试玩器、bead-bus2 出画收口），进度以 [roadmap](docs/roadmap.md) 为准。ERP4 是全新设计，不迁移 ERP3 代码；ERP3 与 Kiln 只作参考。

## 1. 定位与边界

可接入多款游戏的**内容生产引擎 + 工作台**，服务个人开发者批量做游戏原型。主链路：新建生产（提交 Job）→ 生产记录 → 件进素材库 → 挑选 / 试玩 → 编进槽位册（手动或自动分配）→ 发布 → 导出。

三类参与者：平台后端给业务事实与规则；工作台前端负责全部展示；游戏只交声明与纯算法。单人本机、开发期无鉴权。见 [ADR-0001](docs/adr/0001-positioning-and-paradigm.md)、[ADR-0039](docs/adr/0039-security-and-cost.md)。

```mermaid
flowchart LR
    User[用户<br/>浏览器工作台] -->|HTTP / OpenAPI| ERP4[ERP4]
    Agent[AI 编码助手 / CLI] -->|同一套 HTTP 接口| ERP4
    Phone[手机<br/>局域网扫码] -->|只读试玩网关| ERP4
    ERP4 -->|生图| Providers[图像供应商]
    ERP4 --> PG[(PostgreSQL)]
    ERP4 --> S3[(对象存储<br/>MinIO / S3)]
```

### 1.1 全栈分层与五道合同（总纲，见 [ADR-0041](docs/adr/0041-fullstack-layers-and-contracts.md)）

```text
工作台前端 / CLI / 试玩器取数 ──①HTTP（OpenAPI，含 play-gateway）──▶ 后端接口层 ─┐
Job 执行（DBOS 步骤）、定时扫描（schedules.scan）── 同样在入口开事务 ─────────────┤
                                                                                 ▼
                              业务层（各模块用例）──②模块合同──▶ 其他模块
                                   │                    └ 仓储 ──[内部缝] 每模块自有 schema、单一 migrations/
                                   ③引擎合同（defineJob / ctx / submit）
                                   ▼
                              Job 引擎（被依赖的平台包）── 执行时经 GameContext 调用游戏函数
host 组合根 ──④游戏 SDK 合同：装配 defineGame → 冻结注册表──▶ 游戏包
试玩器（iframe）──⑤试玩协议（只有 postMessage）──▶ 工作台宿主
```

路由不写业务，用例不知道 HTTP，引擎不知道业务。前后端职责先过五条硬判据（全量 / 一致性、同一实现、文件字节、业务判定、只有服务端知道的值），任一满足归后端，否则归前端，灰区按 ADR-0041 §3 的表判定；新增接口须过 ADR-0041 §4 的四条准入（含「加参数 → 降级界面 → 新增」三步顺序），并由 §5 的规则测试（ADR-0040 与 OpenAPI 双向比对、响应字段名黑名单）守住。

## 2. 架构范式

全栈 TypeScript、模块化单体（api 与 worker 两个进程共用代码，工作台独立）、合同先行于实现（合同即由 zod 生成的 OpenAPI，ADR-0041 §1）、按限界上下文切模块、模块内分层按需创建、值声明 + 工厂函数注册（Pure DI，两段装配）、组装优先。不采用微服务、事件溯源、DI 容器、运行时目录旁路、前端运行时页面引擎、自定义查询语言。见 [ADR-0001](docs/adr/0001-positioning-and-paradigm.md)、[ADR-0013](docs/adr/0013-layering-and-assembly.md)。

**自研登记**（新增先写 ADR）：Job 引擎薄层（DBOS 之上）、游戏 SDK 声明与装配校验（含登记表：工艺与尺子的单一机制，准入门槛见 [ADR-0027 §9–§10](docs/adr/0027-game-sdk.md)）、试玩器宿主协议、OpenAPI 规则检查测试、工作台的四个薄封装与自写部件白名单（[ADR-0032 §2](docs/adr/0032-page-paradigm-and-components.md)）；M5 起另有定时扫描与判定表、操作记录差异整形、回收站归并分页与同批排序、操作记录导出流、全平台锁序（考察过的库与放弃理由见 [ADR-0004](docs/adr/0004-tech-stack.md)「M5 依赖」）；图文匹配的像素画预处理（[ADR-0019 §16](docs/adr/0019-images-and-cost.md)）。游戏自己的算法（如 bead-bus2 的求解器与画作管线）不在此登记，自研说明写在该游戏的游戏内 ADR。

## 3. 仓库结构与依赖

pnpm workspaces：`apps/server`（api、worker，`host/` 是组合根）、`apps/cli`（只经 HTTP；`dev new-game` 是唯一改仓库文件的命令）、`apps/web`、`packages/platform`、`packages/jobs`、`packages/sdk`、`packages/api-types`（由 `openapi.json` 生成，web 与 cli 共用）、`packages/testkit`、`modules/<模块>`、`games/<游戏>`、`migrations/`、`tooling/`。`tooling/` 放质量与生成脚本（合同导出、试玩器构建、验收会话、`pnpm drill:game`）。包边界由 `exports` 与 dependency-cruiser 强制，依赖规则表见 [ADR-0003](docs/adr/0003-repo-structure-and-dependencies.md)；游戏 `src/shared` 的全局限制见 [ADR-0028](docs/adr/0028-shared-rules-determinism.md)。

## 4. 模块与注册

模块地图、职责、依赖方向与**各模块表名**以 [ADR-0012](docs/adr/0012-module-map.md) 为准；模块之间只经 `contract/`，由 host 注入；跨模块只存 id。

| 模块 | 职责（一句话） | 依赖（`package.json`，不计 `platform`、`sdk`） |
| --- | --- | --- |
| 平台 `jobs`（`packages/jobs`） | Job 引擎、`/jobs` 接口、唯一的 DBOS 定时 | — |
| 平台操作记录（`packages/platform`） | `audit.records` 的写入端口 `audit.record`、表与查询函数 | — |
| `games` | 游戏注册的只读投影、产品登记与已生效声明、变更计划与冻结、游戏工具的列出与调用（G10 / G11） | `jobs` |
| `items` | 件、原件、来源、档位阶梯与判档、件删除与回收站种类、模型的渲染记录和共享预设、[按需导出](docs/adr/0047-on-demand-export.md) | `games`、`jobs`、`images`（导入件读证据） |
| `images` | 生图子 Job、证据、供应商设置、只买一次 | `jobs` |
| `audio`（未实现，M11） | 音频生成子 Job、证据、供应商设置、只买一次；与 `images` 平行（[ADR-0042](docs/adr/0042-content-products-and-delivery-albums.md) §7） | `jobs`；被 `production`、`items` 依赖 |
| `texts` | 文本生成子 Job（结构化输出，首版不计费）、供应商与每游戏文本模型设置（ADR-0019 §8–§15） | `jobs`；OpenAI 客户端构造与 `images` 共用 `@erp4/platform/openai` |
| `production` | 产件、批量、选交、偏好排名的执行侧，可选[隔离的 Blender 建模与单帧渲染](tooling/blender/README.md)（固定 Python 入口） | `items`、`images`、`jobs` |
| `albums` | 册、格、自动分配、导出、册的回收站种类 | `items`、`games`、`jobs` |
| `play` | 试玩分享、只读网关、试玩器托管 | `items`、`games` |
| `schedules` | 定时生产（用户定时与系统定时同一张表）、每分钟扫描 | `jobs`、`items`、`games` |
| `products` | 产品生命周期的编排：计划查询、确认与重校、`products.apply` Job（不合规的件进回收站，改名与删除迁移或清理件、档位、册位、定时的引用）、变更历史（G12–G15，[ADR-0043](docs/adr/0043-product-lifecycle.md)）；无表 | `games`、`items`、`albums`、`schedules`、`jobs`（上层编排，同 `production`、`trash` 的位置，不被别的模块依赖） |
| `trash` | 回收站统一视图，恢复与清除委托登记的种类 | 只经平台注册表读种类，不依赖 `items`、`albums` |
| `audit`（`modules/audit`） | 操作记录接口（U1–U4）、保留期设置 `audit.settings` 与清理 Job | `jobs`；读写记录只经平台端口与查询函数 |

- **操作记录分两处**：所有模块的写用例都要调写入端口，所以 `audit.records` 的表、端口与查询留在底座 `packages/platform`；保留期清理是 Job 类型，而底座不能依赖 `@erp4/jobs`，所以接口、设置与清理 Job 放在 `modules/audit`（ADR-0012 §1）。
- **注册**：平台模块（含 `jobs`、`audit`）用 `defineModule`，游戏用 `defineGame`，host 显式列出；登记项（路由、Job 类型与队列、系统定时、错误码、引用检查器、回收站种类、配置检查器）与两段装配、装配校验见 [ADR-0013](docs/adr/0013-layering-and-assembly.md)。游戏声明里可带**工具**（同步纯函数，对齐 MCP 工具规范）：`games` 模块经 G10 列出、G11 调用，CLI 用 `erp4 api`，agent 用 `erp4 mcp`；增删工具只动游戏里一个文件和 `TOOLS` 一行，合同与 CLI 不变，见 [ADR-0027](docs/adr/0027-game-sdk.md) §8。游戏声明里还可带**登记表**（`registries`）：游戏的工艺（可按名选用的做法）与尺子（读数带身份的量法）按「表（`kind`）→ 项（`key`）」两层登记，身份 `kind/key@版本`，由 `defineRegistry` 造，项即可调用函数、每次调用校验交付；工序与其余公共方法是普通函数；平台只校验、列出，按名选用由游戏的 Job 骨架进行，何时登记、何时退回普通函数见 ADR-0027 §9、§10。
- **平台注册表（装配前建、冻结后可调用）**：`references.holders`（汇总全部引用检查器）、回收站种类表（`trash` 读）、配置检查器汇总（Y2）、引擎扫描器四项，在 `assembleHost` 内先建、经 `ctx.platform` 交给模块，第二段装配结束后与 `engine.freeze` 同处冻结；冻结前调用直接抛错，所以 `build` 只能持有、不能调用。这是「模块之间禁止延迟取服务」的唯一例外（ADR-0013 §2）。
- `schedules.scan` 由 host 经引擎 `register({ scanners })` 交给 `jobs` 的每分钟定时，不构成 `jobs` → `schedules` 的包依赖。

## 5. 前后端接口

- 合同只有一份：zod → OpenAPI 3.1 → `packages/api-types`，离线导出与漂移检测见 [ADR-0005](docs/adr/0005-api-contract.md)。
- 统一规则以 Zalando 为基准，偏差白名单与规则测试见 [ADR-0006](docs/adr/0006-api-guidelines.md)；列表与 `:search` 见 [ADR-0007](docs/adr/0007-list-query-count.md)；错误与状态码见 [ADR-0008](docs/adr/0008-errors-and-validation.md)；`ETag`、幂等与批量见 [ADR-0009](docs/adr/0009-concurrency-idempotency-batch.md)；动作与 `actions` 见 [ADR-0010](docs/adr/0010-actions-and-availability.md)；词的归属见 [ADR-0011](docs/adr/0011-words-and-registry-data.md)。
- 全部端点、共享类型、平台枚举与页面映射见 [ADR-0040](docs/adr/0040-api-inventory.md)。

## 6. Job 引擎

DBOS 管排队、恢复与步骤检查点；平台引擎管受理与防重、冻结执行依据、状态副本、超时、取消与重试、对账。平台队列有编排用的 `jobs.orchestration`、叶子默认的 `jobs.default`、CPU 队列 `jobs.compute` 与 `jobs.compute_orchestration`：前者并发等于线程池线程数 `compute_threads`，只收调用 `ctx.compute` 的叶子（装配拒绝编排类型），后者给编排大量计算子 Job 的编排；截止从开跑起算，排队不计；游戏 Job 的 `queue` 只能取 SDK 封闭枚举 `GAME_QUEUES`（`jobs.compute`、`jobs.compute_orchestration`），不写时按执行形态取默认队列（ADR-0015 §3、ADR-0027）。`packages/jobs` 内只有一个 DBOS 定时，每分钟做对账、worker 心跳并调用 host 注入的 `schedules.scan`。用户定时不用 DBOS 动态定时，自有表 + croner + 这一个 tick（理由见 ADR-0017 备选方案）。系统定时（原件回收、证据过期、Job 临时文件、操作记录保留期）由模块与游戏静态声明，api 启动时同步进 `schedules` 表，到期同样经这个 tick 提交 `INTERNAL` 维护 Job。见 [ADR-0014](docs/adr/0014-job-engine-core.md)（受理、状态、定时）、[ADR-0015](docs/adr/0015-job-tree-retry-cancel.md)（父子、批量、重试、取消）、[ADR-0017](docs/adr/0017-schedules.md)（定时生产）。

## 7. 业务与游戏

- 产品、属性、档位：[ADR-0023](docs/adr/0023-products-attributes-grades.md)；件与来源：[ADR-0024](docs/adr/0024-items-lineage-thumbnails.md)；产件、批量、偏好：[ADR-0025](docs/adr/0025-production-batch-preference.md)；册、自动分配、导出：[ADR-0026](docs/adr/0026-albums-allocation-export.md)；删除与回收站：[ADR-0020](docs/adr/0020-delete-and-trash.md)；生图、文本生成与费用：[ADR-0019](docs/adr/0019-images-and-cost.md)；操作记录：[ADR-0021](docs/adr/0021-audit-log.md)。
- 内容产品与交付包：画风、皮肤图、界面图、音效、音乐、宣发图等都是游戏平铺声明的产品，平台只加通用能力（参考输入、服务端量属性、可导入产品）；**一本册 = 一个交付包 = 一次导出 = 游戏里一个同步单位**，建册时固定交付导出器，册位由游戏仓库导出的槽位清单维护。见 [ADR-0042](docs/adr/0042-content-products-and-delivery-albums.md)（M11）。
- 游戏是只依赖 `@erp4/sdk` 的 TS 包，静态注册；曲线是分配算子与导出器的参数，不单独登记。见 [ADR-0027](docs/adr/0027-game-sdk.md)、[ADR-0028](docs/adr/0028-shared-rules-determinism.md)。
- 游戏接入合同（M6-3）：装配校验游戏 Job 的参数与结果 schema 里每个对象都是 strict；`@erp4/sdk/testing` 提供与引擎同形的 `runJob` 夹具与 Job 接入测试 `describeJobContract`；交付清单分必备、有则必须、可选。`pnpm drill:game` 用脚手架建临时游戏并接入验证，证明这条路一直通（M6-4）。见 [ADR-0027](docs/adr/0027-game-sdk.md) §6、§7，步骤见[新增游戏指南](docs/guides/new-game.md)。
- 试玩器是独立 Vite 根，工作台用 sandbox iframe 嵌入；网关路由始终挂在本机监听，局域网监听可选。见 [ADR-0029](docs/adr/0029-players-and-play-gateway.md)。
- 已接入的游戏（host `GAMES`，首批见 [ADR-0030](docs/adr/0030-first-games.md)）：

  | 游戏 | 定位 |
  | --- | --- |
  | `example` | 夹具与 `erp4 dev new-game` 的模板 |
  | `card-lab` | 卡牌实验：产件、批量、册与导出 |
  | `bead-bus2`（珠车 2） | 正式游戏：设计包 D2 规则、真实生图画作、编排出关（编排根 + `jobs.compute` 上的搜索与精测子 Job）；Job 类型在 `bead_bus2.*` 命名空间 |

- 游戏内 ADR：游戏自己的设计决定写在 `games/<游戏>/docs/adr/`，编号游戏内独立（如 bead-bus2 的 B2-0001–0018），不得改平台合同，冲突以平台 ADR 为准（[ADR-0002](docs/adr/0002-docs-and-decision-flow.md) §1）。

## 8. 数据

一个 PostgreSQL，每模块一个 schema，DBOS 系统表同库；Drizzle 查询构建器 + node-postgres；事务只在入口开（HTTP 处理、Job 步骤、启动任务、定时扫描），用例只接收 `Tx`；CLI 只经 HTTP，不开事务。全平台锁序统一为 **阶梯行 → 件 → 册行 → 格**：删除、回收站批量与清空先按此序一次锁全再逐项（每项一个保存点），建件与保存阶梯同样先阶梯后件（[ADR-0020](docs/adr/0020-delete-and-trash.md) §3、[ADR-0023](docs/adr/0023-products-attributes-grades.md) §4、[ADR-0026](docs/adr/0026-albums-allocation-export.md) §2）；Job 树另按「根 → 后代」加锁，批量先按 id 锁各树的根（[ADR-0015](docs/adr/0015-job-tree-retry-cancel.md) §6）。原件按 SHA-256 内容寻址存对象存储，台账与回收见 [ADR-0018](docs/adr/0018-files-and-storage.md)；事务与迁移见 [ADR-0016](docs/adr/0016-data-and-transactions.md)。

## 9. 工作台前端

React 19 + antd 6，按 Ant Design Pro 范式用原生组件写：目录与数据层见 [ADR-0031](docs/adr/0031-frontend-architecture.md)；薄封装、自写部件白名单、四种页面模板与吸顶做法见 [ADR-0032](docs/adr/0032-page-paradigm-and-components.md)；表单见 [ADR-0033](docs/adr/0033-forms.md)；列表与抽屉交互见 [ADR-0034](docs/adr/0034-list-detail-drawer.md)；视觉与术语见 [ADR-0035](docs/adr/0035-visual-tags-terms.md)；导航与页面清单见 [ADR-0036](docs/adr/0036-navigation-and-pages.md)。

## 10. 质量与运行

配置、日志与系统状态见 [ADR-0022](docs/adr/0022-config-logging-observability.md)；安全与费用见 [ADR-0039](docs/adr/0039-security-and-cost.md)。

- **入口三层**：`./run.sh` 管本机环境的生命周期，`pnpm` 管质量与生成，`erp4` CLI 管业务与诊断（只经 HTTP）；退出码 0 / 1 / 2。全部命令只在[命令索引](docs/guides/commands.md)一处列出，`tooling/test/unit/commands-index.test.ts` 比对索引与实际来源。见 [ADR-0038](docs/adr/0038-local-run-cli-seeds.md)。
- **测试六层与验收证明**：unit、contract、http、web 为快层（`pnpm verify`），integration、e2e 需 Docker（`pnpm verify:full`），perf 单列为 `pnpm perf`；`verify:full` 与 `pnpm perf` 在暂存树上执行并写证明 `var/verify/<种类>-<树哈希>-<时间>.json`（各层数字、最慢用例、耗时预算超出）。规范与强制手段见 [ADR-0037](docs/adr/0037-testing.md)、[测试规范](docs/guides/testing.md)。
- **游戏接入演练**：`pnpm drill:game`，见 §7。

技术栈清单与准入见 [ADR-0004](docs/adr/0004-tech-stack.md)，版本以 `package.json` 与 `pnpm-lock.yaml` 为准。
