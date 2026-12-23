# ADR-0037：测试策略与验收证明

- 状态：已采纳（2026-11-29，用户「按建议」）；2026-12-03 按 M6-2「测试规范与验收证明」改写（perf 移出 `verify:full`、验收证明、耗时预算、规则与强制手段对照）
- 日期：2026-11-28

## 背景

ERP3 测试规模大（单元 + http + tooling + board 1300 余例，integration + e2e 500 余例），工具链（Vitest、Testcontainers、msw、testkit）有效；但前端页面层大测试随界面改版反复重写。Kiln：分层清楚、只在边界用替身、引擎只用夹具 Job 类型测；`verify-full` 留下证明（树哈希、各层数字、最慢用例），性能与压测不进 `verify-full`。项目规则：测行为不测实现；外部 HTTP 一律 msw；不按真实时间等待；不加 skip；不放宽断言。

M6 收口前的实测问题（2026-12-02，P2 收口）：perf 层 pixel-bus 快测五个尺寸都超门槛，main 与分支同值，`verify:full` 因此每次必失败，「全部通过才提交」形同虚设；`verify:full` 只留一份原始日志，交付说明里的「unit 179 文件 1851 用例」要人工从日志里抄；没有人知道哪些用例在变慢（负载高时 unit 偶发超过 5 秒才暴露）；testing 指南引用了不存在的 `./run.sh test`。用户裁定（2026-12-03）：perf 移出 `verify:full`。

## 决定

### 1. 分层

| 层 | 测什么 | 环境 | 耗时上限（单例，硬） |
| --- | --- | --- | --- |
| unit | domain 规则、用例（伪造端口）、游戏算法、前端纯函数（分页适配、cron 转换、条件互转）、工具脚本（命令索引一致性） | 无 IO | 5 秒（Vitest 默认） |
| contract | OpenAPI 规则测试（含 ADR-0040 ↔ OpenAPI「方法 + 路径」按已交付里程碑累计双向比对、`sort` 只限清单标明的集合、响应字段名黑名单，ADR-0041 §5）、`openapi.json` / `packages/api-types` 漂移、前端字典覆盖枚举、前后端同版本 croner 的触发时间比对 | 离线 | 30 秒（组装整个应用并跑 openapi-typescript） |
| http | 路由 + 校验 + 错误形状（进程内 `fastify.inject`，用例换成伪造实现） | 无库 | 5 秒 |
| integration | 仓储 SQL、约束、条件更新、事务、并发竞态、DBOS 入队与恢复、等待机制；游戏 harness（完整产件、批量、册、导出）；整组超出快层预算的算法特征测试（黄金输出矩阵，如 pixel-bus `pipeline-golden`） | Testcontainers PostgreSQL + MinIO + 进程内 DBOS（harness 另带 worker） | 60 秒 |
| e2e | 主链路接通：API + worker 真实进程，经 HTTP 驱动（与 CLI 同一合同） | 同上 | 120 秒 |
| web | 组件与页面行为（Vitest + Testing Library，msw 模拟 API：handler 按 `paths` 定类型，夹具手写并用 `satisfies` 约束，不引入 openapi-msw，ADR-0041 §6） | jsdom | 5 秒 |
| 布局 | 少量 Playwright 检查（当前 35 条：表头吸顶、无多余横向滚动、列宽），只测 jsdom 测不了的布局 | 真实浏览器 | Playwright 默认 |
| perf | 性能门槛（重判「十万件 ≤ 5 秒」ADR-0023、游戏求解耗时 B2-0014）：逐个文件串行，独占机器测量 | 同 integration | 600 秒（只防挂死；耗时目标由门槛断言表达） |

- 硬上限写在 `vitest.config.ts` 的各层配置里，超时即失败。
- unit、http、contract、web 不许按用例或钩子放宽超时（`{ timeout }`、第三个数字参数）：要更长说明它放错了层（如 unit 里跑 vite build）或输入太大（注入小参数）。强制：Biome grit 插件（`tooling/biome/`）在这几层的测试目录里拦截。已迁移：两个试玩器 `size` 测试（`beforeAll` 里跑 vite build）移到 integration 层（M6-2）；`pipeline-golden`（84 格 `harden` 矩阵等，单例都在 5 秒内但整组 34 秒，占 unit 层四成）整体移到 integration 层（2026-12-04）。业务规则即使每例接近 1 秒也留在 unit（如 pixel-bus `level-make`），先注入更小参数。
- integration、e2e 可按用例放宽（游戏 harness 真实出关要几分钟），但必须写中文注释说明理由；评审把关。
- 游戏接入合格测试（ADR-0027 §7）在 unit 层，用注入的小参数，单例守 5 秒上限。

### 2. 规则

