# ADR-0006：接口规范：Zalando 基准与偏差

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

用户裁定接口规则以 Zalando RESTful API Guidelines 为基准（三份行业指南中，它与 OpenAPI 工作流、按字段筛选、problem+json 最契合；Google AIP 的令牌分页与 `filter` 表达式、微软指南的 OData 语法都需要翻译层）。规则要能被机器检查，不靠人记。

## 决定

### 1. 规则

| 主题 | 规则 | Zalando 出处 |
| --- | --- | --- |
| 路径 | `/api/...`；kebab-case；资源名词复数；游戏内资源挂在 `/api/games/{game_id}/` 下 | #129、#134 |
| 版本 | 不做 URL 版本，未发布前不留兼容 | #115、#113 |
| JSON 属性 | snake_case；布尔不用否定式命名 | #118 |
| 查询参数 | snake_case；多值用重复参数（`?state=FAILED&state=CANCELED`，OpenAPI `style: form, explode: true`），类型如实声明；排序同样是数组：`?sort=-created_at&sort=title`，每项是枚举（升序与 `-` 降序各是一个值），`:search` 请求体为 `sort: string[]` | #130、#154 |
| 枚举 | OpenAPI `enum` 写全；值 UPPER_SNAKE_CASE；只传代码 | #240 |
| 数值 | `integer` / `number` 声明 `format`（`int32` / `int64` / `double`） | #171 |
| 时间 | RFC 3339 UTC；字段名以 `_at` 结尾；时长用 ISO 8601 或明确单位的整数（如 `duration_ms`） | #169、#235 |
| id | 不透明字符串（UUIDv7），字段名 `<对象>_id` 或资源自身的 `id`；注册数据例外，见偏差 | #174、#228 |
| 空值 | 字段可空写 `nullable`（3.1 用 `type: [X, "null"]`）；不用空字符串表示无 | — |
| 创建 | `POST` 集合 → `201` + `Location` + 资源；创建但异步完成的资源（`POST /jobs`）→ `202`，见「异步」 | — |
| 修改 | 平铺字段用 `PATCH`，`application/merge-patch+json`（RFC 7396）；表单整体提交的资源（定时、档位阶梯、生图设置、操作记录设置）用 `PUT` 整体替换（merge-patch 会递归合并判别联合与任意 JSON，残留旧键） | — |
| 错误 | `application/problem+json`（RFC 9457），见 ADR-0008 | #176 |
| 批量 | 逐项独立 → `207`，见 ADR-0009 | #152 |
| 异步 | 产生 Job 的操作（含 `POST /jobs`）→ `202` + Job 资源 + `Location`，见 ADR-0010 | #253 |
| 成功响应 | 直接返回资源，不套信封（列表除外，见 ADR-0007） | — |

### 2. 偏差（白名单，新增先改本 ADR 并经用户确认）

