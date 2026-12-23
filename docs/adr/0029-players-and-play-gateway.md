# ADR-0029：试玩器、预览器与试玩网关

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

用户：「单个件试玩」「手机只在局域网扫码」；游戏提供 Phaser 试玩器，平台提供壳「iframe + 消息协议」；局域网「只开放试玩」，凭可撤销的只读令牌；预览器：件详情「原件 · 图」由游戏页面静态画出（与玩家看到的一致）。ERP3 的试玩协议（`gaerp.play/1`）与局域网只读网关整体可行。

## 决定

### 1. 试玩器

- 游戏在 `defineGame.players` 声明：`{ id, title, products: [产品], uses: [PLAY | PREVIEW], entry: "level.html" }`；`entry` 是相对试玩器构建根的 html 路径（一个 Vite 根可有多个入口，如 Pixel Bus 的关卡试玩、关卡预览、画作查看）。
- `player/` 是独立 Vite 根，Phaser 渲染（canvas 渲染器下画面一致，高分屏 2 倍）；构建产物输出到 `games/<游戏>/dist/player/`，由后端以静态文件托管在 `/players/<game_id>/`，入口地址 `/players/<game_id>/<entry>`。
- 构建（agent 裁决，M4）：游戏声明了试玩器但缺构建产物（入口 html 不存在）时，api 启动直接失败并提示运行 `pnpm players:build`，不带着 404 的试玩器启动；`./run.sh up` 与 `pnpm verify:full` 都先构建试玩器；开发期 PM2 另跑 `vite build --watch`，改试玩器代码后产物自动更新（ADR-0038）。
- 产物新鲜度（agent 裁决，M4 审查）：构建时把本游戏 `src/shared/` 与 `player/` 源码的哈希清单写进构建产物；api 启动时重算并比对，不一致（产物落后于源码）同样启动失败并提示 `pnpm players:build`。只查「入口 html 存在」防不了旧产物。
- 打包与托管（M4 调研）：打包时拒绝符号链接（`@fastify/send` 会跟随符号链接读到根目录外的文件）；试玩器入口链接一律带尾斜杠或用绝对 base（不带尾斜杠的目录地址直接返回 `index.html`、不重定向，页面里的相对路径会按上一级解析）。
- Phaser（M4 调研）：在 `sandbox="allow-scripts"` 的不透明源 iframe 与 CSP sandbox 下直接可用（启动时的存储探测与 `window.top` 访问都包在 try/catch 里），不需要额外配置；Loader 以 XHR 取纹理、请求带 `Origin: null`，依赖 `/players/**` 与 W 组回 CORS 头（§3），否则纹理进入 `loaderror`。逻辑测试用 `Phaser.HEADLESS` + jsdom（canvas / `Image` 桩），像素与渲染器行为用 Playwright 真浏览器；高分屏缩放（4.x 已无 `resolution` 选项）在实现试玩器时用截图核对。
- 游戏代码不进工作台的打包；React 不认识任何游戏。
- 同一产品、同一用途可以声明多个 `PLAY` 试玩器（如同一产品的「试玩」「学习版」共用一个产品）。语义（agent 裁决）：
  - **默认 = `players` 声明顺序里第一个**，不新增 `default` 字段：顺序本来就由游戏作者给出；G8 按声明顺序返回（ADR-0040 G8 备注），前端 `playersFor` 取全部、`playerFor` 取第一个即默认。
  - 装配校验两条：① 同一游戏内全部试玩器的 `title` 唯一（分享列表只按 `title` 显示试玩器，下拉也按它区分）；② 同一产品声明多于一个 `PREVIEW` 试玩器直接拒绝，报错写明预览切换尚未实现（§6）——不让多出来的预览器被静默忽略。
  - 多个试玩器都只读本件与来源件（W1–W3，§3），不新增写接口；分享里的 `player_id` 决定打开哪一个，分享列表照常显示各自的 `title`。
