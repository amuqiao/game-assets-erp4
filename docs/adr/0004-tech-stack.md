# ADR-0004：技术栈

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

全栈 TS（[ADR-0001](0001-positioning-and-paradigm.md)）；接口合同要从代码生成 OpenAPI 3.1（[ADR-0005](0005-api-contract.md)）；Job 引擎是 DBOS 薄封装（[ADR-0014](0014-job-engine-core.md)）。原则「组装优先，一类能力一个库」。版本于 2026-11-28 在 npm 核实。

## 决定

### 发布册图片编码（2026-12-21 已确认）

发布册导出复用已锁的 `sharp@0.35.6`（Apache-2.0，当前由 Transformers 带入），在 `@erp4/mod-albums` 声明直接依赖。仅当用户在 `asset-pack` 导出时显式选择图片槽、格式和质量，才对经校验的单帧 PNG 编码 JPEG 或 WebP。固定版本，输入尺寸沿用 SDK PNG 校验，禁用隐式缩放、透明图转 JPEG 和保留 EXIF。发布册与原始素材记录保持独立。

Cocos 的纹理预设可处理其自有构建，无法产出带 ERP4 槽位和摘要的派生包。jSquash 提供两个 WASM 编码器，Node 需要额外手动装载两份 WASM。Sharp 在同一个已锁版本支持两种格式，且不依赖外部命令。平台差异通过实际构建验证。


**Pixel Bus 可选画作工具**　按用户指定的独立算法接入范围，仅 A2、A3 实验启动短时 Python 3.12 进程。使用 PerfectPixel 的 NumPy 后端（MIT）和 PixelOE 0.0.2（Apache-2.0）的无权重算法。环境隔离在本机实验目录，依赖为 NumPy 2.0.2（BSD）、Pillow 11.3.0（HPND）、opencv-python-headless 4.11.0.86（MIT / Apache-2.0）。固定入口与源码摘要，运行时无下载。缺少工具只影响对应实验。细节见[实验室](../../games/pixel-bus/labs/artwork/README.md)。

**可选三维执行环境（2026-12-18，用户确认）**　复用本机 Docker CLI 和 Linux 容器，使用 Debian 13 的 Blender 4.3.2、系统 Python 和 glTF 导入器所需的 NumPy，入口固定在镜像内。只在显式建模或出图时使用。环境按镜像 ID 锁定，运行不拉取镜像，未配置时管理功能保持可用。选型与约束见 [ADR-0046](0046-blender-execution.md)。不增加 Node 运行包。

