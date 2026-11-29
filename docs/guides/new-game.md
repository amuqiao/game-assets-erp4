# 新增游戏

细节层：步骤与检查清单。规则与理由以 [ADR-0027](../adr/0027-game-sdk.md)（游戏 SDK）、[ADR-0028](../adr/0028-shared-rules-determinism.md)（两端共用规则与确定性）、[ADR-0023](../adr/0023-products-attributes-grades.md)（产品与属性）、[ADR-0030](../adr/0030-first-games.md)（首批游戏）为准。模板是 `games/example`。

## 步骤

1. **建包**：`pnpm erp4 dev new-game <游戏>` 复制 `games/example` 并改名（包名、id、错误前缀，Job 类型改到游戏 id 的命名空间，如 `space_cats.notes_write`，ADR-0038 §2），再按打印的步骤接入 host；手建时 `games/<游戏>/`，包名 `@erp4/game-<游戏>`，只依赖 `@erp4/sdk`，`exports` 只开 `./module`（参照 `games/example/package.json`）。
2. **目录**：

   | 位置 | 内容 | 限制 |
   | --- | --- | --- |
   | `module.ts` | `defineGame`：`id`、`title`、`errorPrefix`、产品、Job、错误码 | 只引用 `@erp4/sdk` 与本游戏代码 |
   | `src/shared/` | 两端共用的规则与算法 | 纯、确定：不用 `node:*`、`Math.random`、`Date.now` 等（Biome 与 tsconfig 拦截） |
   | `src/server/` | 只在服务端跑的步骤 | 碰不到数据库，经 `ctx` 用平台能力 |
   | `player/` | 试玩器（浏览器） | 只引用 `src/shared`、`@erp4/sdk/play`、`@erp4/api-types`（只许 `import type`） |

3. **声明**：产品（属性 `type`、约束、`key`、`title_attribute`、`appearance` 只取平台枚举）、Job（`params` / `result` 用 zod，件、档位、证据引用用 SDK 的 `itemRef` / `gradeRef` / `evidenceRef`，schema 里带 `x-ref`）、错误码（统一前缀）。游戏的中文词写在声明里（ADR-0011 §1），平台枚举的中文不在游戏里。参数都要有中文标题（`.meta({ title: "…" })`），枚举用 `choice({ CALM: "平静", BRIGHT: "明快" })` 而不是 `z.enum`，装配校验拦下缺标题的参数与没有中文的枚举值。
4. **装配**：在 `apps/server/host/index.ts` 的 `GAMES` 里加入；启动时装配校验一次列出全部问题（重名、缺类型、错误码无前缀、保留参数撞名）。
5. **合同**：`pnpm contract:export`；注册数据经 G1–G3 等接口自动出现在工作台「游戏接入」，前端不改代码。
6. **测试**：算法与 Job 步骤写 unit（`games/<游戏>/test/unit`）；完整产件、批量、册与导出写 integration harness（[测试规范](testing.md)）。
7. **种子**（可选）：经 CLI 提交免费 Job 或 `items:import` 生成开发数据（[ADR-0038](../adr/0038-local-run-cli-seeds.md) §3）。

## 检查

平台代码不得出现游戏特例（AGENTS §3 #13）；`pnpm verify` 拦下 `src/shared` 越界、`player/` 引用 `src/server`、游戏引用 `@erp4/sdk` 以外的包。