- 业务规则在 unit 测，不为它起数据库；integration 只测 SQL、约束、事务、并发、DBOS 与游戏 harness。
- 仓储只在真实 PostgreSQL 上测，不写内存实现（ADR-0016）。
- Job 引擎用夹具 Job 类型测（`packages/testkit`），不依赖真实游戏。
- 前端测试测用户可见行为（「点发布后按钮置灰并显示原因」），不测组件内部结构；页面测试只覆盖关键交互，避免界面改版时大面积重写。
- 时间用可注入时钟；定时与等待用伪造时钟或事件驱动断言。
- 竞态用 integration 用例锁住，不靠散文：受理与删件（`lockAlive`）、册放置与删件、建件与保存阶梯（阶梯行锁）、原件回收与建件（台账条件删除）。
- jsdom 测不了布局：吸顶、横向滚动、列宽只用上述少量 Playwright 布局检查守住，不扩成 UI 端到端测试。
- 测行为与不变量，不断言可调的默认值（超参数、预算、区间、局数）；需要固定参数的测试自己注入。
- 不配置失败重试（`retry`）：偶发失败是缺陷，先单跑确认，再找根因（负载导致的超时说明用例太重或放错层；别的程序占着 CPU 由 §4 的负载守卫挡在开跑前）。

### 3. perf 层单列

- perf 不进 `verify:full`，单独用 `pnpm perf` 运行（`vitest run --project perf`，串行、需要 Docker）。理由：性能测量需要独占机器，与其他层同跑数值失真；门槛未达标是性能工作的输入，不应让每次正确性验收失败、把「全部通过才提交」变成例行豁免。
- 什么时候跑：改动求解器、出关链路、重判等有 perf 用例守护的代码时，交付前跑一次并在交付说明写数值；里程碑涉及性能目标时（如 M8「耗时可控」）作为验收项。
- perf 用例断言门槛；门槛数值由所属模块或游戏的 ADR 定（B2-0014 等），校准门槛属于那篇 ADR 的改动，不在本层放宽。perf 用例同时打印实测值（如 p50、p95），供交付说明引用。
- `pnpm perf` 与 `verify:full` 用同一个证明写法（§5），写 `var/verify/perf-<树哈希>-<时间>.json`，交付说明引用它。

### 4. 命令

| 命令 | 跑什么 | 什么时候 |
| --- | --- | --- |
| `pnpm test` | unit、http、contract、web（watch） | 写代码时 |
| `pnpm test:affected` | 同上，只跑与改动相关的 | 一个改动完成时；子 agent 只跑它 |
| `pnpm verify` | lint、类型、依赖规则 + contract、unit、http、web | 提交前（lefthook 跑其中的相关部分） |
| `pnpm verify:full` | 与 `verify` 相同的检查 + 试玩器构建 + integration + e2e + 布局检查，写验收证明（§5） | 里程碑收口、合入 main 前 |
| `pnpm perf` | perf 层 | 见 §3 |

- 单层或单文件：`pnpm exec vitest run --project <层> [文件]...`（integration、e2e、perf 需要 Docker）。
- 几个测试运行同时占用本机（并行 worktree）时用 `TEST_WORKERS` 降低 worker 数。
- 负载守卫（`tooling/idle.ts`，两处共用）：`verify:full` 开跑前等 1 分钟平均负载降到 4 以下（本机空闲常态约 3），最多等 10 分钟；`pnpm perf` 降到 3 以下，最多等 300 秒。等满仍忙即失败退出，不带病跑（2026-12-04 实测负载约 12 时，三次全量各挂 1–2 个互不相同、单跑都过的 web `findBy` / unit 5 秒超时）。不放宽超时、不加重试。
- 普通改动不跑 `verify:full`：`pnpm test:affected`，加上改动所涉 integration / e2e 文件单跑，lefthook 提交时再跑相关部分（用户 2026-12-04「全量测试是否耗时太久了」）。

### 5. 验收证明

- `verify:full` 校验暂存树：开始前要求工作树已全部暂存，结束时树哈希未变；输出写进 `var/verify-full-<时间>.log`。
- `verify:full` 自己逐步执行 lint、typecheck、deps、Vitest（contract、unit、http、web）、试玩器构建、Vitest（integration、e2e）、布局检查，不再套一层 `pnpm verify`，这样每步耗时可得、reporter 参数可传。两边的层列表取同一个常量（`tooling/` 下），`verify` 脚本与它的一致由命令索引一致性测试顺带比对（ADR-0038 §5）。
- 结束时（通过、失败、异常、Ctrl-C 都写，`try/finally` 加 SIGINT 处理）写证明 `var/verify/full-<树哈希>-<时间>.json` 并在终端打印摘要：
  - `tree`、`verdict`（`passed` / `failed`）、`tree_changed`（独立记录：失败期间树变了，失败也不可信）、开始与结束时间、日志路径；
  - 每个步骤：命令、退出码、耗时；失败后未执行的步骤记 `not-run`；
  - 每个 Vitest 层：文件数、用例数、通过、失败、用例耗时合计（CPU 累计，不是墙钟；同一次调用里各层并发）。数据来自一个按 Vitest 官方 Reporter API（`onTestRunEnd`，`testModule.project.name`、`diagnostic()`）写的最小 reporter——内置 `json` reporter 没有层名与文件开销；该层数据缺失（步骤没跑到）记 `missing`；
  - 布局检查：用例数、失败数、耗时（Playwright 官方 `json` reporter）；
  - Vitest 并发上限、最慢的 10 个用例与按耗时降序排列的全部文件（含收集与钩子开销，便于分层比较），以及超出软预算（§6）的用例。
