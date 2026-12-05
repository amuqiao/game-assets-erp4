# @erp4/server

后端进程（api、worker）与组合根 `host/`（细节层，ADR-0013）。

## host/assembly

| 文件 | 内容 |
| --- | --- |
| `assemble.ts` | 两段装配：`collect`（收集模块静态声明与全部 `defineGame`，校验后冻结注册表并按 `depends` 拓扑排序）→ `build`（按序 `build(ctx)`，`ctx.use` 只给 `depends` 里的服务，再校验登记结果） |
| `validate-game.ts`、`validate-products.ts` | 游戏声明校验：id 与错误前缀、注册数据上限 200、重名、内部引用、属性类型与约束、档位条件、保留参数键 `preference` / `target_grade`、参数能转 JSON Schema 且 `x-ref` 指向本游戏产品、预设参数合 schema；游戏工具（ADR-0027 §8）：名字与字段名 snake_case、对外名长度上限、有标题与说明、入参与出参对象严格且不含 `x-ref` |
| `strict-schema.ts` | Job schema 严格性（ADR-0027 §7）：在生成的 JSON Schema 上找出没有 `additionalProperties: false` 的对象节点（`z.record` 除外），供装配校验报出路径 |
| `host-module.ts` | 从模块包的 `package.json` 读依赖，供 `depends` 一致性比对（`@erp4/platform` 作为底座不参与反向比对） |
| `problems.ts` | `Problems` 收集器与 `AssemblyError`：每段一次报全；第二段只在第一段通过后运行 |

## host

