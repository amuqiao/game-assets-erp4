# 测试规范

细节层：怎么写、放哪、怎么跑、证明怎么读。分层与原则以 [ADR-0037](../adr/0037-testing.md) 为准；命令全表见[命令索引](commands.md)。

## 放哪

目录即层：Vitest 按 `test/<层>/` 收集，层名就是 project 名。层清单与软预算只有一个出处 `tooling/test-layers.ts`。

| 层 | 位置 | 测什么 | 单例硬上限 | 跑法 |
| --- | --- | --- | --- | --- |
| unit | `<包>/test/unit/*.test.ts` | domain 规则、用例（伪造端口）、游戏算法与接入合格测试（注入小参数）、前端纯函数、工具脚本 | 5 秒 | `pnpm test`、`pnpm verify` |
| contract | `tooling/test/contract/` | OpenAPI 规则、0040 比对、漂移、字典覆盖 | 30 秒 | 同上 |
| http | `<包>/test/http/`（`fastify.inject`，用例换伪造实现） | 路由、校验、错误形状 | 5 秒 | 同上 |
| web | `apps/web/test/*.test.ts(x)`（jsdom + Testing Library + msw） | 用户可见行为 | 5 秒 | 同上 |
| integration | `<包>/test/integration/`（Testcontainers：每次运行一个 PostgreSQL 与 MinIO，每个文件自建库与桶） | SQL、约束、事务、并发竞态、DBOS、游戏 harness、需要 `vite build` 的试玩器体积 | 60 秒 | `pnpm verify:full`（需要 Docker） |
| e2e | `<包>/test/e2e/`（api + worker 真实进程，经 HTTP 驱动，与 CLI 同一合同） | 主链路接通 | 120 秒 | `pnpm verify:full` |
| 布局 | `apps/web/test/layout/*.spec.ts`（Playwright，Chromium） | jsdom 测不了的布局：吸顶、横向滚动、列宽 | Playwright 默认 | `pnpm --filter @erp4/web test:layout`；`pnpm verify:full` |
| perf | `<包>/test/perf/`（逐文件串行，独占机器） | 性能门槛（ADR-0023、B2-0014） | 600 秒（只防挂死，耗时目标由门槛断言表达） | `pnpm perf`（需要 Docker） |

放错层的信号：unit 里出现 `vite build`、起容器、真实等待；integration 里在测纯业务规则。要更长的超时说明放错了层或输入太大，换层或注入小参数，而不是放宽超时。

游戏编排 Job 的 unit 用例只想验证提交给子 Job 的请求（提示词、参数）时，让昂贵的子 Job 失败，用 `games/pixel-bus/test/unit/support/jobs.ts` 的 `settleOrchestrated`：失败时也返回已提交的子 Job，Job 在还原与评估之前结束；要落件的用例用最小的合法尺寸与放大倍数，整图尺寸的落件、重放、逐字节一致放 integration（pixel-bus 见 `test/integration/pixel-openai-full-size.test.ts`）。

## 怎么写

- 单条可单跑，整组可乱序。只读夹具可复用，连续写入再读取的同一个场景在一个用例内通过具名函数传递结果。修复顺序依赖时先用 `-t` 单跑，再用 `--sequence.shuffle` 验证。
- 只保留现行合同的断言。未知字段用通用非法键测试，已经退出的功能不单列回归。多候选、异常分支由低层覆盖，端到端只保留贯通真实进程的最小场景。
- 测行为不测实现；业务规则放 unit，不为它起数据库；仓储只在真实 PostgreSQL 上测，不写内存实现。
- Job 引擎用 `packages/testkit` 的夹具 Job 类型，不依赖真实游戏。
- 游戏的 Job 在 unit 层经 `@erp4/sdk/testing` 的 `runJob` 跑（与引擎同形的进程内夹具），并写 `job-contract.test.ts` 接入测试（`describeJobContract`）。由父用例代测的内部子任务填入 `coversChildren`，夹具逐项核对实际执行记录。做法见[新增游戏](new-game.md)第 9 步。
- 时间用可注入时钟，等待用事件驱动断言，不按真实时间睡眠；不加 `skip` / `only`，不放宽断言或吞错。
- 外部 HTTP 一律 msw（工作台、CLI、供应商测试都是；`onUnhandledFrame: "error"`，未处理的请求直接失败）。
- 测行为与不变量，不断言可调的默认值（超参数、预算、区间、局数）；需要固定参数的测试自己注入。例：`pipeline-golden`（pixel-bus integration 层）的出关用例用小画作与小上限，单例 5 秒内跑完，期望摘要按组件版本为键。
- 竞态用 integration 用例锁住，不靠散文（受理与删件、册放置与删件、建件与保存阶梯、原件回收与建件）。
- 不配置失败重试（`retry`）：偶发失败是缺陷，先单跑确认再找根因；负载导致的超时说明用例太重或放错层。
- 超时放宽的唯一例外：integration、e2e 可以按用例放宽（游戏 harness 真实出关要几分钟），必须在紧邻处写中文注释说明理由，评审把关。unit、http、contract、web 不许放宽（见下表）。
- perf 用例既断言门槛，也用 `console.info` 打印实测值（p50、p95、毫秒），交付说明引用。