| 用途 | 选型 | 核实版本 | 理由 |
| --- | --- | --- | --- |
| 运行时 | Node.js LTS | — | — |
| 包管理 | pnpm workspaces（不上 Turborepo / Nx） | — | 包少，缓存收益有限 |
| HTTP | Fastify | 5.12.8 | 成熟、插件化、性能足够；ERP3 已验证 |
| 校验与 OpenAPI | zod 4 + fastify-zod-openapi + @fastify/swagger | zod 4.6.7、fastify-zod-openapi 5.7.0 | zod 4 生成 OpenAPI 3.1；路由 schema 即合同 |
| Job 引擎 | DBOS Transact（`@dbos-inc/dbos-sdk`） | 5.7.0 | 只依赖 PostgreSQL，队列 + 定时 + 断点续跑 |
| 数据库 | PostgreSQL（业务与 DBOS 同库）+ Drizzle ORM（只用查询构建器，node-postgres 驱动）+ drizzle-kit | — | 类型安全、schema 即代码、生成可审阅的 SQL 迁移；node-postgres 让事务能交给 DBOS 入队 |
| 对象存储 | `@aws-sdk/client-s3`，本机 MinIO | — | S3 协议通用 |
| CPU 线程池 | piscina | — | Pixel Bus 出关需要并行，ERP3 已验证 |
| 日志 | pino（本机可读输出用 pino-pretty，仅开发） | — | 结构化、脱敏 |
| 前端 | React 19、antd 6、TanStack Router、TanStack Query | antd 6.7.2 | 用户裁定 antd 6；路由搜索参数类型化 |
| 只读流程图 | @xyflow/react 13.1.0、@dagrejs/dagre 3.1.5（均为 MIT） | 复用 React 节点交互和有向分层布局，按需加载。ECharts 保持统计图职责。见 [ADR-0048](0048-production-flow.md) |
| API 客户端 | openapi-typescript + openapi-fetch | 7.13.0 / 0.17.0 | 运行时最少，类型来自合同 |
| 参数表单 | @rjsf/antd（+ ajv 校验） | 6.11.1 | 成熟的 JSON Schema 表单，已支持 antd 6 |
| 条件构建器 | react-querybuilder + @react-querybuilder/antd | 8.29.0 | 成熟的条件构建器，antd 适配 peer `antd >=5.11.0`；先过 ADR-0033 的 spike，不过关则改用 antd `Form.List` 自写并从本表删除 |
| 表格列宽拖动 | react-resizable | 4.0.2 | antd 官方「可伸缩列」示例同款 |
| 列表虚拟化 | @tanstack/react-virtual（MIT） | 3.14.28 | 册编辑大册只渲染可见行；与 TanStack Router / Query 同一生态 |
| 二维码 | antd `QRCode`（antd 6 自带） | — | 试玩扫码；不另装 qrcode.react（agent 裁决，M4） |
| 试玩器 | Phaser 4 + Vite | phaser 4.2.1 | 游戏原型渲染；ERP3 Pixel Bus 已用 4.2.1；已批准，M4 安装 |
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
| fast-png | 8.0.0，MIT，2025-12-18；依赖 fflate `^0.8.2`（工作区已锁 0.8.3）、iobuffer `^6.0.1`（MIT） | `packages/sdk`（子路径 `@erp4/sdk/png`） | fast-png 没有解压上限，不能只做 IHDR 预检（M4 调研）。`@erp4/sdk/png` 的做法（ADR-0027 §5）：① 自写逐块预检——IHDR 必须第一块、宽高 1–2048、每块校验 CRC、只保留 IHDR / PLTE / tRNS / IDAT / IEND；② 用 fflate `Unzlib` 按 16 KB 切片累计解压，超过按 IHDR 算出的精确大小即中止；③ 再交给 `decode(..., { checkCrc: true })`，输出统一成 RGBA8（16 位、调色板、tRNS 都并入）；④ 位深 < 8 的隔行图明确拒绝；⑤ 编码只写 RGBA8 / RGB8，固定 `zlib.level`，同像素同字节 | pngjs（基于 Node 流的 API）、sharp（原生二进制，功能远超所需）——通行认知，未读实现；fast-png 是纯 TS、基于 TypedArray，线程池里可直接用 |
| openai | 7.57.0，Apache-2.0，2026-11-13；Node `>=22`；peer 依赖全部可选（不装） | `modules/images`（OpenAI 适配器） | `images.generate`（ADR-0019 §2，M4 调研）：显式传 `apiKey`、`baseURL`、`logLevel`，`organization`、`project`、`webhookSecret`、`adminAPIKey` 传 `null`；构造前断言环境里没有 `OPENAI_CUSTOM_HEADERS`，有则拒绝启动并报配置问题；显式传 `fetch: (u, i) => globalThis.fetch(u, i)`，保证 msw 能拦截；`maxRetries: 0` 由配置校验保证合法；响应一律用 zod 解析；`APIUserAbortError` 与 `APIConnectionTimeoutError` 分开归类（都算结果未知），4xx（除 408）算明确拒绝 | 7.58.0–7.65.0 发布不满两周；直接 `fetch` 自写（要自己维护错误分类与响应形状，违反组装优先） |
| @fastify/static | 10.1.11，MIT，2026-11-13 | `apps/server`（host 在封装作用域里注册插件，依赖声明在使用方；模块只登记路由，agent 裁决，M4 第 1 步） | 托管试玩器构建产物 `/players/<game_id>/**`，本机与局域网两个 Fastify 实例各注册一次（ADR-0029 §1、§3，M4 调研）：`dotfiles: 'deny'`；打包时拒绝符号链接；入口链接带尾斜杠；响应头由同一作用域的 `@fastify/helmet` 加（含 403 / 404，M4 第 2B 步按用户裁定替代手写 `onSend`，见下行）；同一实例第二次注册传 `decorateReply: false`（实现里每个游戏一个兄弟作用域，一律传 `false`） | 10.1.12、11.0.0 发布不满两周；自写静态文件路由（路径规范化与缓存头要自己做） |
| @fastify/cors | 11.4.3，MIT，2026-11-13 | `apps/server`（host 在封装作用域里注册插件，依赖声明在使用方；模块只登记路由，agent 裁决，M4 第 1 步） | 只在 W 组路由带专用 prefix 的封装作用域注册（ADR-0029 §3，M4 调研）：`origin: ["null"]`（数组）、`methods: ['GET']`、`allowedHeaders: ['Authorization']`、保留 `strictPreflight`。CORS 不是服务端防线（`methods` / `allowedHeaders` 只写进响应头，服务端不拒绝），鉴权靠令牌；写请求的防线仍是 `X-Client` 不被放行，测试断言 POST 带 `X-Client` 的预检失败 | 手写 `onRequest` 钩子（预检细节易漏） |
| @fastify/helmet | 13.2.0，MIT，2026-10-13；依赖 helmet `^8.0.0`（锁到 8.3.0，MIT，2026-07-12）、fastify-plugin `^6.0.0` | `apps/server`（host 的 `/players/` 封装作用域，agent 裁决，M4 第 2B 步；用户裁定「引入 `@fastify/helmet`，替代给 `/players/**` 手写的安全头」） | 只在 `/players/` 作用域注册（ADR-0029 §3）：`contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: dangerouslyDisableDefaultSrc, sandbox: ["allow-scripts"] } }`（得到恰好 `sandbox allow-scripts`）、`xContentTypeOptions`、`referrerPolicy: no-referrer`；其余默认头全部关闭（`X-Frame-Options` 会挡住工作台跨源嵌入试玩器，`Cross-Origin-Resource-Policy: same-origin` 会挡住不透明源页面加载自己的文件，HSTS 在明文 HTTP 下无意义，其余是旧头）。作用域自己设 `setNotFoundHandler`（未知游戏与路径也带头），点文件与穿越的 403 在作用域错误处理里改答 404；`Access-Control-Allow-Origin: *` 仍由作用域 `onSend` 加（一个固定头，不值得为它在 `/players/` 再挂一份 CORS 预检路由） | 手写 `onSend` 加四个头（用户裁定改用成熟插件）；helmet 直接用（`apps/server` 不直接依赖它，经 `@fastify/helmet` 取得 `contentSecurityPolicy`） |
| @fastify/swagger-ui | 6.1.4，MIT，2026-11-14；依赖 `@fastify/static` `^10.1.0`（解析为工作区已锁的 10.1.11，同一份）、fastify-plugin、rfdc、yaml、openapi-types | `apps/server`（只在本机 api 实例注册，agent 裁决，M4 第 2B 步；用户裁定「挂在 `/api/docs`，不影响现有接口」） | `routePrefix: "/api/docs"`，其余用默认值（`staticCSP` 关、`validatorUrl` 为 null，不向外部校验服务发请求）；路由全部 `schema.hide`，不进 OpenAPI，0040 ↔ OpenAPI 累计比对不受影响（测试断言 `/api/docs/json` 与 `/api/openapi.json` 相同、合同里没有 `/api/docs`）；局域网实例不注册（路由表快照测试） | Scalar、Redoc（需另起静态页或 CDN，fastify-zod-openapi 的文档示例与可选 peer 就是 swagger-ui） |
| phaser | 4.2.1，MIT，2026-07-09（已批准） | 各游戏 `player/` | 试玩器渲染（ADR-0029 §1，M4 调研）：在沙箱 iframe 里直接可用；Loader 依赖 `/players/**` 与 W 组的 CORS 头；逻辑测试用 `Phaser.HEADLESS` + jsdom，像素用 Playwright；高分屏缩放在实现时核对 | — |

- 二维码用 antd 6 自带的 `QRCode`，不装 qrcode.react（少一个依赖）。用法（ADR-0032 `PlayHost` 行，M4 调研）：显式 `color="#000"`、`bgColor="#fff"`（暗色主题下默认是反色码）；组件测试用 `type="svg"`；内容过长会抛 `RangeError`，由调用方保证 URL 长度。

**第 0 步要读到的实现层**（结论读完源码后补在本表「结论」列，不合格的依赖在第 1 步前换掉）：

