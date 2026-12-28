# ADR-0003：仓库结构与依赖规则

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

ERP3 用 pnpm workspaces 的 `exports` 管模块边界，比路径别名硬、Node 可直接运行，这一条有效；但 dependency-cruiser 配置长到 416 行，还用来约束前端自研框架的写法（如「页面不得直接用 `Select` 做筛选」），把框架锁死了。ERP4 的依赖规则只守边界，不守写法。

## 决定

### 1. 布局

```text
apps/server     后端进程（api、worker）；host/ 是组合根
apps/cli        命令行
apps/web        工作台
packages/platform  通用底座
packages/jobs      Job 引擎
packages/sdk       游戏 SDK（./play 子路径给浏览器）
packages/api-types 由 openapi.json 生成的接口类型（web 与 cli 共用）
packages/testkit   测试环境
modules/<模块>     业务模块
games/<游戏>       游戏（src/shared、src/server、module.ts、player/）
migrations/        数据库迁移
tooling/           OpenAPI 导出与规则检查、依赖规则、脚手架
```

包名统一 `@erp4/<名>`；模块 `@erp4/mod-<名>`；游戏 `@erp4/game-<名>`。

### 2. 包边界

- 每个包在 `package.json` 的 `exports` 里只开放公开入口；没开放的文件别的包引用不到。
- 模块开放三个入口：`.`（`contract/`，纯声明）、`./module`（只给 host）、`./tables`（只给迁移）。
- 依赖关系唯一来源是 `package.json`；模块声明的依赖与 `package.json` 一致，由装配测试比对。
- 不成环。

### 3. 依赖规则（dependency-cruiser）

| 从 | 可以依赖 | 不可以 |
| --- | --- | --- |
| `apps/web` | `@erp4/api-types`、`@erp4/sdk/play` | 任何后端包、模块、游戏服务端代码 |
| `apps/server/host` | 全部模块 `./module`、`packages/*`、`games/*` 的 `module.ts` | — |
| `apps/cli` | `@erp4/api-types`；业务命令只经 HTTP 调用 api。本地 `png`、`audio` 工序分别依赖 SDK 对应子路径，脚手架与种子只用已登记的 `naming`、`seed` 窄入口（ADR-0038 §3–§4） | 模块与平台内部；未放行的 SDK 入口 |
| `packages/api-types` | 无（纯生成的类型） | 任何运行时代码 |
| 模块 | `packages/platform`、`packages/jobs` 公开入口、其他模块的 `.`（contract） | 其他模块内部文件与表 |
| 模块内 | `interface → application → domain`；`infrastructure` 实现 `application` 的端口；`domain` 只依赖本模块 contract | 反向 |
| `connOf(tx)` | 只有 `infrastructure/` 与 `packages/jobs` | 其他层 |
| 游戏 `module.ts`、`src/server/` | 只许 `@erp4/sdk`（含子路径，如 `@erp4/sdk/png`）、本游戏 `src/shared/`、Node 内置（`node:*`） | 平台包、模块、其他第三方包，含经本游戏 `package.json` 声明的包（如 `player/` 用的 phaser）：另加一条 `dependencyTypes: ["npm"]` 的禁止规则，`from` 为 `module.ts` 与 `src/server/`，`to` 排除 SDK；SDK 子路径（如 `@erp4/sdk/png`）在规则里按解析后的路径（`packages/sdk/src/...`）表达（agent 裁决，M4 审查；PNG 编解码经 `@erp4/sdk/png`；Node 内置照 AGENTS §3 第 10 条只禁于 `src/shared`） |
| 游戏 `src/server/tools/` | 同上（游戏 `module.ts`、`src/server/` 的规则） | 被本游戏 `module.ts`、`tools/` 自身与 `test/` 以外的代码引用（规则 `game-tools-leaf`）：工具是叶子，删掉工具文件不会让管线、Job、报告编译失败（ADR-0027 §8） |
| 游戏 `src/shared/` | 纯 TS | `node:*`、`src/server/`、任何平台包（含 `@erp4/sdk`）；全局限制见 ADR-0028 |
| 游戏工作台 `studios/<id>/src/` | 与试玩器相同，浏览器只读本游戏共享代码、自身页面和生成的 `@erp4/api-types` 类型。操作经现有 HTTP 合同，构建脚本留在浏览器目录之外 | 服务端、SDK、其他工作台及接口类型的值引用 |
| 游戏 `player/` | `@erp4/sdk/play`、本游戏 `src/shared/`、`phaser`；`@erp4/api-types` 只许类型引用（`import type`，网关接口属合同 ①，ADR-0041） | `src/server/`、平台、模块、工作台；`api-types` 的值引用 |
| `apps/web/src` 内 | 只有 `src/api/` 能引用 `openapi-fetch`；`pages/*` 互不引用；`components/` 不引用 `pages/`（ADR-0031） | — |

规则只写边界；不写代码风格类规则，风格交给 Biome 与评审。

### 4. 工程配置

TypeScript strict（含 `noUncheckedIndexedAccess`）、ESM、Biome 统一格式与 lint、精确版本锁定。

补充（M1 实施）：`packages/platform` 可仅类型引用 `@erp4/sdk`（装配与注册类型需要游戏声明的形状；SDK 不反向依赖平台）。

补充（M1 实施）：`packages/testkit` 依赖各平台包；平台包只以 devDependency 引用 testkit 写测试——这是唯一允许的「开发期互引」，运行时依赖图仍不成环。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 路径别名 + 单一 tsconfig | 边界软，靠自觉 |
| Nx / Turborepo 管边界 | 包少，额外工具收益小 |
| 前端放独立仓库 | 前端要消费生成的类型与 SDK 的试玩协议，同仓库最简单 |

## 后果

- 新增包要写 `exports`；越界引用在构建或 `pnpm verify` 时失败。
- 依赖规则保持短小，预计不超过 100 行。

## 依据

- ERP3 ADR-0007（workspaces 与 exports）、`.dependency-cruiser.cjs`（416 行的教训）。
- Kiln `ARCHITECTURE.md` §3（三个入口、import-linter 合同）。
