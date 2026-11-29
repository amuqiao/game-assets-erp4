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
| fast-png | 8.0.0，MIT，2025-12-18；依赖 fflate `^0.8.2`（工作区已锁 0.8.3）、iobuffer `^6.0.1`（MIT） | `packages/sdk`（子路径 `@erp4/sdk/png`） | fast-png 没有解压上限，不能只做 IHDR 预检（M4 调研）。`@erp4/sdk/png` 的做法（ADR-0027 §5）：① 自写逐块预检——IHDR 必须第一块、宽高 1–2048、每块校验 CRC、只保留 IHDR / PLTE / tRNS / IDAT / IEND；② 用 fflate `Unzlib` 按 16 KB 切片累计解压，超过按 IHDR 算出的精确大小即中止；③ 再交给 `decode(..., { checkCrc: true })`，输出统一成 RGBA8（16 位、调色板、tRNS 都并入）；④ 位深 < 8 的隔行图明确拒绝；⑤ 编码只写 RGBA8 / RGB8，固定 `zlib.level`，同像素同字节 | pngjs（基于 Node 流的 API）、sharp（原生二进制，功能远超所需）——通行认知，未读实现；fast-png 是纯 TS、基于 TypedArray，线程池里可直接用 |
| openai | 7.57.0，Apache-2.0，2026-11-13；Node `>=22`；peer 依赖全部可选（不装） | `modules/images`（OpenAI 适配器） | `images.generate`（ADR-0019 §2，M4 调研）：显式传 `apiKey`、`baseURL`、`logLevel`，`organization`、`project`、`webhookSecret`、`adminAPIKey` 传 `null`；构造前断言环境里没有 `OPENAI_CUSTOM_HEADERS`，有则拒绝启动并报配置问题；显式传 `fetch: (u, i) => globalThis.fetch(u, i)`，保证 msw 能拦截；`maxRetries: 0` 由配置校验保证合法；响应一律用 zod 解析；`APIUserAbortError` 与 `APIConnectionTimeoutError` 分开归类（都算结果未知），4xx（除 408）算明确拒绝 | 7.58.0–7.65.0 发布不满两周；直接 `fetch` 自写（要自己维护错误分类与响应形状，违反组装优先） |
| @fastify/static | 10.1.11，MIT，2026-11-13 | `apps/server`（host 在封装作用域里注册插件，依赖声明在使用方；模块只登记路由，agent 裁决，M4 第 1 步） | 托管试玩器构建产物 `/players/<game_id>/**`，本机与局域网两个 Fastify 实例各注册一次（ADR-0029 §1、§3，M4 调研）：`dotfiles: 'deny'`；打包时拒绝符号链接；入口链接带尾斜杠；`onSend` 统一加头（含 403 / 404）；同一实例第二次注册传 `decorateReply: false` | 10.1.12、11.0.0 发布不满两周；自写静态文件路由（路径规范化与缓存头要自己做） |
| @fastify/cors | 11.4.3，MIT，2026-11-13 | `apps/server`（host 在封装作用域里注册插件，依赖声明在使用方；模块只登记路由，agent 裁决，M4 第 1 步） | 只在 W 组路由带专用 prefix 的封装作用域注册（ADR-0029 §3，M4 调研）：`origin: ["null"]`（数组）、`methods: ['GET']`、`allowedHeaders: ['Authorization']`、保留 `strictPreflight`。CORS 不是服务端防线（`methods` / `allowedHeaders` 只写进响应头，服务端不拒绝），鉴权靠令牌；写请求的防线仍是 `X-Client` 不被放行，测试断言 POST 带 `X-Client` 的预检失败 | 手写 `onRequest` 钩子（预检细节易漏） |
| phaser | 4.2.1，MIT，2026-07-09（已批准） | 各游戏 `player/` | 试玩器渲染（ADR-0029 §1，M4 调研）：在沙箱 iframe 里直接可用；Loader 依赖 `/players/**` 与 W 组的 CORS 头；逻辑测试用 `Phaser.HEADLESS` + jsdom，像素用 Playwright；高分屏缩放在实现时核对 | — |