| 依赖 | 要读到哪一层 | 结论 |
| --- | --- | --- |
| fast-png | `decode` 中 IHDR 解析与调用 fflate `inflate` 的位置：能否在解压前拿到宽高（不能则自读前 33 字节做 IHDR 预检）；解压有无输出上限；`encode` 是否确定（压缩级别固定、不写 `tIME` 与文本块）；调色板、16 位深度与 alpha 的输出形状 | **读过**：8.0.0 `src/png_decoder.ts`（50–119、134–175、207–250、291–304、323–392、539–574）、`src/helpers/decode_interlace_null.ts`（25–89）、`decode_interlace_adam7.ts`（12–74）、`convert_indexed_to_rgb.ts`、`png_encoder.ts`（22–24、54–72、112–158）；fflate 0.8.3 `esm/index.mjs` 中的 `Inflate`（1170–1210）与 `Unzlib`（1492–1520）。**实验**（脚本放在 scratchpad，只按路径引用包）：① **没有解压上限，PNG 炸弹有效**：IHDR 写 1×1、IDAT 放 1 GiB 零字节的 zlib 流（文件 1 MB），`decode` 不报错，返回 4 字节，耗时 2.7 s，峰值 RSS 3.27 GB，多出的数据被静默丢弃。`iCCP` 也走没有上限的 `unzlibSync`（100 KB 的文件解出 100 MB 配置文件）。IHDR 写 100000×100000 时，先按 `height × bytesPerLine` 分配内存，然后才失败。② **先解压、后校验 CRC**：每个 IDAT 一读到就整块 `push` 给 fflate（一次 `push` 会把整块输入解完）。CRC 默认不校验（`checkCrc` 默认 `false`），开了也要等这一块解压完才比对。fflate `Unzlib` 不校验 adler32。③ 不检查块顺序：IDAT 排在 IHDR 前面也能「解」出图。数据不足时报 `Unsupported filter: undefined`，不是明确的长度错误。④ **Adam7 隔行 + 位深 < 8 有缺陷**：每像素字节数按 `ceil(depth/8) × channels` 算，1 位灰度的隔行图要么报错，要么解出错误数据。Adam7 的 8 / 16 位往返结果正确。⑤ 多个 IDAT 能正确拼接。⑥ 输出形状：16 位返回 `Uint16Array`。调色板图 `channels = 1`，`data` 是索引，要再调 `convertIndexedToRgb`（有 tRNS 时出 RGBA，否则出 RGB）。灰度 / RGB 的 tRNS 只放进 `transparency` 字段，不并入像素。RGB 的 tRNS 按「值的个数 ≤ 像素数」校验，所以像素少于 3 个的合法图会被拒（缺陷）。⑦ `encode` **结果确定**：同一输入两次编码字节相同。只写 IHDR、（PLTE、tRNS）、单个 IDAT 和 IEND，不写 `tIME`，传了 `text` 才写文本块。滤波固定为 0。压缩级别默认 3，用 `{ zlib: { level } }` 修改。编码调色板时 tRNS 只写非 255 的项，顺序不对就会错位（缺陷；我们不编码调色板）。**`@erp4/sdk/png` 必须补的预检**（都在调用 `decode` 之前）：① 限制文件字节数。② 自己逐块遍历：签名；IHDR 必须是第一块且长度为 13；宽高 1–2048；位深与颜色类型的组合合法；压缩方法、滤波方法为 0；隔行只接受 0（或位深 ≥ 8 时才接受 1）；每块校验 CRC；IDAT 必须连续。③ 只保留 IHDR / PLTE / tRNS / IDAT / IEND，丢掉 iCCP、zTXt、iTXt 等其他辅助块。④ 用 fflate `Unzlib` 按 16 KB 切片喂 IDAT 并累计输出字节数，超过按 IHDR 算出的精确大小就中止，解完还必须正好等于这个大小。实验中同一个 1 GiB 炸弹在输出约 33 MB、耗时 103 ms 时中止。⑤ 把只含白名单块的缓冲交给 `decode(buf, { checkCrc: true })`。⑥ 输出统一成一种形状（例如 RGBA8：展开调色板、合入 tRNS、16 位降到 8 位），不把 fast-png 的多种形状暴露给游戏。⑦ 编码只开放 RGBA8，不传 `text`，固定 `zlib.level`。**仍推荐引入**：解码核心（反滤波、多 IDAT、16 位、调色板）可用，上面的缺陷都能在预检里绕开。预检约 100 行，比换库稳妥（按通行认知，pngjs、sharp 也没有「按 IHDR 限制解压量」的现成选项）。不用改裁决，但上表「用法」列要改成「自写逐块预检 + 限量解压」，只做 IHDR 预检不够。 |
| openai | 客户端构造时读取的环境变量全集（`readEnv` 的全部调用点）与显式传参能否逐个压掉；重试循环在 `maxRetries: 0` 下是否一次不重发；`timeout` 的实现与中止方式；是否自动给写请求加幂等头；`images.generate` 的响应形状（`b64_json`、`usage`）；错误类层次与状态码映射（连接错误、超时无状态码 → 结果未知） | **读过**：7.57.0 `src/client.ts`（523；548–682 构造函数；1044–1046；1652–1990 `makeRequest`；2103–2165 `fetchWithTimeout` 与 `shouldRetry`；2460–2477 请求头）、`src/internal/utils/env.ts`、`src/internal/shims.ts` 11–19、`src/core/error.ts` 4–141、`src/resources/images.ts` 121–168 与 493–590。全仓的 `readEnv` / `process.env` 只出现在 `client.ts`、`azure.ts`、`bedrock.ts`、`internal/bedrock.ts`、`providers/vertex.ts`。**实验**（本机 http 服务 + msw 3.0.8）：① **环境变量**：`OpenAI` 构造时读取 `OPENAI_BASE_URL`、`OPENAI_API_KEY`、`OPENAI_ADMIN_KEY`、`OPENAI_ORG_ID`、`OPENAI_PROJECT_ID`、`OPENAI_WEBHOOK_SECRET`、`OPENAI_LOG`、`OPENAI_CUSTOM_HEADERS`。前六个靠解构默认值实现，只在参数为 `undefined` 时才生效。显式传 `apiKey`、`baseURL`，再把 `organization`、`project`、`webhookSecret`、`adminAPIKey` 传成 `null`，就能全部压掉（实验确认；不传就会读到环境值）。`OPENAI_LOG` 靠显式传 `logLevel` 压掉。**`OPENAI_CUSTOM_HEADERS` 没有参数能关掉**（658–667 行，只有用 `provider` 或 X.509 凭据时才跳过），它的每一行都会并进所有请求头；在 `defaultHeaders` 里置 `null` 只能删掉已知名字的头。所以适配器构造前要断言这个变量不存在（存在就报错），或者 worker 只放行白名单里的环境变量。② **`maxRetries: 0`**：`#normalizeRetries` 接受 0。500、连接被断开、超时这三种情况都只发 1 次请求（默认 2 次重试时共发 3 次）。注意非法值（负数、小数）会静默回落成 2，要靠我们的配置校验保证传入的是 0。③ **超时与中止**：`timeout` 用内部 `AbortController` + `setTimeout` 实现，到点抛 `APIConnectionTimeoutError`。实验中响应头已到、响应体迟迟不结束时，也在 `timeout` 到点抛同一个错误。调用方传入的 `signal` 中止时抛的是 **`APIUserAbortError`**（不是超时错误）；如果用自己的截止信号，要按信号来源归类。Node 自带 fetch 等响应头的超时是 300 s，`timeout` 设得比它大时，会先收到 undici 的 `UND_ERR_HEADERS_TIMEOUT`（SDK 同样归为超时错误）。④ **不加幂等头**：`idempotencyHeader` 从未赋值（523、2468 行），额外的请求头只有 `x-stainless-*`（含 `x-stainless-retry-count`）和 UA。⑤ **错误分类**：`APIError.generate` 把 400/401/403/404/409/422/429 映射到各自子类，≥500 归为 `InternalServerError`。`APIConnectionError`、`APIConnectionTimeoutError`（继承前者）和 `APIUserAbortError` 的 `status` 都是 `undefined`，这三类映射为「结果未知」。⑥ **fetch**：用全局 `fetch`，但**在构造时就取值**（`this.fetch = options.fetch ?? getDefaultFetch()`）。实验中在 `server.listen()` 之前构造的客户端绕过了 msw，真的发出了请求；之后构造的才被拦截。适配器要显式传 `fetch: (url, init) => globalThis.fetch(url, init)`，或者保证 msw 先启动。⑦ **响应形状**：`images.generate` 返回 `ImagesResponse { created, data?: [{ b64_json?, url?, revised_prompt? }], usage?: { input_tokens, input_tokens_details: { image_tokens, text_tokens }, output_tokens, output_tokens_details?, total_tokens }, background?, output_format?, quality?, size? }`，`data` 和 `usage` 都是可选的。SDK **不在运行时校验响应**：实验中返回 `{"created":"x","data":"nope"}` 也照常 resolve，所以适配器必须用 zod 解析。**仍推荐引入**，按上面 ①⑥⑦ 给适配器加约束，不用改裁决。 |
| @fastify/static | 底层 `@fastify/send` 的路径规范化、`..`、符号链接与点文件处理；`setHeaders` 能否给每个响应加 CSP；同一进程两个 Fastify 实例各注册一次（`decorateReply`）；`fastify-plugin` 声明的 Fastify 版本范围是否覆盖 5.12.8；缓存头 | **读过**：10.1.11 `index.js`（43–228 注册；103–145 `decorateReply`；150–178 通配路由；270–420 `pumpSendToReply`；535–552 `setHeaders`；700–830 路径规范化与拼写检查；1090–1093 `fp` 声明），`@fastify/send` 4.2.1 `lib/send.js`（59；177–224 `normalizePath`；406 `fs.stat`；460–477；700–730 点文件）与 `lib/containsDotFile.js`。**实验**（fastify 5.12.8；`inject` 和原始 TCP 请求都试了，因为 `inject` 会先把 `..` 规范化掉）：① **兼容**：`fastify-plugin` 声明 `fastify: '5.x'`，在 5.12.8 上注册正常。② **路径**：`..`、`%2e%2e`、`..%2f`、`..%5c`、`/./`、`//`、`%00` 一律返回 403。大小写别名（macOS 上用 `G1` 访问 `g1`）会被拼写检查（逐段 `readdir` 比对）拦下，返回 403。**点文件默认 `dotfiles: 'allow'`**，必须显式设为 `'deny'`（实验中 `.env`、`%2eenv` → 403）。**符号链接会被跟随**（`send` 用的是 `fs.stat`）：根目录里指向外部的链接能读到外部文件（实验确认）。构建产物目录由我们自己写入，打包时拒绝符号链接即可。③ **CSP**：`setHeaders(reply, path, stat)` 收到的是 Fastify `reply`，只在文件响应（含 304）上调用，实验中 200 和 304 都带上了 CSP；403 / 404 不经过它。要让每个响应都带 CSP，就在该作用域加 `onSend` 钩子，否则只能接受错误响应（JSON）不带 CSP。④ **多实例**：两个独立的 Fastify 实例各注册一次没有问题。同一个实例注册两次会报 `FST_ERR_DEC_ALREADY_PRESENT`（`sendFile` 装饰器重复），第二次传 `decorateReply: false` 或放进兄弟封装作用域即可。⑤ **目录**：不带尾斜杠的目录地址（`/players/g1`）直接返回 `index.html`，不重定向，页面里的相对路径就会按 `/players/` 解析。所以试玩器入口链接一律带尾斜杠，或者构建时用绝对 base。⑥ **缓存头**：默认 `public, max-age=0`，并带 ETag 和 Last-Modified（可用 `maxAge`、`immutable`、`cacheControl: false` 调整）。**仍推荐引入**。配置约束：`dotfiles: 'deny'`、带 prefix、需要时传 `decorateReply: false`、CSP 用 `setHeaders` 或 `onSend` 加。 |
| @fastify/cors | `fastify-plugin` 包装对封装作用域的影响（只作用于注册它的子作用域）；预检 `OPTIONS` 路由注册在哪个作用域、`strictPreflight`；`origin: "null"` 字符串的匹配；不在 `allowedHeaders` 里的请求头是拒绝还是只不回显 | **读过**：11.4.3 `index.js`（9–21 默认值；44–89 注册；159–217 处理流程；219–309 响应头与来源匹配；311–314 `fp` 声明 `fastify: '5.x'`）。**实验**（fastify 5.12.8）：① **钩子作用域**：`fastify-plugin` 跳过封装，钩子和 `OPTIONS` 路由都挂在调用 `register(cors)` 的那个作用域上。钩子确实只在该作用域生效：作用域外的 `POST`、`GET` 不带任何 CORS 头。② **但 `OPTIONS '*'` 路由进的是全局路由表**：作用域没有 prefix 时路径就是 `/*`，作用域外的写接口 `OPTIONS /api/items` 和不存在的 `/nope` 都返回 204 并带 CORS 头（钩子跟着这条路由一起运行）。浏览器仍会因方法或请求头不在允许列表里而拒绝，所以不算越权，但违背了「只在 W 组生效」。**解决办法：W 组作用域必须带 prefix**。prefix 是按字符串前缀拼的，`/play` 会拼成 `/play*` 并匹配到 `/playground`（实验确认），所以要选一个不会成为其他路由字符串前缀的段（例如以 `/` 结尾的独立一段）。同一应用里两个无 prefix 的作用域各注册一次，会直接报 `FST_ERR_DUPLICATED_ROUTE`，启动失败，属于显式报错。③ **`origin: "null"`（字符串）不做匹配**：字符串选项会原样写进 `Access-Control-Allow-Origin`（284–287 行）。实验中 `Origin: http://evil` 也收到了 `ACAO: null`，而且不加 `Vary: Origin`。要按来源匹配，就写成 `origin: ["null"]`：数组只在相等时回显，并加 `Vary: Origin`；不匹配时预检仍返回 204，只是不带 ACAO，浏览器会拒绝。④ **`strictPreflight`** 默认 `true`：缺 `Origin` 或 `Access-Control-Request-Method` 的 OPTIONS 返回 400。⑤ **`methods`、`allowedHeaders` 只在响应头里宣告**：请求方法或请求头不在列表里的预检，服务端不拒绝，照样返回 204；`allowedHeaders` 为 `null` 时会回显请求的头。这些限制由浏览器执行，**服务端授权（令牌校验）不能依赖 CORS**。不需要预检的简单请求（例如 `text/plain` 的 POST）不受 CORS 拦截；W 组只开 `GET`，写接口在作用域外，靠鉴权和 `Content-Type` 校验挡住。**仍推荐引入**。约束：W 组作用域带专用 prefix、`origin: ["null"]`、`methods: ['GET']`、`allowedHeaders: ['Authorization']`、保留 `strictPreflight`。上表「用法」列里的 `Origin: null` 要落实成数组写法。 |
| @fastify/helmet | 能否只在指定作用域（`/players/**` 静态与网关）生效；CSP 配成 `sandbox allow-scripts` 的写法；错误响应（403 / 404）是否也带头；会不会和 swagger-ui 页面自带的 CSP 冲突 | **读过**：13.2.0 `index.js`（7–80 注册与两个 `onRequest` 钩子；82–97 `reply.helmet`；99–134 `buildHelmetOnRoutes`；146–153 `fp` 声明 `fastify: '5.x'` 与默认导出上挂的 `contentSecurityPolicy`）、`types/index.d.ts`；helmet 8.3.0 `index.cjs`（14–26 默认 CSP 指令；44–110 `parseDirectives`；134–155 CSP 中间件；342–537 各头的开关与默认值）。**实验**（fastify 5.12.8 + @fastify/static 10.1.11，`inject`）：① **作用域**：`fp` 跳过封装，钩子挂在注册它的那个作用域；在 `/players/` 作用域注册后，作用域外的 `/api/x` 与根 404 不带任何 helmet 头。② **写法**：helmet 默认强制 `default-src`，要得到恰好 `sandbox allow-scripts` 须 `useDefaults: false` 且 `defaultSrc` 设为 `contentSecurityPolicy.dangerouslyDisableDefaultSrc`；该对象运行时只挂在默认导出上（153 行），类型声明却放在具名导出 `fastifyHelmet` 上，取用时按默认导出转型。默认还会加 `X-Frame-Options: SAMEORIGIN`、`Cross-Origin-Resource-Policy: same-origin`、`Cross-Origin-Opener-Policy`、`Origin-Agent-Cluster`、HSTS 等，须逐个关掉。③ **错误响应**：头在 `onRequest` 里直接 `res.setHeader` 写到原始响应上，200、304、`@fastify/static` 的 403（点文件）与 404（文件不存在，`callNotFound`）都带上；但 prefix 下**没有匹配路由**的路径走根的 404 处理，不经作用域钩子，所以作用域要自己 `setNotFoundHandler`（之后未知游戏、`/players/` 本身都带头）。根作用域的 `onRequest`（`Host` 校验）先于 helmet 拒绝的请求不带 helmet 头（只有 `onSend` 钩子还会运行），这类响应是守卫的 400 problem+json，接受。④ **swagger-ui**：不冲突——helmet 只在 `/players/` 作用域；swagger-ui 的 CSP 只在 `staticCSP` 开启时由它自己封装作用域的 `onSend` 加。**引入**，用法见上表 |
| @fastify/swagger-ui | 注册的路由是否默认对 OpenAPI 隐藏；与 `@fastify/swagger` 9.9.5、fastify 5.12.8 的兼容；静态资源与 CSP（`staticCSP`） | **读过**：6.1.4 `index.js`（8–33：`fp` 声明 `fastify: '5.x'`、`dependencies: ['@fastify/swagger']`，按 `routePrefix` 注册子插件）、`lib/routes.js`（13–43 `staticCSP`；56–188 全部路由；190–214 静态资源）、`lib/swagger-initializer.js`（42–58）；`@fastify/swagger` 9.9.5 `lib/spec/openapi/index.js` 32–47 与 `lib/util/should-route-hide.js`；fastify-zod-openapi 5.7.0 `lib/index.cjs` 37、216；`@fastify/static` 10.1.11 `index.js` 86–90。① **隐藏**：`/`、`/static/index.html`、`/static/swagger-initializer.js`、`/json`、`/yaml` 与主题文件路由都写死 `schema: { hide: true }`；静态资源经 `@fastify/static`（`decorateReply: false`），其通配路由默认 `schema.hide = opts.schemaHide ?? true`。`@fastify/swagger` 先跑 `transform` 再按 `schema.hide` 跳过，fastify-zod-openapi 的 `onRoute` 与 `transform` 对隐藏路由原样放过，所以文档不变（实验：注册前后 `paths` 相同）。② **兼容**：要求同一实例先注册 `@fastify/swagger`（我们的 `createHttpServer` 带 `openapi` 时已注册）；`@fastify/static` 依赖解析到工作区同一份 10.1.11；fastify-zod-openapi 把 swagger-ui `^5.0.1 \|\| ^6.0.0` 列为可选 peer，README 的示例就是这一组合。③ **CSP**：`staticCSP` 默认关，不加 CSP；`true` 时生成的策略含 `upgrade-insecure-requests`，在明文 HTTP 的本机地址上会把子资源升级成 HTTPS，所以不开。`/json` 直接返回 `fastify.swagger()`。`validatorUrl` 默认 null，不请求外部校验服务；logo 以 data URI 内联。④ **守卫**：路由在根作用域之下，本机访问守卫（`Host`）照常生效。**引入**，用法见上表 |
| phaser | 在 `sandbox="allow-scripts"` 的不透明源 iframe 与 CSP sandbox 下：启动时是否访问 `localStorage` / `document.cookie`（会抛 `SecurityError`）；从 `fetch` 得到的 Blob 加载纹理是否污染 canvas；渲染器选择与高分屏缩放 | **读过**：4.2.1 `src/device/Features.js` 80–96、`src/input/touch/TouchManager.js` 328–351、`src/input/mouse/MouseManager.js` 486–500、`src/core/Config.js` 291、539、567–579、`src/loader/filetypes/ImageFile.js` 60–131、`src/loader/XHRLoader.js` 24–90、`src/loader/File.js` 570–600、`src/core/CreateRenderer.js` 30–60、`tests/TESTING.md`、`tests/helper.js` 53–85。全仓搜 `localStorage`、`sessionStorage`、`document.cookie`、`indexedDB`，只有 `Features.js` 一处。**实验**（Playwright 1.65.1 Chromium：宿主页嵌入 `sandbox="allow-scripts"` 的 iframe，iframe 文档另带 `CSP: sandbox allow-scripts`，加载 `dist/phaser.min.js`，CANVAS 和 WEBGL 各跑一次）：① **存储与启动**：确认是不透明源（`self.origin === "null"`，直接访问 `localStorage`、`document.cookie` 都抛 `SecurityError`）。Phaser 唯一的存储访问是启动时探测 `localStorage.getItem`，包在 try/catch 里。`window.top.addEventListener` 也包在 try/catch 里，失败就退回 `window`（也可以设 `input.windowEvents: false`，完全不碰它）。两种渲染器都启动成功，没有未捕获错误，不需要额外配置。② **Loader**：默认 `imageLoadType: 'XHR'`，流程是 XHR 取 blob → `URL.createObjectURL` → `Image`，请求带 `Origin: null`。服务端回 `ACAO: null` 时纹理加载成功；不回时进入 `loaderror`，并按 `loader.maxRetries`（默认 2）一共请求 3 次。③ **fetch 绕行**：fetch → blob → `Image` → `textures.addImage` 可行。渲染后调用 `canvas.toDataURL()` 不抛错，说明 CANVAS 和 WEBGL 下 canvas 都没有被污染。服务端不回 CORS 头时 fetch 直接失败、拿不到数据，不会出现「拿到了但污染了 canvas」的情况。所以不需要绕开 Loader：W 组回了 `ACAO: null` 之后，用 Loader 或 fetch 都行。要带 `Authorization`，就用 Loader 的 `xhrSettings.headers`（XHRLoader 60–65 行）或者自己 fetch。`loader.crossOrigin` 只影响 `Image` 元素的属性，对 blob URL 没有作用。④ **无头测试**：Phaser 自己的测试用 jsdom + canvas / WebGL 上下文桩 + `Image` 桩 + `type: Phaser.HEADLESS`（`banner: false`、`audio.noAudio`）。这样能测场景逻辑和对象状态，测不了像素；像素和渲染器行为用 Playwright 真浏览器测。高分屏缩放没有在实验里覆盖（4.x 的 `Config` 里已经没有 `resolution` 选项，靠 Scale Manager 和 CSS 处理），留到实现试玩器时用截图核对。**仍推荐**（已批准），不用改裁决。 |
| antd `QRCode` | jsdom 下的渲染方式（`type="svg"` 才能在组件测试里断言） | **读过**：antd 6.7.2 `es/qr-code/index.js`（15–131）、`interface.d.ts`；底层 `@rc-component/qrcode` 2.0.0 的 `es/utils.js`（默认值）、`es/hooks/useQRCode.js`、`es/QRCodeCanvas.js` 50–62、`es/libs/qrcodegen.js` 344。① **默认值**：`type='canvas'`、`size=160`、`errorLevel='M'`（可选 L/M/Q/H）、`color=token.colorText`、**`bgColor='transparent'`**、`bordered=true`。底层 `marginSize` 默认 0，静区靠外层 div 的内边距。暗色主题下前景是浅色、背景透明，会变成反色码，不少扫码器识别不了，所以要显式传 `color="#000"`、`bgColor="#fff"`。② **`status`**：取值 `active` / `expired` / `loading` / `scanned`；非 `active` 时盖一层遮罩和本地化文字，`expired` 时带「刷新」按钮并回调 `onRefresh`，可以用 `statusRender` 自定义。③ **边界**：`value` 为空时返回 `null`。内容超出容量时，qrcodegen 在渲染过程中抛 `RangeError('Data too long')`，组件内部没有兜底。试玩地址很短，这不构成问题，但不要把长令牌塞进码里。④ **jsdom**：`type='canvas'` 时 `getContext('2d')` 返回 `null`，组件直接 return，只渲染一个空 canvas；`type='svg'` 输出 `<svg>` + `<path>`，组件测试用 svg 断言（或者断言传入的 `value`）。⑤ **能否替代 qrcode.react**：它内部就是 qrcode.react 的移植（源码注释写明出处，用同一套 qrcodegen），能力覆盖我们的需求，**可以替代 qrcode.react，维持「不另装」的裁决**。 |

