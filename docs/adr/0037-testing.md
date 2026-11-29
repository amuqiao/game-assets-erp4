# ADR-0037：测试策略

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

ERP3 测试规模大（单元 + http + tooling + board 1300 余例，integration + e2e 500 余例），工具链（Vitest、Testcontainers、msw、testkit）有效；但前端页面层大测试随界面改版反复重写。Kiln：分层清楚、只在边界用替身、引擎只用夹具 Job 类型测。项目规则：测行为不测实现；外部 HTTP 一律 msw；不按真实时间等待；不加 skip；不放宽断言。

## 决定

### 1. 分层

| 层 | 测什么 | 环境 | 速度 |
| --- | --- | --- | --- |
| unit | domain 规则、用例（伪造端口）、游戏算法、前端纯函数（分页适配、cron 转换、条件互转） | 无 IO | 毫秒级 |
| contract | OpenAPI 规则测试（含 ADR-0040 ↔ OpenAPI「方法 + 路径」按已交付里程碑累计双向比对、`sort` 只限清单标明的集合、响应字段名黑名单，ADR-0041 §5）、`openapi.json` / `packages/api-types` 漂移、前端字典覆盖枚举、前后端同版本 croner 的触发时间比对 | 离线 | 秒级 |
| http | 路由 + 校验 + 错误形状（进程内 `fastify.inject`，用例换成伪造实现） | 无库 | 毫秒级 |
| integration | 仓储 SQL、约束、条件更新、事务、并发竞态、DBOS 入队与恢复、等待机制；游戏 harness（完整产件、批量、册、导出） | Testcontainers PostgreSQL + MinIO + 进程内 DBOS（harness 另带 worker） | 秒级 |
| e2e | 主链路接通：API + worker 真实进程，经 HTTP 驱动（与 CLI 同一合同；agent 裁决，M2） | 同上 | 分钟级 |
| web | 组件与页面行为（Vitest + Testing Library，msw 模拟 API：handler 按 `paths` 定类型，夹具手写并用 `satisfies` 约束，不引入 openapi-msw，ADR-0041 §6）；另有 3–5 条 Playwright 布局检查（表头吸顶、无多余横向滚动、列宽） | jsdom；布局检查用真实浏览器 | 秒级 |

### 2. 规则

- 业务规则在 unit 测，不为它起数据库；integration 只测 SQL、约束、事务、并发、DBOS 与游戏 harness；性能门槛（如重判「十万件 ≤ 5 秒」，ADR-0023）放在单独的 `perf` 层：逐个文件串行、在 integration 之后单独运行，测量不受并发负载影响；只在 `verify:full` 跑。
- 仓储只在真实 PostgreSQL 上测，不写内存实现（ADR-0016）。
- Job 引擎用夹具 Job 类型测（`packages/testkit`），不依赖真实游戏。
- 前端测试测用户可见行为（「点发布后按钮置灰并显示原因」），不测组件内部结构；页面测试只覆盖关键交互，避免界面改版时大面积重写。
- 时间用可注入时钟；定时与等待用伪造时钟或事件驱动断言。
- 竞态用 integration 用例锁住，不靠散文：受理与删件（`lockAlive`）、册放置与删件、建件与保存阶梯（阶梯行锁）、原件回收与建件（台账条件删除）。
- jsdom 测不了布局：吸顶、横向滚动、列宽只用上述少量 Playwright 布局检查守住，不扩成 UI 端到端测试。

### 3. 命令

- `pnpm test`（watch）、`pnpm test:affected`（改动相关）、`pnpm verify`（lint + 类型 + 依赖规则 + contract + unit + http + web）、`pnpm verify:full`（再加 integration + e2e + Playwright 布局检查，里程碑收口跑）。
- `verify:full` 校验暂存树，输出写日志文件；全部通过才提交。

### 4. 截图

Playwright 截图用于自查与给用户确认样板切片，不作为验收证据；行为写成自动测试断言。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 内存仓储 + 合同测试 | 两套实现维护成本高 |
| 大量页面快照测试 | 界面改版即失效 |
| Playwright 端到端 UI 测试作为验收 | 慢且脆；主链路由 API 级 e2e 保证，Playwright 只做少量布局检查 |
| harness 单独成层 | 环境与 integration 相同，单人维护合并更省 |

## 后果

- 日常 `pnpm verify` 不需要 Docker；收口需要。

## 依据

- ERP3 `docs/guides/testing.md`、ADR-0011；Kiln `docs/guides/testing.md`。
