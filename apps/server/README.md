# @erp4/server

后端进程（api、worker）与组合根 `host/`（细节层，ADR-0013）。

## host/assembly

| 文件 | 内容 |
| --- | --- |
| `assemble.ts` | 两段装配：`collect`（收集模块静态声明与全部 `defineGame`，校验后冻结注册表并按 `depends` 拓扑排序）→ `build`（按序 `build(ctx)`，`ctx.use` 只给 `depends` 里的服务，再校验登记结果） |
| `validate-game.ts`、`validate-products.ts` | 游戏声明校验：id 与错误前缀、注册数据上限 200、重名、内部引用、属性类型与约束、档位条件、保留参数键 `preference` / `target_grade`、参数能转 JSON Schema 且 `x-ref` 指向本游戏产品、预设参数合 schema |
| `host-module.ts` | 从模块包的 `package.json` 读依赖，供 `depends` 一致性比对（`@erp4/platform` 作为底座不参与反向比对） |
| `problems.ts` | `Problems` 收集器与 `AssemblyError`：每段一次报全；第二段只在第一段通过后运行 |

## host

| 文件 | 内容 |
| --- | --- |
| `index.ts` | `MODULES`（`jobs`、`games`、`items`、`images`、`production`、`albums`、`play`）与 `GAMES`（`example`、`card-lab`）清单；装配后校验路由分组（`routeGroupProblems`）；`assembleHost`（先建 Job 引擎；`jobs` 模块绑定引擎：jobs 服务、`/jobs` 路由、原料持有者检查器 → 两段装配 → 向 `production` 服务取游戏类型 → 引擎登记全部类型与队列并冻结） |
| `jobs/jobs-service.ts` | 模块拿 Job 提交能力的方式：`jobs` 模块的服务（`ctx.use("jobs")`，须在 `depends` 列出 `jobs`），是引擎的只读视图（不含登记、冻结、连接、启动）。引擎在第二段之前创建，全部 build 之后才冻结；冻结前任何调用都抛错 |
| `http/api-app.ts`、`http/system-routes.ts` | api 监听：平台插件 + OpenAPI + 模块路由 + Y1 / Y3 |
| `http/route-groups.ts` | 路由分组（ADR-0013 §3）：`ROUTE_GROUPS`（目前只有 `play-gateway`，prefix `/api/play/`，作用域内注册 `@fastify/cors`：`origin: ["null"]`、只 `GET`、只 `Authorization`、暴露 `ETag`、`strictPreflight`）；`registerModuleRoutes` 把无组路由注册在根作用域、每组放进自己带 prefix 的封装作用域（`only` 供局域网监听只装配网关组）；`routeGroupProblems`：未知组、组内路由不在 prefix 下、组外路由以 prefix 开头 |
| `system-status.ts` | Y1 的探测：数据库、迁移版本（迁移日志对应的 tag）、对象存储（HeadBucket）、worker 心跳（经引擎 `workerHeartbeats` 读，3 分钟内为 UP）、局域网试玩（局域网监听接入前恒为 `DISABLED`）、进程级配置问题（`loadConfig(...).issues`，如旧名 `OPENAI_API_KEY`） |
| `process.ts` | 进程公共部分：严格配置、日志（`ERP4_LOG_PRETTY` 时 stdout 用 pino-pretty，`var/log/<进程>.jsonl` 始终是 JSON）、数据库、对象存储、启动时产品同步与阶梯同步（`syncGradeLadders`：两个进程都补齐阶梯行，只有 api 在代码默认变化时重判）、优雅退出 |
| `openapi.ts` | 离线 api（数据库、对象存储、审计都是一碰就抛错的占位），供 `tooling/export-openapi` 与 http 测试 |

## 进程

| 入口 | 做什么 |
| --- | --- |
| `src/migrate.ts`（`./run.sh migrate`） | `migrations/` 的业务迁移、DBOS 系统表、建桶 |
| `src/api.ts` | 装配、建引擎并 `connect()`（受理用 DBOS 客户端）、产品同步、阶梯同步（含重判），监听 `ERP4_API_HOST:ERP4_API_PORT`（127.0.0.1:5401）；设置了 `ERP4_PLAY_HOST` 时拒绝启动（局域网网关在 M4） |
| `src/worker.ts` | 装配、建引擎、产品同步、阶梯同步（只补齐行，不重判）、`launchWorker()`（队列、每分钟定时：对账、心跳、扫描器、线程池） |