### M5 依赖（agent 裁决，M5；M5 调研，2026-11-29）

读到实现层并做过实验（实验代码在会话临时目录，未入库）。版本按 pnpm 发布时长策略只选发布满两周的版本。

| 依赖 | 版本 / 许可 / 发布日期 | 位置 | 实现与实验 | 结论 |
| --- | --- | --- | --- | --- |
| croner | 11.0.1，MIT，2026-11-14 | `modules/schedules` 与 `apps/web`，两端同一精确版本、同一个封装函数（ADR-0017） | 读 `dist/croner.d.ts` 1–8、244–320、655–672 行：本地时间换 UTC 用 `Intl` 探测时差，分单一 / 重复 / 跳过三种情形；日与星期默认「或」（`domAndDow: true` 才是「且」）；5 段模式下 `@daily` 等昵称可用，`@every` / `@reboot` 报错；非法表达式抛 `TypeError` / `RangeError`；`nextRun(after)` 不含 `after`、去掉毫秒；接受 `L` `#` `W` `?`；10 与 11 的夏令时结果不同（所以两端必须同一版本）；压缩后 32 KB、gzip 10 KB；jsdom 与 Node 结果一致 | 采用；选项固定 `{ mode: "5-part", domAndDow: false, fixedTimeRule: "single-value" }`。放弃自写 cron（组装优先）与 DBOS 的 `TimeMatcher`（服务端内部实现、方言不同） |
| DBOS 动态定时 | 已有 5.7.0 | — | 读 `scheduler/scheduler.js` 47–55、76–113、195–255、281–321、351–358、363–400、416 行，`scheduler/crontab.js` 21–36、317、336–341、456–571 行，`dbos.js` 1991、2021–2028、2082 行 | 只用于引擎每分钟 tick；用户定时不用（ADR-0017 备选方案） |
| microdiff | 1.6.0，MIT，2026-08-02，无依赖 | `modules/audit` | 读 `dist/index.js` 全部约 70 行：输出带 `oldValue` / `value`，类型 `CREATE` / `REMOVE` / `CHANGE`；数组按下标；类型变化记一条 `CHANGE`；NaN 用 `Object.is` 比较；路径是数组、不转义；遇 `__proto__` 键算错（已知边界，ADR-0021 §3） | 采用，加约 15 行适配（数组整体化、RFC 6901 转义）。放弃 jsondiffpatch 0.7.7（自有 delta 格式，转 JSON Patch 丢旧值，NaN 变 `null`，292 KB）、fast-json-patch 3.1.1（无旧值）、rfc6902 5.4.0（无旧值，数组按 LCS） |
| papaparse（服务端） | 5.7.1，MIT（已在 `apps/web`，见 M3 依赖） | 加到 `modules/audit` | 读 `papaparse.js` 208、296–300、367–402 行：Node 下分批 `unparse` 可行（首批带表头，之后 `header: false`，批间补 `\r\n`，开头写 BOM）；`escapeFormulae` 正则扩为 `/^[=+\-@\t\r＝＋－＠]/` | 采用：一类能力一个库。放弃 csv-stringify 6.9.0：设了 `record_delimiter` 后含换行的字段不加引号（实验复现），且前端已用 papaparse |
| cronstrue | 3.39.0，MIT，2026-11-09 | `apps/web`（可选） | `zh_CN` 能描述试过的 10 个表达式，有少量多余空格；24.5 KB + 语言包 5 KB | 可选：「高级」手写 cron 时显示中文描述；不引入时只显示未来 5 次。**最终未引入**（M5 实施）：前端用自写的表单状态 ↔ cron 互转函数生成中文描述（`describeRule`，只覆盖表单能表达的形状），手写 cron 只显示未来 5 次 |
| dayjs | 1.11.23，MIT | `apps/web` 显式依赖（原为 antd 的传递依赖） | antd 6 的 `DatePicker` / `TimePicker` / `RangePicker` 以 dayjs 对象为值，官方文档指定的配套库；修改定时回显一次性时刻、操作记录的时间区间回显都要在页面里构造 dayjs 值，不能再依赖传递依赖（pnpm 严格隔离下直接 import 传递依赖会失败） | 采用（M5 实施补登）；版本与 antd 解析到的同一份，不另引日期库 |
| fflate（服务端测试） | 0.8.3，MIT（已是 `@erp4/platform` 运行时依赖） | 加为 `@erp4/server` 的 devDependency | e2e 校验件导出（I10）的 ZIP：用 `unzipSync` 读条目名与字节，替换 e2e 里自写的 ZIP 读取工具（提交 8bc837a） | 采用（M5 实施补登）：一类能力一个库，与运行时写 ZIP 同一个库 |

