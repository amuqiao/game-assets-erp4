# ADR-0004：技术栈

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

全栈 TS（[ADR-0001](0001-positioning-and-paradigm.md)）；接口合同要从代码生成 OpenAPI 3.1（[ADR-0005](0005-api-contract.md)）；Job 引擎是 DBOS 薄封装（[ADR-0014](0014-job-engine-core.md)）。原则「组装优先，一类能力一个库」。版本于 2026-11-28 在 npm 核实。

## 决定

| 用途 | 选型 | 核实版本 | 理由 |
| --- | --- | --- | --- |
| 运行时 | Node.js LTS | — | — |
| 包管理 | pnpm workspaces（不上 Turborepo / Nx） | — | 包少，缓存收益有限 |
| HTTP | Fastify | 5.12.8 | 成熟、插件化、性能足够；ERP3 已验证 |
| 校验与 OpenAPI | zod 4 + fastify-zod-openapi + @fastify/swagger | zod 4.6.7、fastify-zod-openapi 5.7.0 | zod 4 生成 OpenAPI 3.1；路由 schema 即合同 |
| Job 引擎 | DBOS Transact（`@dbos-inc/dbos-sdk`） | 5.7.0 | 只依赖 PostgreSQL，队列 + 定时 + 断点续跑 |
| 数据库 | PostgreSQL（业务与 DBOS 同库）+ Drizzle ORM（只用查询构建器，node-postgres 驱动）+ drizzle-kit | — | 类型安全、schema 即代码、生成可审阅的 SQL 迁移；node-postgres 让事务能交给 DBOS 入队 |
| 对象存储 | `@aws-sdk/client-s3`，本机 MinIO | — | S3 协议通用 |
| CPU 线程池 | piscina | — | 珠车出关需要并行，ERP3 已验证 |
| 日志 | pino | — | 结构化、脱敏 |
| 前端 | React 19、antd 6、TanStack Router、TanStack Query | antd 6.7.2 | 用户裁定 antd 6；路由搜索参数类型化 |
| API 客户端 | openapi-typescript + openapi-fetch | 7.13.0 / 0.17.0 | 运行时最少，类型来自合同 |
| 参数表单 | @rjsf/antd（+ ajv 校验） | 6.11.1 | 成熟的 JSON Schema 表单，已支持 antd 6 |
| 条件构建器 | react-querybuilder + @react-querybuilder/antd | 8.29.0 | 成熟的条件构建器，antd 适配 peer `antd >=5.11.0`；先过 ADR-0033 的 spike，不过关则改用 antd `Form.List` 自写并从本表删除 |
| 表格列宽拖动 | react-resizable | 4.0.2 | antd 官方「可伸缩列」示例同款 |
| 列表虚拟化 | @tanstack/react-virtual（MIT） | 3.14.28 | 册编辑大册只渲染可见行；与 TanStack Router / Query 同一生态 |
| 二维码 | qrcode.react | 4.2.0 | 试玩扫码 |
| 试玩器 | Phaser 4 + Vite | phaser 4.2.1 | 游戏原型渲染；ERP3 珠车已用 4.2.1 |
| 定时计算 | croner | — | 带 IANA 时区的 cron 计算，DBOS 定时只负责每分钟触发 |
| 参数校验（前端） | @rjsf/validator-ajv8 | — | rjsf 标准校验器，只做即时提示 |
| 文件处理 | 确定性 ZIP、PNG 解码、二维码 | — | 珠车与导出必需；具体库在引入前验证时定，写回本表 |
| 质量 | TypeScript strict、Biome、dependency-cruiser、Vitest、Testcontainers、msw、Playwright（截图自查与少量布局检查，ADR-0037） | — | ERP3 已验证 |

**引入前验证**：fastify-zod-openapi 用最小样例核对 OpenAPI 3.1 输出（枚举、数组参数、可空、判别联合、自定义方法路径 `:publish`），不合格再评估 fastify-type-provider-zod 7.x 或 @hono/zod-openapi。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| Hono + @hono/zod-openapi | 边缘运行时优势用不上；Fastify 生态更全 |
| NestJS + @nestjs/swagger | 装饰器与模块体系和值声明注册重叠 |
| Kysely | 与 Drizzle 能力相近；Drizzle 另有 schema 与迁移生成 |
| hey-api / orval | 生成代码多，hey-api 不守 semver |
| openapi-react-query | 维护活跃度偏低，TanStack Query 钩子自写很薄 |

## 后果

- 新增运行时依赖、替换或大版本升级主要依赖，先改本 ADR 并经用户确认。
- 依赖锁精确版本并确认许可。

## 依据

- npm registry 查询（2026-11-28）；子 agent 行业调研报告（Zalando、ProTable 约定、TS 后端框架、Job 引擎对比）。
