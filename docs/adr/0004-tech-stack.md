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
| 日志 | pino（本机可读输出用 pino-pretty，仅开发） | — | 结构化、脱敏 |
| 前端 | React 19、antd 6、TanStack Router、TanStack Query | antd 6.7.2 | 用户裁定 antd 6；路由搜索参数类型化 |
| API 客户端 | openapi-typescript + openapi-fetch | 7.13.0 / 0.17.0 | 运行时最少，类型来自合同 |
| 参数表单 | @rjsf/antd（+ ajv 校验） | 6.11.1 | 成熟的 JSON Schema 表单，已支持 antd 6 |
| 条件构建器 | react-querybuilder + @react-querybuilder/antd | 8.29.0 | 成熟的条件构建器，antd 适配 peer `antd >=5.11.0`；先过 ADR-0033 的 spike，不过关则改用 antd `Form.List` 自写并从本表删除 |
| 表格列宽拖动 | react-resizable | 4.0.2 | antd 官方「可伸缩列」示例同款 |
| 列表虚拟化 | @tanstack/react-virtual（MIT） | 3.14.28 | 册编辑大册只渲染可见行；与 TanStack Router / Query 同一生态 |
| 二维码 | antd `QRCode`（antd 6 自带） | — | 试玩扫码；不另装 qrcode.react（agent 裁决，M4） |
| 试玩器 | Phaser 4 + Vite | phaser 4.2.1 | 游戏原型渲染；ERP3 珠车已用 4.2.1；已批准，M4 安装 |
| 定时计算 | croner | — | 带 IANA 时区的 cron 计算，DBOS 定时只负责每分钟触发 |
| 参数校验（前端） | @rjsf/validator-ajv8 | — | rjsf 标准校验器，只做即时提示 |
| 确定性 ZIP（服务端） | fflate（MIT） | 0.8.3 | 册与件导出；见下文「M3 依赖」 |
| CSV（前端） | papaparse（MIT）+ @types/papaparse | 5.7.1 / 5.5.2 | 前端属性表 CSV，`escapeFormulae` 防注入；见下文「M3 依赖」 |
| PNG 编解码（服务端） | fast-png（MIT） | 8.0.0 | 经 SDK 子路径 `@erp4/sdk/png` 提供给游戏 `src/server`（ADR-0027 §5）；见下文「M4 依赖」 |
| 质量 | TypeScript strict、Biome、dependency-cruiser、Vitest、Testcontainers、msw、Playwright（截图自查与少量布局检查，ADR-0037） | — | ERP3 已验证 |

**引入前验证**：fastify-zod-openapi 用最小样例核对 OpenAPI 3.1 输出（枚举、数组参数、可空、判别联合、自定义方法路径 `:publish`），不合格再评估 fastify-type-provider-zod 7.x 或 @hono/zod-openapi。

### M1 验证结论（2026-11-29）

| 项 | 结论 | 约定 |
| --- | --- | --- |
| fastify-zod-openapi 5.7.0 | 通过（9 项） | 自定义方法路径写作 `:album_id([^:/]+)::publish`；重复查询参数用 `z.preprocess` 把单值包成数组；不用 `z.coerce` / `z.stringbool`（合同会变成 string），用 `z.preprocess`；`int32` 的 `format` 由全局 override 补；需要 `oneOf` 的联合加 `unionOneOf: true` |
| openapi-typescript 7.13.0 | 通过 | 锁 `typescript@5.9.3`（TS 7 下崩溃）；生成时加 `--default-non-nullable false` |
| `@dbos-inc/dbos-sdk` 5.7.0 | 通过（9 项） | 锁精确版本；验证用例写进 `packages/jobs` integration 测试作升级把关 |
| drizzle-orm 0.45.4 + pg 8.23.1、piscina 5.3.2 | 通过（Node 26） | AbortSignal 中止约 50ms 生效 |
| `@rjsf/*` 6.11.1 + antd 6.7.2 | 通过 | 校验器用 `customizeValidator({ AjvClass: Ajv2020 })`，`ajv@8.20.0` 作直接依赖；`constAsDefaults: "skipOneOf"`（防止必填枚举被悄悄填第一项）；错误文案用 `transformErrors` 中文化 |
| react-querybuilder + `@react-querybuilder/antd` 8.29.0 | 通过（两层结构、来源路径、按类型限运算符） | 用户裁定采用成熟库（不手写 `Form.List`）；Vitest 需配置 antd 深层模块的 ESM 解析 |
| react-resizable 4.0.2、@tanstack/react-virtual | 通过 | 不装 `@types/react-resizable`（已弃用） |

