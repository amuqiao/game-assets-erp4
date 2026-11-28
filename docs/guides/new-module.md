# 新增模块

细节层：步骤与检查清单。规则与理由以 [ADR-0012](../adr/0012-module-map.md)（模块地图）、[ADR-0013](../adr/0013-layering-and-assembly.md)（分层与两段装配）、[ADR-0016](../adr/0016-data-and-transactions.md)（数据与事务）、[ADR-0041](../adr/0041-fullstack-layers-and-contracts.md)（全栈分层与接口准入）为准；新增或删除模块属于架构改动，先按 [ADR-0002](../adr/0002-docs-and-decision-flow.md) §3 改 ADR-0012 并经用户确认。

## 步骤

1. **定边界**：在 ADR-0012 写明模块拥有的表、对外服务、依赖方向（不成环）。
2. **建包** `modules/<模块>/`，包名 `@erp4/mod-<模块>`，`exports` 只开三个入口（参照 `modules/games/package.json`）：

   | 入口 | 内容 | 谁能用 |
   | --- | --- | --- |
   | `.` → `index.ts` | 重导出 `contract/`（服务接口与类型，纯声明） | host、其他模块 |
   | `./module` → `module.ts` | `defineModule`（`depends` 与 `package.json` 依赖一致） | 只有 `apps/server/host` |
   | `./tables` → `tables.ts` | 本模块 schema 的 Drizzle 表 | 只有 `migrations/` |

3. **按层放代码**（AGENTS §2）：`domain/` 纯规则 → `application/` 用例（一个写操作一个文件，接收 `Tx`）、查询、端口 → `infrastructure/` 仓储与 SQL（唯一能用 `connOf(tx)` 的层）→ `interface/` 路由（zod schema）、Job 类型、系统定时。
4. **接口**：先在 [ADR-0040](../adr/0040-api-inventory.md) 登记端点（过 ADR-0041 §4 准入）并经用户确认，再写路由；`pnpm contract:export` 重新生成 `openapi.json` 与 `@erp4/api-types`，规范见 [ADR-0006](../adr/0006-api-guidelines.md)、错误见 [ADR-0008](../adr/0008-errors-and-validation.md)。
5. **装配**：在 `apps/server/host/index.ts` 的 `MODULES` 里加一行 `hostModule(<模块>Module, "@erp4/mod-<模块>/module")`。
6. **迁移**：`pnpm db:generate` 生成 SQL（`migrations/drizzle.config.ts` 已收 `modules/*/tables.ts`），审阅后提交。
7. **测试**：按[测试规范](testing.md)放层——规则 unit，路由 http，SQL 与约束 integration。
8. **文档**：模块 `README.md`（入口、接口、表、测试，参照 `modules/games/README.md`），ARCHITECTURE 的模块地图同步。

## 检查

`pnpm verify` 会拦下：跨模块引用内部文件、分层反向、在 `infrastructure/` 以外用 `connOf`、`package.json` 未声明的依赖（dependency-cruiser）；OpenAPI 规则与 0040 双向比对（contract 层）。
