# @erp4/mod-play

试玩分享、只读试玩网关、试玩器静态资源托管与试玩器列表（细节层）。规则与理由以 [ADR-0029](../../docs/adr/0029-players-and-play-gateway.md)、[ADR-0039](../../docs/adr/0039-security-and-cost.md) §1、[ADR-0013](../../docs/adr/0013-layering-and-assembly.md) §3 与 [ADR-0040](../../docs/adr/0040-api-inventory.md) §2.1（G8）、§2.7 为准。

> 状态：M5 完成（2026-11-30）。G8、P1–P3、W1–W3 已实现（M4）；M5：W1 的产品投影改用 `GamesService.declaredProduct`（删除了本模块的副本）；试玩器静态托管、构建产物检查与局域网监听在 host（`apps/server/host/http/players.ts`、`lan-app.ts`）。

## 入口

| 子路径 | 内容 | 谁能用 |
| --- | --- | --- |
| `@erp4/mod-play` | 模块 id、`PLAY_ERRORS`、`PLAY_SHARE_LIMITS`（PLAY 1–720 小时、默认 168；PREVIEW 固定 10 分钟）、`PLAY_GATEWAY_GROUP`（`"play-gateway"`）、`PLAYER_BUILD`（构建产物 `dist/player`、源码 `src/shared` + `player`、清单 `.erp4-sources.json`）、资源 schema（`Player`、`PlayShare`、`PlayShareCreated`、`PlayShareContext`）、枚举 `PlayerUse` / `PlayShareState` | host、`tooling/players-build.ts` |
| `@erp4/mod-play/module` | `playModule`、`createPlayModule(addresses)`（绑定试玩器地址）、`PlayAddresses`、`playParts`（`depends: ["games", "items"]`） | 只有 host |
| `@erp4/mod-play/tables` | `play` schema 的表 | 只有迁移 |

依赖：`items`（分享的件、原件与来源）、`games`（W1 的产品声明：schema `Product` 与投影 `GamesService.declaredProduct`，与 G2 同一份，M5 2E 删除了本模块的副本）。

## 接口

| # | 路径 | 行为 |
| --- | --- | --- |
| G8 | `GET /players`（OpenAPI tag `games`；前端按 `product_ids`、`uses` 本地筛） | 游戏声明的试玩器，按声明顺序 |
| P1 | `POST /play-shares`（201 + `PlayShareCreated`，不带 `Location`：没有单个分享的 GET，ADR-0006 偏差） | 判定顺序：`PREVIEW` 带 `ttl_hours` → 422 `VALIDATION_FAILED`；试玩器 `PLAYER_NOT_FOUND`、用途 `PLAYER_USE_MISMATCH`；件不存在 404 `NOT_FOUND`、已删 409 `ITEM_DELETED`（`FOR SHARE` 锁住到写完）；产品 `PLAYER_PRODUCT_MISMATCH`。`token` 只此一次，库里只存 SHA-256；`play_url` / `lan_url` 是绝对地址 `<base>/players/<game>/<entry>#token=<令牌>`；写 `PLAY_SHARE_CREATE` |
| P2 | `GET /play-shares`（`state[]`、`purpose[]`（缺省只 `PLAY`）、`item_id`、`player_id`、`created_at_from/to`（闭开）；sort ∈ `created_at`、`expires_at`，缺省 `-created_at`，`id` 降序决胜） | `state` 在 SQL 里按同一规则读时算（撤销优先） |
| P3 | `POST /play-shares/{share_id}:revoke` | `FOR UPDATE` 后按 `revokeRefusal` 判 409（与 `actions.revoke` 同一规则）；写 `PLAY_SHARE_REVOKE`（前后快照，不含令牌与哈希） |
| W1 | `GET /api/play/share`（路由组 `play-gateway`；`Authorization: Bearer <令牌>`） | 分享、游戏、产品声明（与 G2 同形）、件与来源清单（已清除的来源不列） |
| W2 | `GET /api/play/content` | 原件字节，`ETag` = `"<sha256>"` |
| W3 | `GET /api/play/sources/{role}?position=` | 来源件原件；单件角色的唯一来源是 position 0；无此来源 `PLAY_SOURCE_NOT_FOUND` |

网关：令牌 = 分享 id（UUIDv7）+ `.` + 32 字节随机串（base64url，43 字符）；格式不对在开事务前就判 404；按 id 取行后用 `timingSafeEqual` 比对哈希；不存在、过期、撤销、格式不对、试玩器或产品已离开代码一律 404 `PLAY_SHARE_NOT_FOUND`（同一 problem 体），件已删或已清除 410 `PLAY_ITEM_DELETED`。W1–W3 的全部响应（含错误）带 `Cache-Control: private, no-store` 与 `Vary: Origin, Authorization`。

试玩器地址：只有 api 进程知道 `ERP4_API_URL` 与 `ERP4_PLAY_PUBLIC_HOST`，由 host 用 `assembleHost({ play })` 绑定（`createPlayModule(addresses)`）；worker 与离线导出不绑定，此时创建分享明确报错。

路由组：W1–W3 的 `group: "play-gateway"`。host（`apps/server/host/http/route-groups.ts`）把这一组放进 prefix 为 `/api/play/` 的封装作用域，作用域内注册 `@fastify/cors`（`origin: ["null"]`、`methods: ["GET"]`、`allowedHeaders: ["Authorization"]`、`exposedHeaders: ["ETag"]`、`strictPreflight`）；装配校验保证该 prefix 不是任何其他路由的字符串前缀。本机访问守卫放行 CORS 预检（不要求 `X-Client`，仍校验 `Host`）。试玩器静态资源 `/players/<game_id>/**`（`@fastify/static` + `@fastify/helmet`，装在 `apps/server`）、启动时的构建产物检查与局域网第二监听由 host 装配，见 `apps/server/README.md`。

## 错误码

`PLAYER_NOT_FOUND` 422、`PLAYER_PRODUCT_MISMATCH` 422、`PLAYER_USE_MISMATCH` 422、`PLAY_SHARE_ALREADY_REVOKED` 409、`PLAY_SHARE_EXPIRED` 409（二者也是 `actions.revoke` 的原因码）、`PLAY_SHARE_NOT_FOUND` 404（网关对一切无效令牌）、`PLAY_ITEM_DELETED` 410、`PLAY_SOURCE_NOT_FOUND` 404。`ITEM_DELETED`（items）复用。

## 表（迁移 `migrations/sql/0009_play.sql`）

### `play.shares`

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `uuid` PK | UUIDv7，也是令牌的前半段（只用于定位行） |
| `game_id` | `text` | 跨模块只存 id |
| `item_id` | `uuid` | 跨模块只存 id，不建外键：分享不阻止删除件 |
| `player_id` | `text` | 游戏声明的试玩器 id |
| `purpose` | `text` | `PLAY` / `PREVIEW`（`CHECK`） |
| `token_hash` | `text` | 整个令牌（分享 id + 256 位随机串）的 SHA-256，64 位小写十六进制；唯一 `shares_token_hash`；比对用 `timingSafeEqual` |
| `created_at` | `timestamptz` | |
| `expires_at` | `timestamptz` | `CHECK > created_at` |
| `revoked_at` | `timestamptz` 可空 | `CHECK >= created_at` |

`state`（`ACTIVE` / `EXPIRED` / `REVOKED`）读时由 `expires_at`、`revoked_at` 算出，不存。索引：`shares_game_purpose_created_idx (game_id, purpose, created_at)`（P2 默认筛选与排序）、`shares_item_idx (game_id, item_id)`（按件筛、预览分享复用）。