## 工作台

- 整页测试用 `test/render.tsx` 的 `renderApp(url)`（内存路由 + 真实 providers），按用户可见文字与角色查找；网址状态从返回的 `router.state.location` 断言。
- 接口夹具写在 `test/fixtures.ts`，用 `satisfies` 对齐 `@erp4/api-types`；msw 处理器在 `test/msw.ts`，单个用例用 `server.use(...)` 覆盖（如 `problem(500, …)`）。未处理的请求在用例结束后统一核对，即使请求错误被 React Query 捕获也会失败。预计的 4xx、5xx 要显式提供处理器。
- 平台枚举字典由 `test/dicts.test.ts` 对照 `openapi.json` 逐值覆盖；新增枚举要么进 `dicts/`，要么写进 `NOT_WORDED` 并给理由。
- jsdom 量不了布局：表头吸顶、无横向滚动、列宽拖动只在 Playwright 布局检查里测，它用同一份夹具在浏览器里拦截 `/api/`，不需要运行中的 api。保持少量（当前 35 条，只覆盖布局），不扩成 UI 端到端测试。
- 截图只用于自查与样板确认，不作验收证据。

## 命令

| 命令 | 跑什么 | 什么时候 |
| --- | --- | --- |
| `pnpm test` | unit、http、contract、web（watch） | 写代码时 |
| `pnpm test:affected` | 同上，只跑与改动相关的 | 一个改动完成时；子 agent 只跑它 |
| `pnpm verify` | lint、类型、依赖规则 + 上述四层 | 提交前（lefthook 跑其中的相关部分） |
| `pnpm verify:full` | 同样的检查 + 试玩器构建 + integration + e2e + 布局检查，写验收证明 | 里程碑收口、合入 main 前 |
| `pnpm perf` | perf 层，写证明 | 改动求解器、出关链路、重判时交付前；里程碑涉及性能目标时 |

- 单层或单文件：`pnpm exec vitest run --project <层> [文件]...`。
- 几个测试运行同时占用本机（并行 worktree）时，用 `TEST_WORKERS` 降低每次 vitest 的 worker 数（整数，或核数百分比如 `25%`；默认 `50%`），例如 `TEST_WORKERS=2 pnpm test:affected`；类型检查是增量的（`*.tsbuildinfo`，不入库），包间最多 6 个并发。
- 不要同时跑多个重型运行：`verify:full`、`pnpm perf`、并行 worktree 的 integration 互相抢 CPU 与 Docker，数值失真、偶发超时。perf 尤其要独占机器：`pnpm perf` 起容器前等 1 分钟负载降到 3 以下（最多 300 秒，超时退出 1），按 CPU 秒判门槛的用例开跑前同样等待（B2-0014 §4）；`verify:full` 开跑前等负载降到 4 以下（最多 10 分钟，ADR-0037 §4）。
- 普通改动不跑 `verify:full`：`pnpm test:affected`，加上改动所涉 integration / e2e 文件单跑；`verify:full` 留给里程碑收口与合入 main。

## 验收证明

