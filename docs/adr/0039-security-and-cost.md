# ADR-0039：安全与费用边界

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

使用者只有用户一人，本机运行，开发期不做登录（「只有我，本机跑」）。局域网试玩「只开放试玩」。费用：测试只用伪造供应商；真实付费调用需用户明确授权并设预算上限（ERP3 M7 冒烟授权 5 美元、实花约 0.052 美元）。密钥与隐私：不读取、不打印真实 `.env`，日志不出现令牌或完整请求体。

## 决定

### 1. 监听与访问

- api 只监听 `127.0.0.1`；不做鉴权。浏览器里任意网页都能向本机端口发请求，所以另加三道：
  - 校验 `Host` 只能是 `localhost` / `127.0.0.1` 加端口（防 DNS rebinding）；
  - 写请求（非 GET / HEAD）强制 `X-Client`：自定义头迫使跨站请求先预检，而 api 不开 CORS，预检必败；`multipart/form-data` 的 `items:import` 同样适用；CORS 预检（带 `Access-Control-Request-Method` 的 `OPTIONS`）不要求 `X-Client`、由守卫放行，交给路由处理：W 组作用域内由 `@fastify/cors` 回答，作用域外没有预检路由，照样失败（agent 裁决，M4 审查）；
  - 不开 CORS（只读试玩网关例外，见下）。
- Vite dev server 只监听 localhost。
- 试玩网关路由始终挂在本机监听上；局域网监听默认关闭，显式配置后另起监听，只登记只读网关路由与试玩器静态资源，`Host` 须等于 `ERP4_PLAY_PUBLIC_HOST`；凭分享令牌访问（256 位随机、只存 SHA-256、`timingSafeEqual` 比较、URL 片段传递、错误一律 404）。网关 CORS 只在 W 组路由带专用 prefix 的封装作用域里生效，只放行 `Origin: null`（sandbox iframe，`origin: ["null"]`）；预检只宣告 `GET` 与 `Authorization` 头，不放行 `X-Client` 与任何非 GET 方法，不用 cookie。CORS 只是浏览器侧的约束（服务端不按 `methods` / `allowedHeaders` 拒绝请求），服务端防线是令牌与 `X-Client`。`/players/**` 一律带 `Access-Control-Allow-Origin: *`（不带凭据）、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`、`Content-Security-Policy: sandbox allow-scripts`，用 `onSend` 钩子让错误响应也带上（ADR-0029 §3，agent 裁决，M4；M4 审查与 M4 调研修正）。
- 局域网监听只许私网地址，拒绝 `0.0.0.0`、`::`、IPv4 映射地址与链路本地地址；局域网实例只注册网关这一组路由与静态资源，其余 404；局域网明文 HTTP 可以接受，理由见 ADR-0029 §4（agent 裁决，M4；M4 审查补全）。
- 请求日志对 `authorization` 头的脱敏（ADR-0022 的 pino `redact`）在 M4 核实并写测试：网关请求的日志里不出现令牌（agent 裁决，M4）。
- 对外部署前另写 ADR（鉴权、HTTPS、签名下载地址）。

### 2. 密钥

- 供应商密钥只来自环境变量；`.env` 不进仓库；日志统一脱敏（ADR-0022）；供应商原始响应只存证据对象，不进日志。
- OpenAI 密钥的键名为 `ERP4_OPENAI_API_KEY`（ADR-0022 统一前缀），构造 SDK 客户端时**显式传入**，不让 SDK 隐式读取 `OPENAI_API_KEY`：e2e 进程只剥离 `ERP4_*`，厂商标准名会被继承，隐式读取可能在测试里触发真实付费调用。厂商标准名 `OPENAI_API_KEY` 既不读取也不报告：本机其他工具在用它，平台只认自己的键名（用户 2026-11-29 同意改名并已改 `.env`；同日指出不该把全局变量报成配置问题，删掉了改名提示）。
- 真实付费调用的授权与上限：用户授权 agent 自行判断（2026-11-29）；M4 合计 ≤ 2 美元、≤ 10 次生图，只在收口冒烟一次，实花写进交付说明。
- 冒烟方式（agent 裁决，M4；授权原话「付费调用 你自己判断」见需求 §9「付费调用与密钥名」）：M4 收口在假供应商测试全过、只买一次台账与熔断生效后执行一次，`art.generate` 买 2 张（最低档质量、常见尺寸），实花来自 Job 的 `cost`。
- OpenAI 适配器的其余配置（可选 `ERP4_OPENAI_BASE_URL`、压掉 SDK 对 `OPENAI_*` 的隐式读取、设着 `OPENAI_CUSTOM_HEADERS` 时拒绝启动、关闭 SDK 自带重试、显式传 `fetch`）见 ADR-0019 §2。

### 3. 费用

- 测试一律用假供应商与 msw；CI 与 `verify:full` 不发真实付费请求。
- 真实付费调用（含 Pixel Bus 冒烟）只在用户当次明确授权并给出预算上限时执行；执行后报告实际花费（来自 Job 的 `cost`）。
- 启用会提交付费 Job 的定时任务即视为授权其费用；界面在启用时明示「会产生费用」。
- 只记录不拦截（ADR-0019）。
- 以上同样适用于音频生成（`audio.generate`，ADR-0042 §7）：生图与音频的付费调用同一授权与预算口径。

### 4. 数据

- 只用开发库；不连日常或生产数据；批量删除与清空需确认。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 开发期就做登录 | 单人本机无必要 |
| 预算拦截 | 用户裁定只记录 |

## 后果

- 对外部署是新的里程碑，需单独设计安全方案。

## 依据

- 需求基线 §7；ERP3 ADR-0028、项目 CLAUDE.md §8。
