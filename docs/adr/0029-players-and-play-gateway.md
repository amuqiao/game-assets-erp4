# ADR-0029：试玩器、预览器与试玩网关

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

用户：「单个件试玩」「手机只在局域网扫码」；游戏提供 Phaser 试玩器，平台提供壳「iframe + 消息协议」；局域网「只开放试玩」，凭可撤销的只读令牌；预览器：件详情「原件 · 图」由游戏页面静态画出（与玩家看到的一致）。ERP3 的试玩协议（`gaerp.play/1`）与局域网只读网关整体可行。

## 决定

### 1. 试玩器

- 游戏在 `defineGame.players` 声明：`{ id, title, products: [产品], uses: [PLAY | PREVIEW], entry: "level.html" }`；`entry` 是相对试玩器构建根的 html 路径（一个 Vite 根可有多个入口，如珠车的关卡试玩、关卡预览、画作查看）。
- `player/` 是独立 Vite 根，Phaser 渲染（canvas 渲染器下画面一致，高分屏 2 倍）；构建产物输出到 `games/<游戏>/dist/player/`，由后端以静态文件托管在 `/players/<game_id>/`，入口地址 `/players/<game_id>/<entry>`。
- 构建（agent 裁决，M4）：游戏声明了试玩器但缺构建产物（入口 html 不存在）时，api 启动直接失败并提示运行 `pnpm players:build`，不带着 404 的试玩器启动；`./run.sh up` 与 `pnpm verify:full` 都先构建试玩器；开发期 PM2 另跑 `vite build --watch`，改试玩器代码后产物自动更新（ADR-0038）。
- 游戏代码不进工作台的打包；React 不认识任何游戏。

### 2. 宿主协议（`@erp4/sdk/play`）

- 协议标记 `erp4.play/1`；工作台以 iframe（`sandbox="allow-scripts"`，不给 `allow-same-origin`）嵌入。此时 iframe 的 origin 是 `"null"`，宿主不校验 `origin`，改为校验 `event.source === iframe.contentWindow` 加协议标记。
- 试玩器 → 宿主：`READY`、`SIZE { width, height }`、`ERROR { code, message }`、`EVENT { name, data }`（如 `level_won`）、`PREVIEW_DONE`（预览用途画完）。
- 宿主 → 试玩器：无（取数一律经网关，单一路径）。
- 本协议（ADR-0041 合同 ⑤）只有上述 postMessage 消息；试玩器向网关取数的 HTTP 属于合同 ①，见 §3。
- 实现用薄的类型化 postMessage 封装；若引入 penpal 一类库，按依赖门槛写进 ADR-0004。

### 3. 取数与分享

- 分享 = 一件 + 一个试玩器 + 用途：`POST /play-shares { item_id, player_id, purpose: PLAY | PREVIEW, ttl_hours? }` → 201，响应含令牌（只此一次，只存哈希）与后端拼好的 `play_url`；可撤销（`:revoke`）、会过期（`PLAY` 默认 168 小时，1–720，工作台「试玩」建 2 小时；`PREVIEW` 固定 10 分钟，分享列表默认不显示，可按 `purpose` 筛出）。
- 预览分享复用（agent 裁决，M4）：前端在 10 分钟有效期内按「件 × 试玩器」复用同一个 `PREVIEW` 分享，不每次打开件详情都新建；每次创建照常写操作记录（`PLAY_SHARE_CREATE`），操作记录与分享列表都可按 `purpose` 筛选。
- 令牌（agent 裁决，M4）：令牌由分享 id 与 256 位随机串组成（分享 id 只用于定位行），库里只存整个令牌的 SHA-256（`token_hash` 唯一）；比对用 `crypto.timingSafeEqual`；不存在、过期、撤销、格式不对一律 404，不区分原因。
- 试玩器 URL 一律是绝对地址（agent 裁决，M4）：`play_url` = `${ERP4_API_URL}/players/<game_id>/<entry>#token=<令牌>`，`lan_url` 同形、以 `ERP4_PLAY_PUBLIC_HOST` 为主机；工作台 iframe 直接用 `play_url`，不经 Vite 代理。试玩器取数用 `new URL('/api/play/...', location.href)`，本机与局域网两种入口不改代码。令牌在 URL 片段，以 `Authorization: Bearer` 发给网关，不进日志。
- CORS（agent 裁决，M4）：只在网关 W 组路由的 Fastify 封装作用域里注册（`@fastify/cors`），作用域外的 api 照旧不开 CORS（ADR-0039 §1）；只放行 `Origin: null`；预检只允许 `GET` 方法与 `Authorization` 头，不放行 `X-Client`，也不放行任何非 GET 方法；只凭 Bearer 令牌，不用 cookie。
- 试玩器静态资源 `/players/**` 一律带 `Content-Security-Policy: sandbox allow-scripts`（agent 裁决，M4）：直接在浏览器打开 `play_url`（不经 iframe）时页面同样落在不透明源里，碰不到 api 源的存储。
- 只读网关接口属于 HTTP 合同 ①（ADR-0041），类型来自 `@erp4/api-types`，`player/` 只类型引用（ADR-0003），不在 `sdk/play` 另写一份（OpenAPI 单独 tag `play-gateway`，路径 `/api/play/...`，不挂游戏前缀，令牌决定游戏）：`GET /api/play/share`（件的属性、产品声明与来源清单）、`GET /api/play/content`（原件）、`GET /api/play/sources/{role}`（来源件原件，如关卡读画作）；过期 / 撤销 / 不存在一律 404，件被删除 410。
- 分享不阻止删除件。

### 4. 局域网网关

- 网关路由与试玩器静态资源**始终**挂在本机监听上：工作台的试玩与预览不依赖任何开关，取数走同一套网关接口（单一模式）。
- 局域网监听是可选的额外监听（api 进程里第二个 Fastify 实例，只登记网关路由与试玩器静态资源），由 `ERP4_PLAY_HOST` / `ERP4_PLAY_PORT` 显式开启，默认不开；校验 `Host` 头等于配置的公开地址 `ERP4_PLAY_PUBLIC_HOST`。
- `ERP4_PLAY_HOST` 只许私网地址（RFC 1918 的 IPv4 与 IPv6 唯一本地地址），拒绝 `0.0.0.0` 与公网地址，配置校验不过即启动失败（agent 裁决，M4）。
- 局域网走明文 HTTP，接受（agent 裁决，M4）：工作台试玩的令牌有效 2 小时，同一 Wi-Fi 上的人能嗅探到令牌并读到这一件；网关只读、一个令牌只给一件、可撤销，单人原型期这一暴露可以接受；对外部署时改 HTTPS（ADR-0039 §1）。
- 分享响应给本机地址 `play_url` 与局域网地址 `lan_url`（未开启局域网监听时为空）；工作台在 iframe 旁用 `lan_url` 显示给手机扫的二维码，未开启时说明如何开启。

### 5. 预览器

- `uses: [PREVIEW]` 的试玩器在件详情「原件 · 图」标签页静态渲染，取数令牌来自 `purpose = PREVIEW` 的短时分享（10 分钟内按「件 × 试玩器」复用，§3），画完发 `PREVIEW_DONE`；没有预览器的产品只显示「结构 / 原文」。

### 6. 推迟

按顺序试玩整册（需要协议 `COMPLETE` 消息）。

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