### 报告图表依赖（用户 2026-12-03「按建议」）

报告新增 `CHART` 块（ADR-0023 §2）后，前端需要图表库。调研由子 agent 实测：npm registry 查版本，scratchpad 安装，esbuild 打包量体积，jsdom 实测渲染；实验代码未入库。

| 依赖 | 版本 / 许可 / 发布日期 | 位置 | 实现与实验 | 结论 |
| --- | --- | --- | --- | --- |
| echarts（含 zrender） | 6.1.0，Apache-2.0（zrender 6.1.0，BSD-3-Clause），2026-05-19 | `apps/web`，只在 `ChartView` 里用 | ① **按需引入**：`echarts/core` + `use([LineChart, ScatterChart, BarChart, GridComponent, TooltipComponent, LegendComponent, MarkAreaComponent, MarkLineComponent, AriaComponent, SVGRenderer])`；按需版 gzip 215 KB（全量 396 KB），所以 `ChartView` 用 `React.lazy` 懒加载，只在报告里有图时才下载。② **生命周期**：`init(el, theme, opts)` 绑定 DOM，卸载必须 `dispose()`；`setOption` 默认深合并，报告整份下发，所以用 `notMerge: true`。③ **尺寸**：库内没有 ResizeObserver，`width/height: 'auto'` 只在 init 时读一次，所以自己用 `ResizeObserver` 调 `resize()`。④ **渲染器**：点数 ≤ 2000，用 SVG（内存小、缩放清晰）；jsdom 下 Canvas 渲染器报错（`getContext` 为 null），SVG 渲染器给固定宽高即可渲染，`aria-label` 也能断言。⑤ **主题**：6.x 有实例方法 `setTheme`，暗色切换不必重建；主题对象由 antd `theme.useToken()` 生成（分类色板取 ADR-0035 §2、文字与轴线取 token、背景透明）。⑥ **无障碍**：`aria.enabled` 生成容器 `aria-label`，描述用块的 `summary` | 采用。不用 `echarts-for-react` 3.1.0（多 3 个传递依赖：`size-sensor`、`fast-deep-equal` 等；class 组件；发布间隔不规律），自写约 60 行 hook（init / dispose、`setOption`、`setTheme`、ResizeObserver），与官方示例写法一致。放弃 AntV G2 5.4.9 / `@ant-design/plots` 2.6.8（G2 自身 gzip 426 KB；默认 Canvas，jsdom 需另配 SVG 渲染器；plots 一年未发版）；Recharts 3.11.3 最轻（126 KB）且声明支持 React 19，但无子弹图、组件树式写法要把数据块译成 JSX，`ResponsiveContainer` 在 jsdom 量不到尺寸，列为备选 |

