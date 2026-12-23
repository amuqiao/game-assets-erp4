# ADR-0008：错误、校验与提交前检查

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

ERP3 已用 RFC 9457，标题中文，这一点保留。需求还要求：失败码有中文标题与「能否重试」提示（需求 §2.5）；新建生产「填写时自动提交前检查，问题标在字段」（§6.5）；游戏错误码以 `<游戏>_` 为前缀、中文由游戏维护；用户裁定「错误码 中文术语后端维护,前端只读」。

## 决定

### 1. 错误响应

```json
{
  "type": "about:blank",
  "title": "画作尺寸与关卡不符",
  "status": 422,
  "detail": "画作 34×36，曲线第 3 行要求 38×42",
  "code": "SPACE_CATS_ARTWORK_SIZE_MISMATCH",
  "errors": [ { "pointer": "/params/position", "code": "OUT_OF_RANGE", "message": "位置需在 1–9999 之间" } ],
  "request_id": "01J…"
}
```

- `code`：UPPER_SNAKE，全局唯一；平台码无前缀，游戏码 `<游戏 ID 大写>_`。
- `title`：来自错误注册表的中文；`detail`：本次的具体原因，可选。
- `errors[]`：字段级问题，`pointer` 是 JSON Pointer（相对请求体），`code` 取平台枚举 `FieldErrorCode`（ADR-0040 §1.6）。
- 扩展成员按 `code` 登记、各有具名 schema：`holders[]`（删除被引用）、`conflicts[]`（格冲突）、`problems[]`（导出问题，出现在 Job `failure`）；（`removed[]` 是 `:set-slots?validate_only=true` 的 200 响应里的预览数据，不是 problem 扩展）规则测试只允许登记过的成员，清单见 ADR-0040 §1.5。Job `failure` 上的扩展成员只能挂在已登记该扩展的 code 下，以纯数据经检查点传回（ADR-0014 §5）。
- 每个 problem 带 `request_id`（同 `X-Request-Id`）。

### 2. 错误注册表

- 平台模块与游戏都以值声明错误码：`{ code, status, title, hint?, retryable }`；装配时校验唯一与前缀。
- `status` 可空：只作 Job 失败码的没有 HTTP 状态；`hint` 是可选的下一步建议（后端维护的中文），Job 详情在失败处显示。
- `GET /api/games/{game_id}/error-codes` 是普通资源（游戏码 + 平台码），供 Job 详情、类型说明书显示；前端拿到 problem 时直接显示 `title`，不查表。

### 3. 状态码约定

| 情况 | 状态 |
| --- | --- |
| 请求形状不对（类型、缺字段、未知字段、写请求缺 `X-Client`） | 400，`code: INVALID_REQUEST`，带 `errors[]` |
| 资源不存在 | 404 |
| 状态不允许（如已发布的册再改；删除已删除的对象） | 409 |
| 修订号不符（`If-Match`） | 412 |
| 上传超过上限 | 413，`PAYLOAD_TOO_LARGE` |
| 写带 `ETag` 的资源却缺 `If-Match` | 428，`PRECONDITION_REQUIRED` |
| 对象已删除或已过期（证据、Job 临时文件、网关下的件） | 410 |
| 语义校验不过（参数合法但业务不成立） | 422，通用 `code: VALIDATION_FAILED`，带 `errors[]`；有更具体的模块码时用模块码 |
| 服务端故障 | 500，不暴露内部信息 |

未知字段一律拒绝（zod `strict`），不静默忽略。

### 4. 提交前检查：`validate_only` 查询参数（AIP-163）

- 不设独立的检查端点。会被「先检查再提交」的写操作在**同一路径**上接受查询参数 `validate_only=true`：执行与正式请求同一套受理逻辑的「校验段」（参数 schema、引用存在与产品匹配、对象状态、所选实现可用、乐观并发条件），**不落库、不入队、不花钱、不写审计**。
- 适用端点（ADR-0040 §1.2）：`POST /jobs`、`POST /schedules`、`PUT /schedules/{schedule_id}`、`POST /albums/{album_id}:set-slots`、`POST /albums/{album_id}:allocate`、`POST /albums/{album_id}:apply-plan`。
- 响应：通过返回 `200 { "ok": true, …预览 }`；不通过返回与正式请求相同的 problem（422 + `errors[]`，或该端点登记的 409）。预览数据按端点具名定型，目前只有 `:set-slots` 带 `removed[]`（将被移出本册的件）；其余端点只回 `{ ok: true }`。不带参数时是原响应（`201` / `202` / `200` + 资源）。
- OpenAPI 在同一 operation 上按状态码区分响应：`200` 是检查结果 schema，`201` / `202`（或带资源的 `200`）是正式结果。`:set-slots` 与 `:apply-plan` 正式成功也是 `200`，二者的 schema 用 `oneOf` 加判别字段 `ok` 区分；生成的类型由前端 `api/` 层按是否传 `validate_only` 收窄。
- 请求头：`validate_only` 下忽略 `Idempotency-Key`；`If-Match` 可选，带了就校验（不符照常 412），不带不报 428。
- 前端分工：rjsf + ajv 做即时格式提示（与后端 zod 同源的 JSON Schema，只作提示）；停止输入后防抖带 `validate_only=true` 调用，以后端结果为准标在字段上（权威校验）。

补充（M1 实施）：`errors[].pointer` 对非请求体字段带位置前缀（`/query/…`、`/path/…`、`/headers/…`）；请求体字段直接用 JSON Pointer。非法 `Host` 返回 400 `INVALID_REQUEST`。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 错误中文由前端按 code 映射 | 游戏错误码由游戏声明，前端事先不知道；违背「错误术语后端维护」 |
| 只靠前端 ajv 校验 | 与后端 zod 是两套实现，会出现前端通过、后端拒收 |
| 独立检查方法（`jobs:validate`、`:validate-structure` 等） | 与正式请求同体同校验的 dry-run 副本，每个写操作多一个端点，违反 ADR-0041 §4 第 2 条（先给已有端点加通用参数，不新开）；AIP-163 的 `validate_only` 是通行做法，OpenAPI 按状态码区分两种响应即可 |

## 后果

- 前端显示错误不需要任何映射逻辑。
- 受理逻辑必须写成「先校验、后落库」的两段，`validate_only` 只跑前一段。
- 规则测试检查：带 `validate_only` 的 operation 必须声明 `200` 检查结果响应，且只出现在本节列出的端点上。

## 依据

- RFC 9457；Zalando #176；Google AIP-163（Change validation）。
- ERP3：ADR-0009（错误标题中文）、ADR-0030 原则 6。