补充（M1 实施）：`@aws-sdk/client-s3` 锁 3.1169.0（最新版发布不足 2 天，被 pnpm 发布时长策略拒绝）；UUIDv7 用 Node 内置 `crypto.randomUUIDv7`，不引库；testcontainers 12.2.2（含 postgresql、minio 模块，测试依赖）。

补充（M1 实施）：drizzle-kit 锁 0.31.11（与 drizzle-orm 0.45.4 配套，MIT，开发依赖，在 `migrations/` 包内）；pino-pretty 锁 13.2.0（MIT，`apps/server` 开发依赖，只在 `ERP4_LOG_PRETTY=true` 时作 stdout 传输）；openapi-typescript 7.13.0 为 `tooling` 开发依赖。

补充（M1 实施，工作台与 CLI）：`apps/web` 锁 @tanstack/react-router 1.170.46、@tanstack/react-query 5.108.4、openapi-fetch 0.17.0、react-resizable 4.0.2、zod 4.6.7（搜索参数，与服务端同版本；TanStack Router 直接接受 zod 4 的 Standard Schema，不引适配包）；测试依赖 msw 3.0.7（web 与 cli）、@playwright/test 1.65.1（布局检查，用本机已缓存的 Chromium 1255）。CLI 用 Node 内置 `fetch`，不引 openapi-fetch（`erp4 api` 按运行时合同动态调用）。`@fastify/multipart` 10.1.8 自 M2 起为服务端运行时依赖（用户 2026-11-29 同意；Fastify 官方插件，MIT；用于 `POST /items:import` 的原始字节上传，32 MiB 上限由其 `limits` 执行）。`@ant-design/icons` 6.3.4 自 M2 起为 `apps/web` 直接依赖（用户 2026-11-29 同意；antd 6.7.2 本身依赖同一版本，用于按钮图标与 `AppearanceIcon` 映射）。

### M3 依赖（agent 裁决，M3，2026-11-29）