- 二维码用 antd 6 自带的 `QRCode`，不装 qrcode.react（少一个依赖）。用法（ADR-0032 `PlayHost` 行，M4 调研）：显式 `color="#000"`、`bgColor="#fff"`（暗色主题下默认是反色码）；组件测试用 `type="svg"`；内容过长会抛 `RangeError`，由调用方保证 URL 长度。

**第 0 步要读到的实现层**（结论读完源码后补在本表「结论」列，不合格的依赖在第 1 步前换掉）：

| 依赖 | 要读到哪一层 | 结论 |
| --- | --- | --- |
| fast-png | `decode` 中 IHDR 解析与调用 fflate `inflate` 的位置：能否在解压前拿到宽高（不能则自读前 33 字节做 IHDR 预检）；解压有无输出上限；`encode` 是否确定（压缩级别固定、不写 `tIME` 与文本块）；调色板、16 位深度与 alpha 的输出形状 | **读过**：8.0.0 `src/png_decoder.ts`（50–119、134–175、207–250、291–304、323–392、539–574）、`src/helpers/decode_interlace_null.ts`（25–89）、`decode_interlace_adam7.ts`（12–74）、`convert_indexed_to_rgb.ts`、`png_encoder.ts`（22–24、54–72、112–158）；fflate 0.8.3 `esm/index.mjs` 中的 `Inflate`（1170–1210）与 `Unzlib`（1492–1520）。**实验**（脚本放在 scratchpad，只按路径引用包）：① **没有解压上限，PNG 炸弹有效**：IHDR 写 1×1、IDAT 放 1 GiB 零字节的 zlib 流（文件 1 MB），`decode` 不报错，返回 4 字节，耗时 2.7 s，峰值 RSS 3.27 GB，多出的数据被静默丢弃。`iCCP` 也走没有上限的 `unzlibSync`（100 KB 的文件解出 100 MB 配置文件）。IHDR 写 100000×100000 时，先按 `height × bytesPerLine` 分配内存，然后才失败。② **先解压、后校验 CRC**：每个 IDAT 一读到就整块 `push` 给 fflate（一次 `push` 会把整块输入解完）。CRC 默认不校验（`checkCrc` 默认 `false`），开了也要等这一块解压完才比对。fflate `Unzlib` 不校验 adler32。③ 不检查块顺序：IDAT 排在 IHDR 前面也能「解」出图。数据不足时报 `Unsupported filter: undefined`，不是明确的长度错误。④ **Adam7 隔行 + 位深 < 8 有缺陷**：每像素字节数按 `ceil(depth/8) × channels` 算，1 位灰度的隔行图要么报错，要么解出错误数据。Adam7 的 8 / 16 位往返结果正确。⑤ 多个 IDAT 能正确拼接。⑥ 输出形状：16 位返回 `Uint16Array`。调色板图 `channels = 1`，`data` 是索引，要再调 `convertIndexedToRgb`（有 tRNS 时出 RGBA，否则出 RGB）。灰度 / RGB 的 tRNS 只放进 `transparency` 字段，不并入像素。RGB 的 tRNS 按「值的个数 ≤ 像素数」校验，所以像素少于 3 个的合法图会被拒（缺陷）。⑦ `encode` **结果确定**：同一输入两次编码字节相同。只写 IHDR、（PLTE、tRNS）、单个 IDAT 和 IEND，不写 `tIME`，传了 `text` 才写文本块。滤波固定为 0。压缩级别默认 3，用 `{ zlib: { level } }` 修改。编码调色板时 tRNS 只写非 255 的项，顺序不对就会错位（缺陷；我们不编码调色板）。**`@erp4/sdk/png` 必须补的预检**（都在调用 `decode` 之前）：① 限制文件字节数。② 自己逐块遍历：签名；IHDR 必须是第一块且长度为 13；宽高 1–2048；位深与颜色类型的组合合法；压缩方法、滤波方法为 0；隔行只接受 0（或位深 ≥ 8 时才接受 1）；每块校验 CRC；IDAT 必须连续。③ 只保留 IHDR / PLTE / tRNS / IDAT / IEND，丢掉 iCCP、zTXt、iTXt 等其他辅助块。④ 用 fflate `Unzlib` 按 16 KB 切片喂 IDAT 并累计输出字节数，超过按 IHDR 算出的精确大小就中止，解完还必须正好等于这个大小。实验中同一个 1 GiB 炸弹在输出约 33 MB、耗时 103 ms 时中止。⑤ 把只含白名单块的缓冲交给 `decode(buf, { checkCrc: true })`。⑥ 输出统一成一种形状（例如 RGBA8：展开调色板、合入 tRNS、16 位降到 8 位），不把 fast-png 的多种形状暴露给游戏。⑦ 编码只开放 RGBA8，不传 `text`，固定 `zlib.level`。**仍推荐引入**：解码核心（反滤波、多 IDAT、16 位、调色板）可用，上面的缺陷都能在预检里绕开。预检约 100 行，比换库稳妥（按通行认知，pngjs、sharp 也没有「按 IHDR 限制解压量」的现成选项）。不用改裁决，但上表「用法」列要改成「自写逐块预检 + 限量解压」，只做 IHDR 预检不够。 |
| openai | 客户端构造时读取的环境变量全集（`readEnv` 的全部调用点）与显式传参能否逐个压掉；重试循环在 `maxRetries: 0` 下是否一次不重发；`timeout` 的实现与中止方式；是否自动给写请求加幂等头；`images.generate` 的响应形状（`b64_json`、`usage`）；错误类层次与状态码映射（连接错误、超时无状态码 → 结果未知） | **读过**：7.57.0 `src/client.ts`（523；548–682 构造函数；1044–1046；1652–1990 `makeRequest`；2103–2165 `fetchWithTimeout` 与 `shouldRetry`；2460–2477 请求头）、`src/internal/utils/env.ts`、`src/internal/shims.ts` 11–19、`src/core/error.ts` 4–141、`src/resources/images.ts` 121–168 与 493–590。全仓的 `readEnv` / `process.env` 只出现在 `client.ts`、`azure.ts`、`bedrock.ts`、`internal/bedrock.ts`、`providers/vertex.ts`。**实验**（本机 http 服务 + msw 3.0.8）：① **环境变量**：`OpenAI` 构造时读取 `OPENAI_BASE_URL`、`OPENAI_API_KEY`、`OPENAI_ADMIN_KEY`、`OPENAI_ORG_ID`、`OPENAI_PROJECT_ID`、`OPENAI_WEBHOOK_SECRET`、`OPENAI_LOG`、`OPENAI_CUSTOM_HEADERS`。前六个靠解构默认值实现，只在参数为 `undefined` 时才生效。显式传 `apiKey`、`baseURL`，再把 `organization`、`project`、`webhookSecret`、`adminAPIKey` 传成 `null`，就能全部压掉（实验确认；不传就会读到环境值）。`OPENAI_LOG` 靠显式传 `logLevel` 压掉。**`OPENAI_CUSTOM_HEADERS` 没有参数能关掉**（658–667 行，只有用 `provider` 或 X.509 凭据时才跳过），它的每一行都会并进所有请求头；在 `defaultHeaders` 里置 `null` 只能删掉已知名字的头。所以适配器构造前要断言这个变量不存在（存在就报错），或者 worker 只放行白名单里的环境变量。② **`maxRetries: 0`**：`#normalizeRetries` 接受 0。500、连接被断开、超时这三种情况都只发 1 次请求（默认 2 次重试时共发 3 次）。注意非法值（负数、小数）会静默回落成 2，要靠我们的配置校验保证传入的是 0。③ **超时与中止**：`timeout` 用内部 `AbortController` + `setTimeout` 实现，到点抛 `APIConnectionTimeoutError`。实验中响应头已到、响应体迟迟不结束时，也在 `timeout` 到点抛同一个错误。调用方传入的 `signal` 中止时抛的是 **`APIUserAbortError`**（不是超时错误）；如果用自己的截止信号，要按信号来源归类。Node 自带 fetch 等响应头的超时是 300 s，`timeout` 设得比它大时，会先收到 undici 的 `UND_ERR_HEADERS_TIMEOUT`（SDK 同样归为超时错误）。④ **不加幂等头**：`idempotencyHeader` 从未赋值（523、2468 行），额外的请求头只有 `x-stainless-*`（含 `x-stainless-retry-count`）和 UA。⑤ **错误分类**：`APIError.generate` 把 400/401/403/404/409/422/429 映射到各自子类，≥500 归为 `InternalServerError`。`APIConnectionError`、`APIConnectionTimeoutError`（继承前者）和 `APIUserAbortError` 的 `status` 都是 `undefined`，这三类映射为「结果未知」。⑥ **fetch**：用全局 `fetch`，但**在构造时就取值**（`this.fetch = options.fetch ?? getDefaultFetch()`）。实验中在 `server.listen()` 之前构造的客户端绕过了 msw，真的发出了请求；之后构造的才被拦截。适配器要显式传 `fetch: (url, init) => globalThis.fetch(url, init)`，或者保证 msw 先启动。⑦ **响应形状**：`images.generate` 返回 `ImagesResponse { created, data?: [{ b64_json?, url?, revised_prompt? }], usage?: { input_tokens, input_tokens_details: { image_tokens, text_tokens }, output_tokens, output_tokens_details?, total_tokens }, background?, output_format?, quality?, size? }`，`data` 和 `usage` 都是可选的。SDK **不在运行时校验响应**：实验中返回 `{"created":"x","data":"nope"}` 也照常 resolve，所以适配器必须用 zod 解析。**仍推荐引入**，按上面 ①⑥⑦ 给适配器加约束，不用改裁决。 |
| @fastify/static | 底层 `@fastify/send` 的路径规范化、`..`、符号链接与点文件处理；`setHeaders` 能否给每个响应加 CSP；同一进程两个 Fastify 实例各注册一次（`decorateReply`）；`fastify-plugin` 声明的 Fastify 版本范围是否覆盖 5.12.8；缓存头 | **读过**：10.1.11 `index.js`（43–228 注册；103–145 `decorateReply`；150–178 通配路由；270–420 `pumpSendToReply`；535–552 `setHeaders`；700–830 路径规范化与拼写检查；1090–1093 `fp` 声明），`@fastify/send` 4.2.1 `lib/send.js`（59；177–224 `normalizePath`；406 `fs.stat`；460–477；700–730 点文件）与 `lib/containsDotFile.js`。**实验**（fastify 5.12.8；`inject` 和原始 TCP 请求都试了，因为 `inject` 会先把 `..` 规范化掉）：① **兼容**：`fastify-plugin` 声明 `fastify: '5.x'`，在 5.12.8 上注册正常。② **路径**：`..`、`%2e%2e`、`..%2f`、`..%5c`、`/./`、`//`、`%00` 一律返回 403。大小写别名（macOS 上用 `G1` 访问 `g1`）会被拼写检查（逐段 `readdir` 比对）拦下，返回 403。**点文件默认 `dotfiles: 'allow'`**，必须显式设为 `'deny'`（实验中 `.env`、`%2eenv` → 403）。**符号链接会被跟随**（`send` 用的是 `fs.stat`）：根目录里指向外部的链接能读到外部文件（实验确认）。构建产物目录由我们自己写入，打包时拒绝符号链接即可。③ **CSP**：`setHeaders(reply, path, stat)` 收到的是 Fastify `reply`，只在文件响应（含 304）上调用，实验中 200 和 304 都带上了 CSP；403 / 404 不经过它。要让每个响应都带 CSP，就在该作用域加 `onSend` 钩子，否则只能接受错误响应（JSON）不带 CSP。④ **多实例**：两个独立的 Fastify 实例各注册一次没有问题。同一个实例注册两次会报 `FST_ERR_DEC_ALREADY_PRESENT`（`sendFile` 装饰器重复），第二次传 `decorateReply: false` 或放进兄弟封装作用域即可。⑤ **目录**：不带尾斜杠的目录地址（`/players/g1`）直接返回 `index.html`，不重定向，页面里的相对路径就会按 `/players/` 解析。所以试玩器入口链接一律带尾斜杠，或者构建时用绝对 base。⑥ **缓存头**：默认 `public, max-age=0`，并带 ETag 和 Last-Modified（可用 `maxAge`、`immutable`、`cacheControl: false` 调整）。**仍推荐引入**。配置约束：`dotfiles: 'deny'`、带 prefix、需要时传 `decorateReply: false`、CSP 用 `setHeaders` 或 `onSend` 加。 |
| @fastify/cors | `fastify-plugin` 包装对封装作用域的影响（只作用于注册它的子作用域）；预检 `OPTIONS` 路由注册在哪个作用域、`strictPreflight`；`origin: "null"` 字符串的匹配；不在 `allowedHeaders` 里的请求头是拒绝还是只不回显 | **读过**：11.4.3 `index.js`（9–21 默认值；44–89 注册；159–217 处理流程；219–309 响应头与来源匹配；311–314 `fp` 声明 `fastify: '5.x'`）。**实验**（fastify 5.12.8）：① **钩子作用域**：`fastify-plugin` 跳过封装，钩子和 `OPTIONS` 路由都挂在调用 `register(cors)` 的那个作用域上。钩子确实只在该作用域生效：作用域外的 `POST`、`GET` 不带任何 CORS 头。② **但 `OPTIONS '*'` 路由进的是全局路由表**：作用域没有 prefix 时路径就是 `/*`，作用域外的写接口 `OPTIONS /api/items` 和不存在的 `/nope` 都返回 204 并带 CORS 头（钩子跟着这条路由一起运行）。浏览器仍会因方法或请求头不在允许列表里而拒绝，所以不算越权，但违背了「只在 W 组生效」。**解决办法：W 组作用域必须带 prefix**。prefix 是按字符串前缀拼的，`/play` 会拼成 `/play*` 并匹配到 `/playground`（实验确认），所以要选一个不会成为其他路由字符串前缀的段（例如以 `/` 结尾的独立一段）。同一应用里两个无 prefix 的作用域各注册一次，会直接报 `FST_ERR_DUPLICATED_ROUTE`，启动失败，属于显式报错。③ **`origin: "null"`（字符串）不做匹配**：字符串选项会原样写进 `Access-Control-Allow-Origin`（284–287 行）。实验中 `Origin: http://evil` 也收到了 `ACAO: null`，而且不加 `Vary: Origin`。要按来源匹配，就写成 `origin: ["null"]`：数组只在相等时回显，并加 `Vary: Origin`；不匹配时预检仍返回 204，只是不带 ACAO，浏览器会拒绝。④ **`strictPreflight`** 默认 `true`：缺 `Origin` 或 `Access-Control-Request-Method` 的 OPTIONS 返回 400。⑤ **`methods`、`allowedHeaders` 只在响应头里宣告**：请求方法或请求头不在列表里的预检，服务端不拒绝，照样返回 204；`allowedHeaders` 为 `null` 时会回显请求的头。这些限制由浏览器执行，**服务端授权（令牌校验）不能依赖 CORS**。不需要预检的简单请求（例如 `text/plain` 的 POST）不受 CORS 拦截；W 组只开 `GET`，写接口在作用域外，靠鉴权和 `Content-Type` 校验挡住。**仍推荐引入**。约束：W 组作用域带专用 prefix、`origin: ["null"]`、`methods: ['GET']`、`allowedHeaders: ['Authorization']`、保留 `strictPreflight`。上表「用法」列里的 `Origin: null` 要落实成数组写法。 |
| phaser | 在 `sandbox="allow-scripts"` 的不透明源 iframe 与 CSP sandbox 下：启动时是否访问 `localStorage` / `document.cookie`（会抛 `SecurityError`）；从 `fetch` 得到的 Blob 加载纹理是否污染 canvas；渲染器选择与高分屏缩放 | **读过**：4.2.1 `src/device/Features.js` 80–96、`src/input/touch/TouchManager.js` 328–351、`src/input/mouse/MouseManager.js` 486–500、`src/core/Config.js` 291、539、567–579、`src/loader/filetypes/ImageFile.js` 60–131、`src/loader/XHRLoader.js` 24–90、`src/loader/File.js` 570–600、`src/core/CreateRenderer.js` 30–60、`tests/TESTING.md`、`tests/helper.js` 53–85。全仓搜 `localStorage`、`sessionStorage`、`document.cookie`、`indexedDB`，只有 `Features.js` 一处。**实验**（Playwright 1.65.1 Chromium：宿主页嵌入 `sandbox="allow-scripts"` 的 iframe，iframe 文档另带 `CSP: sandbox allow-scripts`，加载 `dist/phaser.min.js`，CANVAS 和 WEBGL 各跑一次）：① **存储与启动**：确认是不透明源（`self.origin === "null"`，直接访问 `localStorage`、`document.cookie` 都抛 `SecurityError`）。Phaser 唯一的存储访问是启动时探测 `localStorage.getItem`，包在 try/catch 里。`window.top.addEventListener` 也包在 try/catch 里，失败就退回 `window`（也可以设 `input.windowEvents: false`，完全不碰它）。两种渲染器都启动成功，没有未捕获错误，不需要额外配置。② **Loader**：默认 `imageLoadType: 'XHR'`，流程是 XHR 取 blob → `URL.createObjectURL` → `Image`，请求带 `Origin: null`。服务端回 `ACAO: null` 时纹理加载成功；不回时进入 `loaderror`，并按 `loader.maxRetries`（默认 2）一共请求 3 次。③ **fetch 绕行**：fetch → blob → `Image` → `textures.addImage` 可行。渲染后调用 `canvas.toDataURL()` 不抛错，说明 CANVAS 和 WEBGL 下 canvas 都没有被污染。服务端不回 CORS 头时 fetch 直接失败、拿不到数据，不会出现「拿到了但污染了 canvas」的情况。所以不需要绕开 Loader：W 组回了 `ACAO: null` 之后，用 Loader 或 fetch 都行。要带 `Authorization`，就用 Loader 的 `xhrSettings.headers`（XHRLoader 60–65 行）或者自己 fetch。`loader.crossOrigin` 只影响 `Image` 元素的属性，对 blob URL 没有作用。④ **无头测试**：Phaser 自己的测试用 jsdom + canvas / WebGL 上下文桩 + `Image` 桩 + `type: Phaser.HEADLESS`（`banner: false`、`audio.noAudio`）。这样能测场景逻辑和对象状态，测不了像素；像素和渲染器行为用 Playwright 真浏览器测。高分屏缩放没有在实验里覆盖（4.x 的 `Config` 里已经没有 `resolution` 选项，靠 Scale Manager 和 CSS 处理），留到实现试玩器时用截图核对。**仍推荐**（已批准），不用改裁决。 |
| antd `QRCode` | jsdom 下的渲染方式（`type="svg"` 才能在组件测试里断言） | **读过**：antd 6.7.2 `es/qr-code/index.js`（15–131）、`interface.d.ts`；底层 `@rc-component/qrcode` 2.0.0 的 `es/utils.js`（默认值）、`es/hooks/useQRCode.js`、`es/QRCodeCanvas.js` 50–62、`es/libs/qrcodegen.js` 344。① **默认值**：`type='canvas'`、`size=160`、`errorLevel='M'`（可选 L/M/Q/H）、`color=token.colorText`、**`bgColor='transparent'`**、`bordered=true`。底层 `marginSize` 默认 0，静区靠外层 div 的内边距。暗色主题下前景是浅色、背景透明，会变成反色码，不少扫码器识别不了，所以要显式传 `color="#000"`、`bgColor="#fff"`。② **`status`**：取值 `active` / `expired` / `loading` / `scanned`；非 `active` 时盖一层遮罩和本地化文字，`expired` 时带「刷新」按钮并回调 `onRefresh`，可以用 `statusRender` 自定义。③ **边界**：`value` 为空时返回 `null`。内容超出容量时，qrcodegen 在渲染过程中抛 `RangeError('Data too long')`，组件内部没有兜底。试玩地址很短，这不构成问题，但不要把长令牌塞进码里。④ **jsdom**：`type='canvas'` 时 `getContext('2d')` 返回 `null`，组件直接 return，只渲染一个空 canvas；`type='svg'` 输出 `<svg>` + `<path>`，组件测试用 svg 断言（或者断言传入的 `value`）。⑤ **能否替代 qrcode.react**：它内部就是 qrcode.react 的移植（源码注释写明出处，用同一套 qrcodegen），能力覆盖我们的需求，**可以替代 qrcode.react，维持「不另装」的裁决**。 |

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