- 工作台交互（参考 VS Code「Open With」、文件管理器的「默认程序 + 打开方式」；实现用 antd 的 `Space.Compact` + `Dropdown` + `Button`，`Dropdown.Button` 在 antd 6 已废弃）：
  - 产品只有一个 `PLAY` 试玩器时，「试玩」按钮与原先一致；
  - 有多个时，「试玩」成为拆分按钮：主按钮直接打开默认（第一个）；右侧箭头（`aria-label="打开方式"`）展开菜单，按声明顺序列出全部 `PLAY` 试玩器的 `title`（默认项标「默认」），点任一项打开它，键盘可用；
  - 不记住上次选择（开发期从简）；`actions.play` 照旧决定能否试玩，禁用时整组（主按钮与箭头）一起置灰，提示 Tooltip 包住整个组；创建分享期间主按钮与箭头一起禁用；
  - 弹窗标题与 iframe 可访问名称由 `share.player_id` 在试玩器列表里查 `title` 得出（多个试玩器时带上它），不另存「选中的试玩器」状态，避免标题与实际打开的不一致。

### 2. 宿主协议（`@erp4/sdk/play`）

- 协议标记 `erp4.play/1`；工作台以 iframe（`sandbox="allow-scripts"`，不给 `allow-same-origin`）嵌入。此时 iframe 的 origin 是 `"null"`，宿主不校验 `origin`，改为校验 `event.source === iframe.contentWindow` 加协议标记。
- 试玩器 → 宿主：`READY`、`SIZE { width, height }`、`ERROR { code, message }`、`EVENT { name, data }`（如 `level_won`）、`PREVIEW_DONE`（预览用途画完）。
- 宿主不向试玩器发送消息。已登记件仍由试玩器凭分享令牌从网关读取。
- **生产前预览（2026-12-20，用户同意接入）**。与分享互斥的本地草稿模式只用于尚未提交的参数。表单复用已登记的同游戏、同产品播放器和沙箱。入口片段 `#draft=` 只带声明允许的简单参数，游戏端再作严格校验。禁止件内容、令牌、路径或脚本。草稿不调用网关，不登记分享或任务。仅复用 SIZE、READY 和 ERROR，切换草稿即释放旧实例。
- 本协议（ADR-0041 合同 ⑤）只有上述 postMessage 消息；试玩器向网关取数的 HTTP 属于合同 ①，见 §3。
- 实现用薄的类型化 postMessage 封装；若引入 penpal 一类库，按依赖门槛写进 ADR-0004。

### 3. 取数与分享

- 分享 = 一件 + 一个试玩器 + 用途：`POST /play-shares { item_id, player_id, purpose: PLAY | PREVIEW, ttl_hours? }` → 201，响应含令牌（只此一次，只存哈希）与后端拼好的 `play_url`；可撤销（`:revoke`）、会过期（`PLAY` 默认 168 小时，1–720，工作台「试玩」建 2 小时；`PREVIEW` 固定 10 分钟，分享列表默认不显示，可按 `purpose` 筛出）。
- 预览分享复用（agent 裁决，M4）：前端在 10 分钟有效期内按「件 × 试玩器」复用同一个 `PREVIEW` 分享，不每次打开件详情都新建；每次创建照常写操作记录（`PLAY_SHARE_CREATE`），操作记录与分享列表都可按 `purpose` 筛选。
- 令牌（agent 裁决，M4）：令牌由分享 id 与 256 位随机串组成（分享 id 只用于定位行），库里只存整个令牌的 SHA-256（`token_hash` 唯一）；比对用 `crypto.timingSafeEqual`；不存在、过期、撤销、格式不对一律 404，不区分原因。
- 试玩器 URL 一律是绝对地址（agent 裁决，M4）：`play_url` = `${ERP4_API_URL}/players/<game_id>/<entry>#token=<令牌>`，`lan_url` 同形、以 `ERP4_PLAY_PUBLIC_HOST` 为主机；工作台 iframe 直接用 `play_url`，不经 Vite 代理。试玩器取数用 `new URL('/api/play/...', location.href)`，本机与局域网两种入口不改代码。令牌在 URL 片段，以 `Authorization: Bearer` 发给网关，不进日志。
- CORS（agent 裁决，M4；M4 审查与 M4 调研修正）：
  - W 组路由是一个路由分组（`group: "play-gateway"`，ADR-0013 §3），host 用带专用 prefix 的封装作用域注册，`@fastify/cors` 只在这个作用域里注册；作用域外的 api 照旧不开 CORS（ADR-0039 §1）。`@fastify/cors` 的预检路由 `OPTIONS <prefix>*` 会进全局路由表、按字符串前缀匹配，无 prefix 时会给整个 api 回预检，所以 prefix 必须不是任何其他路由的字符串前缀，写测试守住。
  - 配置：`origin: ["null"]`（数组才按相等匹配并加 `Vary: Origin`；字符串 `"null"` 会对任何来源原样回 `Access-Control-Allow-Origin: null`）、`methods: ["GET"]`、`allowedHeaders: ["Authorization"]`，保留 `strictPreflight`。
  - CORS 不是服务端防线：`methods` / `allowedHeaders` 只写进响应头，请求的方法或头不在列表里时服务端照样回 204，由浏览器拒绝。鉴权靠令牌；写请求的防线仍是 `X-Client` 不被放行（ADR-0039 §1），测试断言「POST 且请求头含 `X-Client` 的预检」在浏览器侧不被允许（响应不含 `X-Client`、不含 `POST`），且作用域外的路径预检不带任何 CORS 头。
  - 本机访问守卫 `localAccess` 放行 CORS 预检（带 `Access-Control-Request-Method` 的 `OPTIONS`），否则预检因缺 `X-Client` 先被拒、到不了 W 组的 CORS；其余请求照旧校验（ADR-0039 §1，agent 裁决，M4 审查）。
  - 只凭 Bearer 令牌，不用 cookie。
