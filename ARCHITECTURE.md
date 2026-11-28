# 架构总览

本文是 ERP4 的骨架摘要：每节几行，规则与理由以所链接的 ADR 为准，本文不复写规则表。需求见[需求基线](docs/requirements.md)，文档体系与改动门槛见 [ADR-0002](docs/adr/0002-docs-and-decision-flow.md)，全部决定见 [ADR 索引](docs/adr/README.md)。

> 状态：草稿（2026-11-28），随 ADR 一并待用户确认。ERP4 是全新设计，不迁移 ERP3 代码；ERP3 与 Kiln 只作参考。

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

**自研登记**（新增先写 ADR）：Job 引擎薄层（DBOS 之上）、游戏 SDK 声明与装配校验、试玩器宿主协议、OpenAPI 规则检查测试、工作台的四个薄封装与自写部件白名单（[ADR-0032 §2](docs/adr/0032-page-paradigm-and-components.md)）。

## 3. 仓库结构与依赖

pnpm workspaces：`apps/server`（api、worker，`host/` 是组合根）、`apps/cli`（只经 HTTP）、`apps/web`、`packages/platform`、`packages/jobs`、`packages/sdk`、`packages/api-types`（由 `openapi.json` 生成，web 与 cli 共用）、`packages/testkit`、`modules/<模块>`、`games/<游戏>`、`migrations/`、`tooling/`。包边界由 `exports` 与 dependency-cruiser 强制，依赖规则表见 [ADR-0003](docs/adr/0003-repo-structure-and-dependencies.md)；游戏 `src/shared` 的全局限制见 [ADR-0028](docs/adr/0028-shared-rules-determinism.md)。

## 4. 模块与注册

- 模块地图、职责、依赖方向与**各模块表名**见 [ADR-0012](docs/adr/0012-module-map.md)：平台 `jobs`、`audit`，业务 `games`、`items`、`images`、`production`、`albums`、`schedules`、`play`、`trash`。模块之间只经 `contract/`，由 host 注入；跨模块只存 id。
- 注册：平台模块（含 `jobs`、`audit`）用 `defineModule`，游戏用 `defineGame`，host 显式列出；登记项（路由、Job 类型与队列、系统定时、错误码、引用检查器、回收站种类、配置检查器）与装配校验见 [ADR-0013](docs/adr/0013-layering-and-assembly.md)。

## 5. 前后端接口

- 合同只有一份：zod → OpenAPI 3.1 → `packages/api-types`，离线导出与漂移检测见 [ADR-0005](docs/adr/0005-api-contract.md)。
- 统一规则以 Zalando 为基准，偏差白名单与规则测试见 [ADR-0006](docs/adr/0006-api-guidelines.md)；列表与 `:search` 见 [ADR-0007](docs/adr/0007-list-query-count.md)；错误与状态码见 [ADR-0008](docs/adr/0008-errors-and-validation.md)；`ETag`、幂等与批量见 [ADR-0009](docs/adr/0009-concurrency-idempotency-batch.md)；动作与 `actions` 见 [ADR-0010](docs/adr/0010-actions-and-availability.md)；词的归属见 [ADR-0011](docs/adr/0011-words-and-registry-data.md)。
- 全部端点、共享类型、平台枚举与页面映射见 [ADR-0040](docs/adr/0040-api-inventory.md)。

## 6. Job 引擎

DBOS 管排队、恢复与步骤检查点；平台引擎管受理与防重、冻结执行依据、状态副本、超时、取消与重试、对账。`packages/jobs` 内只有一个 DBOS 定时，每分钟做对账、worker 心跳并调用 host 注入的 `schedules.scan`。见 [ADR-0014](docs/adr/0014-job-engine-core.md)（受理、状态、定时）、[ADR-0015](docs/adr/0015-job-tree-retry-cancel.md)（父子、批量、重试、取消）、[ADR-0017](docs/adr/0017-schedules.md)（定时生产）。

## 7. 业务与游戏

- 产品、属性、档位：[ADR-0023](docs/adr/0023-products-attributes-grades.md)；件与来源：[ADR-0024](docs/adr/0024-items-lineage-thumbnails.md)；产件、批量、偏好：[ADR-0025](docs/adr/0025-production-batch-preference.md)；册、自动分配、导出：[ADR-0026](docs/adr/0026-albums-allocation-export.md)；删除与回收站：[ADR-0020](docs/adr/0020-delete-and-trash.md)；生图与费用：[ADR-0019](docs/adr/0019-images-and-cost.md)；操作记录：[ADR-0021](docs/adr/0021-audit-log.md)。
- 游戏是只依赖 `@erp4/sdk` 的 TS 包，静态注册；曲线是分配算子与导出器的参数，不单独登记。见 [ADR-0027](docs/adr/0027-game-sdk.md)、[ADR-0028](docs/adr/0028-shared-rules-determinism.md)。
- 试玩器是独立 Vite 根，工作台用 sandbox iframe 嵌入；网关路由始终挂在本机监听，局域网监听可选。见 [ADR-0029](docs/adr/0029-players-and-play-gateway.md)。首批游戏见 [ADR-0030](docs/adr/0030-first-games.md)。

## 8. 数据

一个 PostgreSQL，每模块一个 schema，DBOS 系统表同库；Drizzle 查询构建器 + node-postgres；事务只在入口开（HTTP 处理、Job 步骤、启动任务），用例只接收 `Tx`；CLI 只经 HTTP，不开事务。原件按 SHA-256 内容寻址存对象存储，台账与回收见 [ADR-0018](docs/adr/0018-files-and-storage.md)；事务与迁移见 [ADR-0016](docs/adr/0016-data-and-transactions.md)。

## 9. 工作台前端

React 19 + antd 6，按 Ant Design Pro 范式用原生组件写：目录与数据层见 [ADR-0031](docs/adr/0031-frontend-architecture.md)；薄封装、自写部件白名单、四种页面模板与吸顶做法见 [ADR-0032](docs/adr/0032-page-paradigm-and-components.md)；表单见 [ADR-0033](docs/adr/0033-forms.md)；列表与抽屉交互见 [ADR-0034](docs/adr/0034-list-detail-drawer.md)；视觉与术语见 [ADR-0035](docs/adr/0035-visual-tags-terms.md)；导航与页面清单见 [ADR-0036](docs/adr/0036-navigation-and-pages.md)。

## 10. 质量与运行

配置、日志与系统状态见 [ADR-0022](docs/adr/0022-config-logging-observability.md)；测试六层见 [ADR-0037](docs/adr/0037-testing.md)；`./run.sh`、CLI 与种子见 [ADR-0038](docs/adr/0038-local-run-cli-seeds.md)；安全与费用见 [ADR-0039](docs/adr/0039-security-and-cost.md)。技术栈清单与准入见 [ADR-0004](docs/adr/0004-tech-stack.md)，版本以 `package.json` 与 `pnpm-lock.yaml` 为准。