- 测试：「数据块 → ECharts option」写成纯函数，单元测试断言 option（主测法）；少量组件测试在 jsdom 下用 SVG 渲染器断言 `aria-label` 与图形存在；布局交给 Playwright。tooltip 等交互不在 jsdom 测。

- 时区：服务端以 `new Intl.DateTimeFormat("en", { timeZone })` 能否构造校验；Node 的 `Intl.supportedValuesOf("timeZone")` 不含 `UTC`、`Asia/Kolkata`，只用于前端下拉（另补 `UTC`，ADR-0017 §2）。
- 自研登记（交付说明用）：定时扫描与判定表；差异整形（约 15 行）；回收站归并分页、同批排序与保存点；审计导出流；全平台锁序规则。

### MCP 依赖（用户 2026-12-06「按建议」，ADR-0027 §8）

| 依赖 | 版本 / 许可 / 发布日期 | 位置 | 实现与实验 | 结论 |
| --- | --- | --- | --- | --- |
| @modelcontextprotocol/sdk | 1.32.2，MIT，2026-10-23；Node ≥ 18；zod 为 `^3.25 \|\| ^4.0`（与仓库 zod 4.6.7 同一份） | 只在 `apps/cli`（`src/mcp.ts` 与 `main.ts` 的 stdio 接线） | 读 1.32.2 源码：① 低层 `Server.setRequestHandler` 只按 `CallToolResultSchema` 校验结果形状，`inputSchema` / `outputSchema` 可以原样透传 JSON Schema；高层 `McpServer.registerTool` 只收 zod，且把未知工具等一切失败转成 `isError`，与规范「未知工具是协议错误」不一致，所以用低层；② `StdioServerTransport` 不监听标准输入结束，命令自己在 `end` / `close` / SIGINT / SIGTERM 时关闭服务器；③ 测试用 SDK 自带的 `InMemoryTransport` 连 `Client` | 采用，锁精确版本。传递依赖 61 个（express、hono、ajv、jose 等，服务端传输与鉴权用，stdio 不加载），只装在 CLI，api 与 worker 不受影响。放弃自写 JSON-RPC（初始化协商、版本、取消、分页都要跟规范走）；main 分支 2.0.0-alpha 改为 Apache-2.0 且未发布正式版，不用 |