| 文件 | 内容 |
| --- | --- |
| `index.ts` | `MODULES`（全部平台模块）与 `GAMES`（全部游戏声明）清单，以此文件为准；装配后校验路由分组（`routeGroupProblems`）；`assembleHost`（先建 Job 引擎与平台注册表 `createPlatformRegistries`（`references`、`trash`、配置检查器汇总，经 `ctx.platform` 交给模块，冻结前调用抛错）；`jobs` 模块绑定引擎：jobs 服务、`/jobs` 路由、静态的原料持有者检查器 → 两段装配 → 经 `schedules` 服务的 `cronProblem` 校验全部系统定时的 cron（一次报全）→ 向 `production` 服务取游戏类型 → 引擎登记类型、队列与扫描器（`schedules.scan`）并冻结，同处冻结平台注册表；`Host.systemSchedules` 是展开后的系统定时）；`play` 选项把试玩器地址绑定给 `play` 模块（`createPlayModule`，只有 api 进程传） |
| `system-schedules.ts` | 系统定时（ADR-0017 §1、§3）：`systemScheduleRows` 把模块与游戏的声明展开成同步行（`scope: GAME` 每个游戏一行，`PLATFORM` 一行 `game_id = null`；模块按模块名、游戏按游戏 id 作 `owner`；未声明时区填 `SYSTEM_TIMEZONE`（UTC））；`systemScheduleProblems` 装配时一次报全 cron 问题；`maintenanceScanners` 把 `schedules.scan` 交给引擎每分钟定时（ADR-0014 §7） |
| `jobs/jobs-service.ts` | 模块拿 Job 提交能力的方式：`jobs` 模块的服务（`ctx.use("jobs")`，须在 `depends` 列出 `jobs`），是引擎的只读视图（不含登记、冻结、连接、启动）。引擎在第二段之前创建，全部 build 之后才冻结；冻结前任何调用都抛错 |
| `http/api-app.ts`、`http/system-routes.ts`、`config-issues.ts` | api 监听：平台插件 + OpenAPI + Swagger UI（`@fastify/swagger-ui`，`/api/docs`，路由 `schema.hide`，不进合同）+ 模块路由 + Y1 / Y3 + Y2（`GET /config-issues`，由 host 汇总全部配置检查器，M5 2D）+ 试玩器静态资源；`servedRoutes`：`dev` 标签的路由（D1）只在 `ERP4_DEV_ENDPOINTS=true` 时由 api 进程注册，离线导出的合同始终包含 |
| `http/players.ts` | 试玩器构建产物（ADR-0029 §1、§3）：`playerBuilds` 启动检查（声明了试玩器的游戏须有 `games/<游戏>/dist/player/`、每个入口 html、与源码一致的 `.erp4-sources.json`、构建目录无符号链接；一次列全并提示 `pnpm players:build`）；`registerPlayers` 在 `/players/` 封装作用域里按游戏注册 `@fastify/static`（`dotfiles: "deny"`、`decorateReply: false`），`@fastify/helmet` 给作用域内全部响应加 `Content-Security-Policy: sandbox allow-scripts`、`nosniff`、`no-referrer`（其余 helmet 默认头关闭），`onSend` 加 `Access-Control-Allow-Origin: *`；点文件与穿越的 403 改答 404，未知游戏与路径由作用域自己的 404 处理（同样带头） |
| `http/lan-app.ts` | 局域网监听（ADR-0029 §4）：第二个 Fastify 实例，只装配 `play-gateway` 组与试玩器静态资源，其余一律 404；`Host` 必须等于 `ERP4_PLAY_PUBLIC_HOST`（含端口，不区分大小写）；不要求 `X-Client`；没有 OpenAPI 与 Swagger UI |
| `http/route-groups.ts` | 路由分组（ADR-0013 §3）：`ROUTE_GROUPS`（目前只有 `play-gateway`，prefix `/api/play/`，作用域内注册 `@fastify/cors`：`origin: ["null"]`、只 `GET`、只 `Authorization`、暴露 `ETag`、`strictPreflight`）；`registerModuleRoutes` 把无组路由注册在根作用域、每组放进自己带 prefix 的封装作用域（`only` 供局域网监听只装配网关组）；`routeGroupProblems`：未知组、组内路由不在 prefix 下、组外路由以 prefix 开头 |
| `system-status.ts` | Y1 的探测：数据库、迁移版本（迁移日志对应的 tag）、对象存储（HeadBucket）、worker 心跳（经引擎 `workerHeartbeats` 读，3 分钟内为 UP）、局域网试玩（未配置为 `DISABLED`；配置后监听中为 `UP`、停止后 `DOWN`，`address` 是手机打开的 `http://<ERP4_PLAY_PUBLIC_HOST>`）；不含配置问题（游戏级，归 Y2；ADR-0040 Y1，M5） |
| `process.ts` | 进程公共部分：严格配置、日志（`ERP4_LOG_PRETTY` 时 stdout 用 pino-pretty，`var/log/<进程>.jsonl` 始终是 JSON）、数据库、对象存储、启动时产品同步与阶梯同步（`syncGradeLadders`：两个进程都补齐阶梯行，只有 api 在代码默认变化时重判）、系统定时同步（`syncSystemSchedules`，只有 api 调用，STARTUP 上下文一个事务）、优雅退出 |
| `openapi.ts` | 离线装配 `offlineAssembly` 与离线 api（数据库、对象存储、审计都是一碰就抛错的占位），供 `tooling/export-openapi` 与 http 测试 |

## 进程

| 入口 | 做什么 |
| --- | --- |
| `src/migrate.ts`（`./run.sh migrate`） | `migrations/` 的业务迁移、DBOS 系统表、建桶 |
| `src/api.ts` | 装配（绑定试玩器地址 `ERP4_API_URL` 与局域网公开地址）、检查试玩器构建产物（不合格即启动失败）、建引擎并 `connect()`（受理用 DBOS 客户端）、产品同步、阶梯同步（含重判）、系统定时同步，监听 `ERP4_API_HOST:ERP4_API_PORT`（127.0.0.1:5401）；设置了 `ERP4_PLAY_HOST` 时另起局域网监听 `ERP4_PLAY_HOST:ERP4_PLAY_PORT` |
| `src/worker.ts` | 装配、建引擎、产品同步、阶梯同步（只补齐行，不重判）、`launchWorker()`（队列、每分钟定时：对账、心跳、`schedules.scan`、线程池）；不同步系统定时，先于 api 起来时扫描只处理已有的行 |