`pnpm verify:full` 与 `pnpm perf` 都要求工作树已全部暂存（`git add`），运行期间不改工作树；输出写 `var/verify-<full|perf>-<时间>.log`，结束时（通过、失败、异常、Ctrl-C 都写）写证明 `var/verify/<full|perf>-<树哈希>-<时间>.json` 并在终端打印摘要。`var/` 不入库，日志与证明成对保留最近 20 次。

**怎么读**（字段含义）：

| 字段 | 含义 |
| --- | --- |
| `tree` | 被校验的暂存树。复核：等于 `git rev-parse HEAD^{tree}`（提交即暂存树）；不等说明提交的不是验过的树 |
| `verdict` | `passed` 或 `failed`；任一步骤失败、未执行、被中断、树变了都是 `failed` |
| `tree_changed` | 运行期间树变了。为真时失败也不可信，重跑 |
| `steps[]` | 每步的命令、`exit_code`、`duration_ms`；失败后没执行的步骤是 `status: "not-run"`；退出 0 却没有 reporter 数据的步骤记失败并带 `note` |
| `layers.<层>` | 文件数、用例数、通过、失败、跳过、`duration_ms`（用例耗时合计，CPU 累计而非墙钟，同一次调用里各层并发）；步骤没跑到记 `"missing"` |
| `layout` | 布局检查的用例数、失败数、耗时；没跑到记 `"missing"` |
| `worker_limit` | 当次 Vitest 并发上限。比较耗时时尽量固定同一台机器和同一并发数 |
| `slowest_tests` / `file_timings` | 最慢的 10 个用例与按耗时降序排列的全部文件。按 `layer` 筛选可单看快层。文件耗时含环境、收集与钩子开销，整轮耗时看 `duration_ms` |
| `over_soft_budget` | 超出软预算（unit、http、web 1 秒，contract 10 秒，integration 20 秒，e2e 60 秒）的用例；超出不失败 |

交付说明与提交信息的「验证：」引用证明里的数字与树哈希，不手抄日志。里程碑收口时看 `over_soft_budget`：处理（拆分、注入小参数、换层），或登记进 roadmap 待议并写触发条件。不为总耗时设门禁，也不用 Vitest 的 `slowTestThreshold`（它只能全局设一个值）。

数据来源：Vitest 两次调用（快层、重层）各带一个最小 reporter（`tooling/verify/vitest-reporter.ts`，官方 Reporter API），写出每层与每个用例、文件的耗时；Playwright 用官方 `json` reporter。合成与摘要在 `tooling/verify/proof.ts`。

## 规则与强制手段

| 规则 | 强制手段 |
| --- | --- |
| 不加 `skip` / `only` | Biome `noSkippedTests`、`noFocusedTests`（error） |
| 用例放对层 | 目录即层（`test/<层>/`）；Vitest 按目录收集 |
| 单例不超时 | 各层 `testTimeout`；perf 600 秒只防挂死 |
| 快层不许放宽超时 | Biome grit 插件 `tooling/biome/fast-layer-timeouts.grit`，拦截 unit、http、contract、web 测试目录里 `test` / `it` / `describe` / 各钩子的 `{ timeout }` 选项与数字型末位参数，选项位置写成变量或属性（`const SLOW = { timeout: 60_000 }; describe("x", SLOW, fn)`）同样拦截；插件有夹具测试（`tooling/test/unit/fast-layer-timeouts.test.ts`） |
| integration、e2e 放宽须有理由 | 评审（紧邻中文注释） |
| 外部 HTTP 一律 msw | msw `onUnhandledFrame: "error"` + 评审 |
| 游戏 `src/shared` 确定性 | Biome 插件与 `noRestrictedGlobals`（ADR-0028） |
| 层列表口径一致 | `tooling/test-layers.ts` 是唯一出处；`commands-index.test.ts` 比对 `test`、`test:affected`、`verify` 脚本与 lefthook 里的 `--project` 列表 |
| 提交前相关测试通过 | lefthook pre-commit（Biome、类型、相关测试；相关测试分两步顺序跑：先 unit、http、contract，再 web，避免 CPU 重的用例挤占 jsdom 的 `findBy` 等待窗口） |
| 收口全部通过且可复核 | `verify:full` 的暂存树校验与证明 |
| 测行为不测实现、不断言默认值、不放宽断言 | 评审 |