| 依赖 | 版本 / 许可 | 位置 | 用法 | 考察过的候选与放弃理由 |
| --- | --- | --- | --- | --- |
| fflate | 0.8.3，MIT，无依赖 | `modules/albums` 运行时（ZIP 代码所在包，依赖声明在使用方） | `zipSync`：固定条目修改时间与压缩级别、条目按名称排序，同一快照字节相同（ADR-0026 §5）。**实现已核实**：fflate 用本地时间 getter（`getFullYear` / `getHours` 等）把 `mtime` 转成 DOS 时间（0.8.3 `esm/index.mjs` 1902–1905 行），所以固定时间必须用本地构造 `new Date(1980, 0, 1)`（本地构造与本地 getter 往返，任何时区写出同一字段；ERP3 同做法），不能用 `Date.UTC` 时间戳；要写「换 TZ 字节不变」的测试 | archiver（流式但依赖多）、jszip（较慢，日期默认取当前时间）、yazl（回调式流 API）——这三项为通行认知，未逐个读实现；fflate 已覆盖需求且 ERP3 验证过；自写 ZIP 违反组装优先 |
| papaparse + @types/papaparse | 5.7.1 / 5.5.2，MIT | `apps/web` | `unparse` + `escapeFormulae`，替换 M2 自写的 `lib/csv.ts`。**实现已核实**（5.7.1 `papaparse.js` 296–300、367–402 行）：`escapeFormulae: true` 用 `/^[=+\-@\t\r].*$/`，无 `s` 标志时 `.` 不跨换行，`=1+2\n3` 这类带换行的公式会漏过，所以传自定义正则 `/^[=+\-@\t\r]/`（只看首字符）；命中时加前缀 `'` 并强制加引号；数字、布尔不检查；不写 BOM、末行不带换行，二者由 `lib/csv.ts` 补；默认换行即 `\r\n` | csv-stringify（面向 Node 流，浏览器要打包 polyfill；通行认知，未读实现）；保留自写（M2 回溯：成熟库已覆盖，按 AGENTS §4 换掉） |
| content-disposition（jshttp） | 3.0.0，MIT，无依赖（3.1.0 发布不满两周不选） | `packages/jobs`、`modules/items` | `create(name, { type, fallback })` 生成下载头：ASCII 备用名 + RFC 8187 `filename*`（`'()*` 等按 attr-char 规则转义）；测试用它的 `parse` 做往返断言 | 替换两处自写：items 用 `encodeURIComponent`，`'()*` 未转义，不合 RFC 8187；jobs 那份正确但与 items 重复。按 AGENTS §4 改用成熟库（agent 裁决，M3） |
| @tanstack/react-virtual | 3.14.28，MIT | `apps/web` | 册编辑的册位行虚拟化，固定行高（ADR-0032 `SlotRows`） | 已在上表批准，M3 安装 |

- **不引入拖拽库**（dnd-kit 等）：册编辑的需求没有拖动，放置走选中格面板（ADR-0026）。
- **`react-hotkeys-hook` 5.4.0（MIT，`apps/web` 运行时，F1 引入）**：列表 j / k、↑ / ↓、Enter（`components/list/use-row-cursor.ts`）。**实现已核实**（5.4.0 `dist/index.js`）：① 焦点在 `input` / `textarea` / `select` 及 `textbox`、`searchbox`、`radio`、`option` 等角色上默认忽略（`isKeyboardEventTriggeredByInput`，`enableOnFormTags` 才放开），`contenteditable` 默认忽略；② **没有任何组合输入判断**（全文无 `isComposing` / 229），且默认按物理键 `code` 匹配——输入法组合中按 J 键送出 `key: "Process"`、`code: "KeyJ"`，会命中 `j`；组合输入只发生在可编辑元素里，被 ① 挡住，但不能依赖，所以用它的 `ignoreEventWhen` 补 `isComposing || keyCode === 229`，并开 `useKey` 按产出字符匹配（跟随键盘布局）；③ 作用域：不包 `HotkeysProvider` 时声明了 `scopes` 的快捷键永不触发、不声明则全局生效，本项目不用作用域，抽屉开关由钩子自己判断；④ 模块加载时在 `document` 上挂 keydown / keyup 记录按下的键（副作用小）。满足需求，按 AGENTS §4「成熟依赖优先」引入；放弃原生 `keydown` 自写（需要自己处理表单元素、`contenteditable`、修饰键与重复监听）。顶栏 `n` 仍是 M2 的原生监听，未迁移（范围外）。

### M4 依赖（agent 裁决，M4，2026-11-29）

版本于 2026-11-29 用 `npm view` 核实，按 pnpm 发布时长策略只选发布满两周（2026-11-15 及以前）的版本。

