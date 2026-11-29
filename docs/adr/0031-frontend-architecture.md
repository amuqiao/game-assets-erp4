# ADR-0031：前端架构与数据层

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

ERP3 工作台分 `app → features → objects → ui、data → api` 多层，又有对象描述引擎横跨四层，新增一类对象要写 700–3500 行。用户要求「前端依赖成熟组件和范式」「前后端各自维护自己的架构」。用户裁定前端体验在前端做：「利用缓存做记住上次参数……不能把所有问题都丢给后端」；Job 进度用前端轮询，不用 SSE。

## 决定

### 1. 目录

```text
apps/web/src/
  main.tsx, app/            壳（侧栏 + 顶栏切游戏）、路由树、主题、全局快捷键
  pages/<页>/               每页一个目录：路由、列定义、筛选、表单、详情主体（抽屉与整页两个外壳共用）、该页专用组件
  components/               跨页复用：四个薄封装、列表钩子（`useListParams`、`useSelection`、`useRowCursor`）与自写部件白名单（ADR-0032 §2）
  api/                      client.ts（openapi-fetch，类型来自 `@erp4/api-types`）、queries/<资源>.ts（TanStack Query 钩子）
  dicts/                    平台枚举中文
  lib/                      纯函数（格式化、网址参数、分页适配）
```

依赖：`pages → components、api、dicts、lib`；`components → api（只类型）、dicts、lib`；只有 `api/` 引用 `openapi-fetch`；`pages/*` 互不引用。

### 2. 路由

- TanStack Router（代码路由，便于类型集中）；路由树：`/games/$gameId/<页>`；每种详情另有整页路由 `/games/$gameId/<kind>/$id`。
- 抽屉内浏览落在路由历史上（ADR-0034 §4）：打开抽屉与抽屉内跳转都 push 历史。
- 每个路由用 zod 声明搜索参数（分页、排序、筛选、`open=` 抽屉对象）：网址就是列表与抽屉的状态，可分享、可后退。
- 网址参数用路由的 zod 严格校验；非法时进统一错误页「网址参数不正确」，列出出错的参数并给「清除参数」按钮，不静默回落、不白屏（agent 裁决，M2 实施）。

### 3. 数据层

- `api/client.ts`：openapi-fetch 实例，统一加 `X-Request-Id`，写请求加 `X-Client: WORKBENCH`（下载与缩略图走 `<a>` / `<img>`，不需要）；problem+json 统一转成 `ApiError { status, code, title, detail, errors[] }`。
- `api/queries/<资源>.ts`：每个资源的查询与变更钩子（`useJobs(params)`、`usePublishAlbum()`…），查询键规范 `[game_id, 资源, 参数]`；变更成功后精确失效相关查询。
- 轮询：有未结束对象时 2 秒轮询（`refetchInterval` 按数据计算），全部结束后补读一次；标签页隐藏时暂停。
- 不引入全局状态库；服务端数据在 TanStack Query，页面本地状态用 React state，跨页偏好（视图、列宽、最近参数、草稿）用 `localStorage` 封装（键带游戏 id）。

### 4. 前端负责的派生与组合（ADR-0041 §3、ADR-0040 §4）

以下不设后端端点或字段，由前端用已有接口完成；纯计算放 `lib/`，组合放对应 `pages/` 或 `api/queries/`：

| 事项 | 做法 |
| --- | --- |
| 定时「未来几次时间」预览 | `lib/` 中用 croner 计算，版本与服务端锁同一精确版本，契约测试与服务端到期计算比对同一组向量（ADR-0017 §4）；cron ↔ 中文描述也在前端 |
| 自动分配方案预览 | 组合 `GET /jobs/{id}`（`result.assignments`）+ `GET /albums/{id}/cells` + `POST /items:search { id[] }`（分批 ≤200）；能否应用用 `:apply-plan?validate_only=true`（ADR-0026 §3） |
| 批量标记已处理 | 对选中行受限并发（≤5）逐个 `PATCH /jobs/{id}`，结果按行汇总成与 207 相同的展示（ADR-0034 §3） |
| 素材库属性表 CSV | `POST /items:search { id[] }` 取所选件 + 产品属性声明，前端生成并防 CSV 注入（以 `= + - @` 等开头的单元格加前缀），浏览器下载（ADR-0010 导出判据） |
| 注册数据列表的筛选、搜索、排序 | 一次取全（`page_size=200`）后本地处理；后端不接受这些参数 |
| 册位状态、填充计数、进度 | 按 `/cells` 返回的全部格分组计算 |
| 试玩地址 | 直接用 `POST /play-shares` 响应的 `play_url` / `lan_url`，不自己拼 |

### 5. 错误与加载

- 页面级：路由 `errorComponent` 与 `pendingComponent`（antd `Result`、`Skeleton`）。
- 操作级：变更失败用 `message` / `notification` 显示 problem 的 `title`；字段级 `errors[]` 落到表单项。
- 区分「还没有数据（给入口）」与「筛选无结果（给清除）」。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| Redux / Zustand | 服务端状态已在 TanStack Query，剩余本地状态很少 |
| React Router | TanStack Router 的搜索参数类型化更适合「网址即列表状态」 |
| SSE / WebSocket 推进度 | 用户选轮询；单用户本机足够 |
| ERP3 的多层 + 对象描述 | 返工根源 |

## 后果

- 新增一页 = `pages/` 下一个目录 + `api/queries` 里该资源的钩子。

## 依据

- ERP3 ADR-0034、ADR-0036；需求基线 §6.1、§6.4；TanStack Router 1.170、TanStack Query 5.108（npm 2026-11-28）。