- 交付说明与提交信息的「验证：」引用证明里的数字与树哈希；复核方式：证明的 `tree` 等于 `git rev-parse HEAD^{tree}`（提交即暂存树）。
- 证明与日志都在 `var/`（不入库），成对保留最近 20 次，更早的一起删除。

### 6. 耗时预算

- 硬上限见 §1，超时即失败。
- 软预算：unit、http、web 单例 1 秒，contract 10 秒，integration 20 秒，e2e 60 秒。超出不失败，由证明按层计算并列出（Vitest 的 `slowTestThreshold` 只能全局设一个值，不用它）。
- 里程碑收口时看证明里的超出清单：要么处理（拆分、注入小参数、换层），要么登记进 roadmap 待议并写触发条件。2026-12-04 的现状：全量墙钟约 240 秒（快层 69 s、重层 140 s、布局 21 s）；`pipeline-golden` 移出 unit、测试版游戏第一版 e2e 删除（与 pixel-bus e2e 重复，局域网监听检查并入后者）、`grading-equivalence` 样本 400 件 × 250 表降到 200 × 80；2026-12-06 又处理了 pixel-bus unit 的 `harden`（评估上限降到 3–8）、`level-make`（默认小上限 8，单候选机制用例换小画作，去掉重复跑）、试玩器 `game`（逐拍不变量按关拆成 test.each）与 web `schedules`（修改表单拆两例，防抖用假时钟）；空闲机器上这四个文件的最慢用例都在 1 秒内（`level-make` 的最慢用例约 0.9 s，花在固定 512 局的精测上，要再降得改精测局数）。
- 不为总耗时设门禁：总耗时随用例增长是正常的，证明里有各层耗时，变化一目了然。

### 7. 规则与强制手段

| 规则 | 强制手段 |
| --- | --- |
| 不加 `skip` / `only` | Biome `noSkippedTests`、`noFocusedTests`（error） |
| 用例放对层 | 目录即层（`test/<层>/`）；Vitest 按目录收集 |
| 单例不超时 | 各层 `testTimeout`（§1）；快层不许放宽（Biome grit 插件） |
| 外部 HTTP 一律 msw | msw（web 层由 `setupFiles` 拒绝并在用例结束核对未匹配请求，CLI 与供应商测试逐文件开启错误策略）+ 评审 |
| 游戏 `src/shared` 确定性 | Biome 插件与 `noRestrictedGlobals`（ADR-0028） |
| 提交前相关测试通过 | lefthook pre-commit（Biome、类型、相关测试） |
| 收口全部通过 | `verify:full` 的暂存树校验与证明 |
| 测行为不测实现、不断言默认值、不放宽断言 | 评审 |

### 8. 截图

Playwright 截图用于自查与给用户确认样板切片，不作为验收证据；行为写成自动测试断言。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 内存仓储 + 合同测试 | 两套实现维护成本高 |
| 大量页面快照测试 | 界面改版即失效 |
| Playwright 端到端 UI 测试作为验收 | 慢且脆；主链路由 API 级 e2e 保证，Playwright 只做少量布局检查 |
| harness 单独成层 | 环境与 integration 相同，单人维护合并更省 |
| perf 留在 `verify:full`、未达标的门槛先放宽 | 放宽门槛等于删掉门槛；与正确性验收同跑，数值也失真 |
| perf 留在 `verify:full`、标记为「允许失败」 | 允许失败的步骤没人看；单列后由需要它的改动主动跑 |
| 软预算超出即失败 | 机器负载会让它偶发失败（规则别过严）；硬上限已兜底 |
| 自己解析日志统计用例数 | 官方 Reporter API 给出结构化结果 |
| Vitest 内置 `json` reporter | 没有层名，文件耗时不含收集与钩子开销 |
| perf 单例 120 秒上限 | pixel-bus 求解器 perf 一组要 183 秒（同步 CPU，超时只能事后判）；perf 的耗时目标由门槛断言表达 |
| 快层允许按用例放宽超时 | 已有 10 多处放宽，unit 里出现 18 秒用例与 vite build；放宽即失去分层 |
| 失败重试（`retry: 2`） | 掩盖偶发缺陷 |

## 后果

- 日常 `pnpm verify` 不需要 Docker；`verify:full` 与 `pnpm perf` 需要。
- `verify:full` 恢复为真正的门禁：失败即有正确性问题。性能问题由 `pnpm perf` 与所属 ADR 的门槛跟踪。
- 交付说明的验证数字可复核（树哈希 + 证明文件）。

## 依据

- ERP3 `docs/guides/testing.md`、ADR-0011；Kiln `docs/guides/testing.md`、`tooling/verify-full`（证明文件）、测试治理（耗时预算）。
- Vitest 5.1.2：Reporter API（`onTestRunEnd`、`TestModule.diagnostic()`）、各 project 的 `testTimeout`；Playwright `json` reporter。对抗审查（2026-12-03）实测核对。