- 试玩器静态资源 `/players/**`（agent 裁决，M4；M4 审查与 M4 调研修正）：
  - 用 `@fastify/static` 托管，`dotfiles: "deny"`（默认是 `allow`）；同一 Fastify 实例第二次注册时传 `decorateReply: false`；
  - 响应头统一在该作用域的 `onSend` 钩子里加，让 403 / 404 也带上（`setHeaders` 只在文件响应上调用）：`Access-Control-Allow-Origin: *`（不带凭据；Phaser Loader 在不透明源里以 XHR 取纹理）、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`、`Content-Security-Policy: sandbox allow-scripts`（直接在浏览器打开 `play_url`、不经 iframe 时页面同样落在不透明源里，碰不到 api 源的存储）；
  - F1 样板实测模块脚本与纹理在 sandbox iframe 里能加载。
- 网关响应缓存（agent 裁决，M4 审查）：W2 / W3 带 `Cache-Control: private, no-store` 与 `Vary: Authorization`；试玩器需要读 `ETag` 时在 W 组加 `Access-Control-Expose-Headers: ETag`。
- 只读网关接口属于 HTTP 合同 ①（ADR-0041），类型来自 `@erp4/api-types`，`player/` 只类型引用（ADR-0003），不在 `sdk/play` 另写一份（OpenAPI 单独 tag `play-gateway`，路径 `/api/play/...`，不挂游戏前缀，令牌决定游戏）：`GET /api/play/share`（件的属性、产品声明与来源清单）、`GET /api/play/content`（原件）、`GET /api/play/sources/{role}`（来源件原件，如关卡读画作）；过期 / 撤销 / 不存在一律 404，件被删除 410。
- 分享不阻止删除件。
- 多个试玩器不改接口：`POST /play-shares` 本来就带 `player_id` 并校验试玩器存在、用途与产品匹配（`PLAYER_NOT_FOUND` / `PLAYER_USE_MISMATCH` / `PLAYER_PRODUCT_MISMATCH`），网关按分享里的 `player_id` 解析试玩器。事实：`/players/**` 静态托管暴露整个构建目录，令牌只决定「哪一件」、不决定「哪个页面」，入口的区分只发生在 `play_url` / `lan_url` 的拼接；局域网实例同此。ADR-0040 G8 备注约定了声明顺序与默认，接口清单无其他改动。

- 实施说明（M4 2B）：`/players/**` 的安全头由 `@fastify/helmet` 在该作用域内给出——只开 `Content-Security-Policy: sandbox allow-scripts`（`useDefaults: false`，关掉默认 `default-src`）、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`；默认的 `X-Frame-Options` 与 `Cross-Origin-Resource-Policy: same-origin` 关闭（前者挡工作台嵌入，后者挡不透明源页面取自己的文件）；`onSend` 只加 `Access-Control-Allow-Origin: *`。作用域自设 404 处理，点文件与路径穿越（`@fastify/send` 的 403）一律答 404，不泄露存在性（agent 裁决，M4）。

### 4. 局域网网关

- 网关路由与试玩器静态资源**始终**挂在本机监听上：工作台的试玩与预览不依赖任何开关，取数走同一套网关接口（单一模式）。
- 局域网监听是可选的额外监听，由 `ERP4_PLAY_HOST` / `ERP4_PLAY_PORT` 显式开启，默认不开；校验 `Host` 头等于配置的公开地址 `ERP4_PLAY_PUBLIC_HOST`。
- 局域网实例单独装配（agent 裁决，M4 审查）：api 进程里第二个 Fastify 实例，只注册 `play-gateway` 这一组路由（ADR-0013 §3）与试玩器静态资源，其余路径一律 404；写路由白名单测试（列出该实例的全部路由，断言只有 W 组与 `/players/**`）。
- `ERP4_PLAY_HOST` 只许私网地址（RFC 1918 的 IPv4 与 IPv6 唯一本地地址），拒绝 `0.0.0.0`、`::`、IPv4 映射的 IPv6 地址（`::ffff:…`）、链路本地地址（`169.254.0.0/16`、`fe80::/10`）与公网地址，配置校验不过即启动失败（agent 裁决，M4；M4 审查补全）。也可以写网卡名（如 `en0`），启动时取该网卡唯一的私网 IPv4；网卡不存在、没有或有多个私网 IPv4 都启动失败并列出可选网卡（用户 2026-11-29 提出家里与办公室换网络，agent 裁决）。不做「自动挑一个地址」：开着 VPN 时本机常有两个私网地址（Wi-Fi 与隧道），按默认路由挑在全局 VPN 下会挑中隧道；网卡名是确定的。
- `ERP4_PLAY_PUBLIC_HOST` 含端口（如 `192.168.1.5:5402`），与请求的 `Host` 头比对时不区分大小写（agent 裁决，M4 审查）；不设时取「监听地址:`ERP4_PLAY_PORT`」，只有经反向代理或另起主机名时才需要写。
- 局域网走明文 HTTP，接受（agent 裁决，M4）：工作台试玩的令牌有效 2 小时，同一 Wi-Fi 上的人能嗅探到令牌并读到这一件；网关只读、一个令牌只给一件、可撤销，单人原型期这一暴露可以接受；对外部署时改 HTTPS（ADR-0039 §1）。
- 分享响应给本机地址 `play_url` 与局域网地址 `lan_url`（未开启局域网监听时为空）；工作台在 iframe 旁用 `lan_url` 显示给手机扫的二维码，未开启时说明如何开启。

### 5. 预览器

- `uses: [PREVIEW]` 的试玩器在件详情「原件 · 图」标签页静态渲染，取数令牌来自 `purpose = PREVIEW` 的短时分享（10 分钟内按「件 × 试玩器」复用，§3），画完发 `PREVIEW_DONE`；没有预览器的产品只显示「结构 / 原文」。
- 同一产品只允许一个 `PREVIEW` 试玩器（§1 装配校验拒绝多个），件详情直接使用它；切换多个预览器见 §6。

### 6. 推迟

按顺序试玩整册（需要协议 `COMPLETE` 消息）；多个 `PREVIEW` 试玩器的切换（触发条件：出现第二个同产品预览器；到时放开 §1 的装配拒绝并加选择器）。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 试玩器作为 React 组件进工作台 | 用户裁定不做游戏前端插件；隔离更简单 |
| 宿主向试玩器推送数据 | 两条取数路径；手机端仍需网关 |
| 局域网直接暴露 api | 违背「只开放试玩」 |

## 后果

- 试玩器可单独开发调试（Vite dev server + 一个分享令牌）。

## 依据

- 需求基线 §2.15、§5.1；ERP3 ADR-0028、play README。