### 可读性依赖（用户 2026-12-04 采纳方案 B：本机 CLIP 零样本打分）

| 依赖 | 版本 / 许可 / 发布日期 | 位置 | 实现与实验 | 结论 |
| --- | --- | --- | --- | --- |
| @huggingface/transformers | 4.3.2，Apache-2.0，2026-10-27 | `modules/images`（只在 `infrastructure/clip-matcher.ts` 与下载脚本里用） | 调研时用 3.7.6 跑完 558 张图的零样本打分，再用 4.3.2 的 `pipeline("zero-shot-image-classification")` 加合并模型重跑。本机缓存上加载约 0.3 s，单张推理约 20 ms。实现要点（对抗审查读 4.3.2 源码并实测）：① 修订号不是 `main` 时，缓存键是 `<repo>/<revision>/<file>`（`src/utils/hub.js`），所以运行时按绝对目录加载，不依赖缓存布局；② 本地缺文件抛 `ModelFileNotFoundError`；③ `FileCache.put` 先写临时文件再改名；④ `env` 是进程全局单例 | 采用，锁精确版本 |
| 传递依赖 | onnxruntime-node 1.30.0（MIT，约 292 MB；内含 darwin-arm64、linux-x64/arm64、win32-x64/arm64 的 CPU 二进制，没有 darwin-x64）；onnxruntime-web 1.31.0-dev（MIT，预发布，约 143 MB，Node 下不用）；sharp ^0.35（Apache-2.0，预编译包经可选依赖安装）；@huggingface/tokenizers、@huggingface/jinja（MIT） | 同上 | onnxruntime-node 的安装脚本只为 CUDA 下载额外文件，CPU 不需要；在 `pnpm-workspace.yaml` 的 `allowBuilds` 里写 `onnxruntime-node: false`、`sharp: false` | 接受；磁盘约 480 MB，写进交付说明 |
| 模型 `Xenova/clip-vit-base-patch32` | 修订号 6b7c523（2026-10-28），模型卡 `license: mit`；上游 openai/CLIP 仓库 MIT；OpenAI 模型卡把任何部署用途列为超出范围 | `var/models/`，由 `./run.sh models` 下载 | 合并模型 q8 约 154 MB | 只用作开发期内部的参考读数（ADR-0019 §16）。放弃 MobileCLIP：`LICENSE_MODELS` 仅限研究用途。放弃直接调用 onnxruntime-node：要自写 CLIP 的分词与归一化，而 Transformers.js 是官方实现 |

