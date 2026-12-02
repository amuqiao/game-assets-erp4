# 测试规范

细节层：怎么写、放哪、怎么跑。分层与原则以 [ADR-0037](../adr/0037-testing.md) 为准。

## 放哪

| 层 | 位置 | 跑法 |
| --- | --- | --- |
| unit | `<包>/test/unit/*.test.ts` | `pnpm test`、`pnpm verify` |
| contract | `tooling/test/contract/`（OpenAPI 规则、0040 比对、漂移） | 同上 |
| http | `<包>/test/http/`（`fastify.inject`，用例换伪造实现） | 同上 |
| integration | `<包>/test/integration/`（Testcontainers：每次运行一个 PostgreSQL 与 MinIO，每个文件自建库与桶） | `pnpm verify:full`（需要 Docker） |
| e2e | `<包>/test/e2e/`（api + worker 真实进程，CLI 驱动） | `pnpm verify:full` |
| web | `apps/web/test/*.test.ts(x)`（jsdom + Testing Library + msw） | `pnpm test`、`pnpm verify` |
| 布局 | `apps/web/test/layout/*.spec.ts`（Playwright，Chromium） | `pnpm --filter @erp4/web test:layout`；`pnpm verify:full` |

## 怎么写

- 测行为不测实现；业务规则放 unit，不为它起数据库；仓储只在真实 PostgreSQL 上测。
- Job 引擎用 `packages/testkit` 的夹具 Job 类型，不依赖真实游戏。
- 游戏的 Job 在 unit 层经 `@erp4/sdk/testing` 的 `runJob` 跑（与引擎同形的进程内夹具），并写 `job-contract.test.ts` 接入测试（`describeJobContract`）；做法见 [新增游戏](new-game.md) 第 9 步。
- 时间用可注入时钟，等待用事件驱动断言，不按真实时间睡眠；不加 `skip`，不放宽断言或吞错。
- 外部 HTTP 一律 msw（工作台与 CLI 都是）。

## 工作台

- 整页测试用 `test/render.tsx` 的 `renderApp(url)`（内存路由 + 真实 providers），按用户可见文字与角色查找；网址状态从返回的 `router.state.location` 断言。
- 接口夹具写在 `test/fixtures.ts`，用 `satisfies` 对齐 `@erp4/api-types`；msw 处理器在 `test/msw.ts`，单个用例用 `server.use(...)` 覆盖（如 `problem(500, …)`）。未处理的请求直接报错。
- 平台枚举字典由 `test/dicts.test.ts` 对照 `openapi.json` 逐值覆盖；新增枚举要么进 `dicts/`，要么写进 `NOT_WORDED` 并给理由。
- jsdom 量不了布局：表头吸顶、无横向滚动、列宽拖动只在 Playwright 布局检查里测，它用同一份夹具在浏览器里拦截 `/api/`，不需要运行中的 api。保持 3–5 条，不扩成 UI 端到端测试。
- 截图只用于自查与样板确认，不作验收证据。

## 命令

`pnpm test`（watch）→ `pnpm test:affected`（一个改动完成时）→ `pnpm verify`（lint、类型、依赖规则、contract、unit、http、web）→ `pnpm verify:full`（再加 integration、e2e、布局检查；先暂存全部改动，输出写入 `var/verify-full-*.log`）。单层：`pnpm exec vitest run --project <层> [文件...]`（全部命令见[命令索引](commands.md)）。

几个测试运行同时占用本机时（并行 worktree），用 `TEST_WORKERS` 降低每次 vitest 的 worker 数（整数，或核数百分比如 `25%`；默认 `50%`），例如 `TEST_WORKERS=2 pnpm test:affected`。类型检查是增量的（`*.tsbuildinfo`，不入库），包间最多 6 个并发。