| 依赖 | 版本 / 许可 / 发布日期 | 位置 | 用法 | 放弃的候选与理由 |
| --- | --- | --- | --- | --- |
| fast-png | 8.0.0，MIT，2025-12-18；依赖 fflate `^0.8.2`（工作区已锁 0.8.3）、iobuffer `^6.0.1`（MIT） | `packages/sdk`（子路径 `@erp4/sdk/png`） | 解码前按 IHDR 预检尺寸 1–2048 与解压后大小（防 PNG 炸弹），再解码；编码确定（同像素同字节） | pngjs（基于 Node 流的 API）、sharp（原生二进制，功能远超所需）——通行认知，未读实现；fast-png 是纯 TS、基于 TypedArray，线程池里可直接用 |
| openai | 7.57.0，Apache-2.0，2026-11-13；Node `>=22`；peer 依赖全部可选（不装） | `modules/images`（OpenAI 适配器） | `images.generate`；显式传 `apiKey` / `baseURL`，`maxRetries: 0`（ADR-0019 §2） | 7.58.0–7.65.0 发布不满两周；直接 `fetch` 自写（要自己维护错误分类与响应形状，违反组装优先） |
| @fastify/static | 10.1.11，MIT，2026-11-13 | `modules/play` | 托管试玩器构建产物 `/players/<game_id>/**`，本机与局域网两个 Fastify 实例各注册一次 | 10.1.12、11.0.0 发布不满两周；自写静态文件路由（路径规范化与缓存头要自己做） |
| @fastify/cors | 11.4.3，MIT，2026-11-13 | `modules/play` | 只在 W 组路由的封装作用域注册：`Origin: null`、`GET`、`Authorization`（ADR-0029 §3） | 手写 `onRequest` 钩子（预检细节易漏） |
| phaser | 4.2.1，MIT，2026-07-09（已批准） | 各游戏 `player/` | 试玩器渲染 | — |

- 二维码用 antd 6 自带的 `QRCode`，不装 qrcode.react（少一个依赖，样式随主题）。

**第 0 步要读到的实现层**（结论读完源码后补在本表「结论」列，不合格的依赖在第 1 步前换掉）：

| 依赖 | 要读到哪一层 | 结论 |
| --- | --- | --- |
| fast-png | `decode` 中 IHDR 解析与调用 fflate `inflate` 的位置：能否在解压前拿到宽高（不能则自读前 33 字节做 IHDR 预检）；解压有无输出上限；`encode` 是否确定（压缩级别固定、不写 `tIME` 与文本块）；调色板、16 位深度与 alpha 的输出形状 | 待第 0 步补 |
| openai | 客户端构造时读取的环境变量全集（`readEnv` 的全部调用点）与显式传参能否逐个压掉；重试循环在 `maxRetries: 0` 下是否一次不重发；`timeout` 的实现与中止方式；是否自动给写请求加幂等头；`images.generate` 的响应形状（`b64_json`、`usage`）；错误类层次与状态码映射（连接错误、超时无状态码 → 结果未知） | 待第 0 步补 |
| @fastify/static | 底层 `@fastify/send` 的路径规范化、`..`、符号链接与点文件处理；`setHeaders` 能否给每个响应加 CSP；同一进程两个 Fastify 实例各注册一次（`decorateReply`）；`fastify-plugin` 声明的 Fastify 版本范围是否覆盖 5.12.8；缓存头 | 待第 0 步补 |
| @fastify/cors | `fastify-plugin` 包装对封装作用域的影响（只作用于注册它的子作用域）；预检 `OPTIONS` 路由注册在哪个作用域、`strictPreflight`；`origin: "null"` 字符串的匹配；不在 `allowedHeaders` 里的请求头是拒绝还是只不回显 | 待第 0 步补 |
| phaser | 在 `sandbox="allow-scripts"` 的不透明源 iframe 与 CSP sandbox 下：启动时是否访问 `localStorage` / `document.cookie`（会抛 `SecurityError`）；从 `fetch` 得到的 Blob 加载纹理是否污染 canvas；渲染器选择与高分屏缩放 | 待第 0 步补 |
| antd `QRCode` | jsdom 下的渲染方式（`type="svg"` 才能在组件测试里断言） | 待第 0 步补 |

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