### 音频依赖（3a 三项用户 2026-12-13 同意，ADR-0042 §11）

M11 阶段 3a（`audio`）：Lyria 与 TTS 用官方 SDK `@google/genai` 3.6.1（Apache-2.0，2026-11-18），只在 `@erp4/platform/gemini`；入口是 Interactions API `client.interactions.create`（REST `POST /v1beta/interactions`；3c 起，ADR-0042 §7）：SDK 的重试与续传全部关掉——`maxRetries: 0`、不自动续传、`store: false`、不用后台（background），重试只由 Job 引擎决定；用 msw 测 503 只发 1 次；响应用 zod 解析。理由：官方文档只在 Interactions 入口写了 Lyria 与 TTS，`models.generateContent` 没有 Lyria 的文档。依赖仍是同一个 `@google/genai`，不新增依赖；3a 落地的代码用的是 `models.generateContent`，`modules/audio/domain/models.ts` 里写着它的注释在 3c 块 1 随入口一起改。模型返回 MP3、导入的音频为 MP3 或 OGG 时在游戏 Job 里解码（`mpg123-decoder` 1.0.3、`@wasm-audio-decoders/ogg-vorbis` 0.1.20，均为 MIT 封装，只在 `@erp4/sdk/audio`；解码出错放在返回的 `errors` 里，见到即失败）。要求 JS 或内联 WASM，不用 ffmpeg 等外部二进制；锁精确版本，实现时读源码与实测的结论补进本节。重采样自写（多相窗函数 sinc）：只有「任意采样率到 48 kHz」一种用法，确定性要自己守住。MP3 编码器在阶段 3b 另行准入。

| 用途 | 候选 | 已知许可（准入时复核） |
| --- | --- | --- |
| MP3 解码 | `mpg123-decoder`（wasm-audio-decoders） | 封装 MIT；mpg123 为 LGPL-2.1 |
| OGG Vorbis 解码 | `@wasm-audio-decoders/ogg-vorbis` | 封装 MIT；libvorbis 为 BSD-3 |
| MP3 编码 | `@breezystack/lamejs`（纯 JS）；`@mediabunny/mp3-encoder`（LAME 编译成 WASM） | LGPL-3.0；封装 MPL-2.0、LAME 部分 LGPL |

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