| 偏差 | 违背的原则 | 理由 |
| --- | --- | --- |
| 自定义方法 `POST /{资源}/{id}:{动作}`、`POST /{集合}:{动作}`（Google AIP-136，动作名 kebab-case） | #138 避免动作、#141 URL 只含名词 | 发布、撤回、复制、自动分配、批量删除改造成资源反而别扭，对组件复用无益 |
| 列表用页码分页并返回 `total` | #160 优先游标、#254 避免 total | 工作台表格需要页码与总数；单用户、万级数据，计数成本可忽略 |
| 复杂查询用 `POST {集合}:search`（与 `:count`） | 查询用 GET | 按游戏声明的属性筛选无法写成静态参数；类型化请求体优于字符串表达式（ADR-0007） |
| 不挂游戏前缀的路径，只有四处：`/api/games`、`/api/system-status`、`/api/openapi.json`、`/api/play/*`（tag `play-gateway`） | 游戏内资源挂 `/api/games/{game_id}/` | 前三者跨游戏；网关由令牌决定游戏，手机端不知道游戏 id（ADR-0029） |
| 单例路径（如 `/items/{id}/lineage`、`/content`、`/report`、`/image-settings`、`/audit-settings`、`/albums/{id}/cells`），逐条列在 ADR-0040 §5.5 | #134 资源名复数 | 每游戏一份的设置、对象的唯一附属表示，不是集合 |
| 注册数据（产品、Job 类型、预设、偏好、分配算子、导出器、试玩器、档位）的标识是游戏声明的 slug（kebab-case 或 snake_case），不是 UUIDv7 | 本表 id 规则 | 标识写在游戏代码里，人读、稳定、可在参数中引用 |
| 分页参数用 `page` / `page_size` | #137 约定的 `offset` / `limit` / `cursor` | 与 antd 表格的页码模型一一对应 |
| 自定义请求头 `X-Client`、`X-Request-Id`、`Idempotency-Key`，响应头 `Idempotency-Replayed` | #183 只用规定的专有头、#233 用 `X-Flow-ID` 串联 | `X-Client` 区分来源并迫使跨站写请求预检（ADR-0039）；`X-Request-Id` 是通行写法；`Idempotency-Key` 采用 IETF 草案 |
| tag `dev` 的开发端点只在 `ERP4_DEV_ENDPOINTS=true` 时注册，须 `X-Client: CLI` 与请求体确认字段 | 合同稳定 | CLI 只经 HTTP（ADR-0038），开发命令也要有端点 |
| `GET /albums/{album_id}/cells` 一次返回全部格（≤5000），不分页 | 集合必须分页 | 册位地图与列表需要整册格；上限由每册 5000 格保证 |
| 下载类 `GET`（原件、报告、证据、Job 临时文件、审计导出）返回字节流 | 集合与 JSON 规则 | 浏览器 `<a href>` 直接下载 |
| `POST /play-shares`（ADR-0040 P1）回 `201` 不带 `Location` | 创建返回 `201` 时 `Location` 指向新资源 | 单个分享没有 GET（ADR-0040 §4 已砍掉 `GET /play-shares/{id}`，列表 P2 即可），`Location` 会指向不存在的地址；为一个头恢复一个只读端点不划算（agent 裁决，M5） |

### 3. 规则测试

`tooling/test/contract/openapi-rules.test.ts` 遍历生成的 OpenAPI，逐条检查：

- 路径段 kebab-case、集合复数（单例路径表除外）、自定义方法在白名单内；游戏内资源有游戏前缀（无前缀表除外）——各表见 ADR-0040 §5；
- 属性与参数 snake_case；
- 枚举值 UPPER_SNAKE 且非空；数值有 `format`；
- 不存在用 `string` 表达的布尔、数字、数组参数（含 `sort`，无豁免）；
- 非 GET / HEAD 的操作要求 `X-Client` 头（`play-gateway` 除外）；
- 集合 `GET` 有 `page`、`page_size`，响应含 `items`、`total`、`page`、`page_size`（只豁免 `/cells`）；`sort` 只出现在 ADR-0040 写明「sort ∈」的集合上，且取值与清单所列枚举一致（注册数据列表等未标排序的集合不得有 `sort`）；
- 每个操作声明 problem+json 错误响应；problem 只含 ADR-0008 登记的扩展成员；
- `dev` tag 的端点单独计数，并检查其要求 `X-Client: CLI` 与确认字段；
- 除 `x-ref` 外不出现 `x-` 扩展关键字；
- ADR-0040 ↔ OpenAPI 双向比对（按已交付里程碑累计）：取 0040 中里程碑 ≤ 当前已交付里程碑（`tooling/contract-milestone.ts` 的常量，收口时推进）的端点「方法 + 路径」，与 OpenAPI 比对，多一个或少一个都失败；未到期的端点不得提前出现；每行「能力」「准入」「里程碑」三列非空且取值合法（ADR-0041 §5）；
- 响应字段名黑名单：`label`、`color`、`icon`、`width`、`layout`、`order_for_display`、`ui_*`、`display_*`，放行 `appearance` 内的 `icon` / `color` 与 `ReportDocument` 子树（ADR-0041 §4–5）。

不引入 Zally / Spectral；规则少于 20 条，自写更轻。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| Google AIP 全套 | 令牌分页 + `filter` 表达式需要前端翻译 |
| 微软 REST 指南 | OData 语法需专门库 |
| 不设规则测试，靠评审 | ERP3 证明靠自觉会漂 |

## 后果

- 新接口不合规，`pnpm verify` 失败。
- 偏差都登记在上表，规则测试按表放行。

## 依据

- Zalando RESTful API Guidelines：https://opensource.zalando.com/restful-api-guidelines/
- Google AIP-136：https://google.aip.dev/136；RFC 9457、RFC 7396、RFC 3339。
