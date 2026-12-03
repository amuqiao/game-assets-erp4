# @erp4/mod-texts

文本生成子 Job、供应商与每游戏文本模型设置（细节层）。规则与理由以 [ADR-0019](../../docs/adr/0019-images-and-cost.md) §8–§15 与 [ADR-0040](../../docs/adr/0040-api-inventory.md) §2.4a 为准。

> 状态：首版已实现（2026-12-01）。`texts.generate`（exec / LEAF）、`FAKE`（`fake-schema`）与 `OPENAI`（Responses API）供应商、X1–X2、配置检查器 `TEXT_PROVIDER_NOT_SET`。首版不计费：没有价格表、调用台账与熔断，结果只记 `usage`。

## 入口

| 子路径 | 内容 | 谁能用 |
| --- | --- | --- |
| `@erp4/mod-texts` | 模块 id、`TEXTS_ERRORS`、`TEXTS_GENERATE_JOB_TYPE`、`TEXT_PROVIDER_TIMEOUT_MS`（120 s）、资源 schema（`TextSettings`、`TextProviderOption`、`TextModel`）、枚举 `TextProvider`、类型 `FrozenTextProvider` | host |
| `@erp4/mod-texts/module` | `textsModule`（静态声明：名字、依赖、错误码；未绑定就构建会抛错）、`textsModuleWith(options)`、`textsParts`（装配好的 Job 类型、路由、用例与配置检查器，测试同用）、`createFakeTextProvider`、`fakeOutcome`、类型 `TextsModuleOptions`、`FakeTextOptions`、`TextRequest`、`TextOutcome` | 只有 host 与本模块测试 |
| `@erp4/mod-texts/tables` | `texts` schema 的表 | 只有迁移 |

依赖：`jobs`（`texts.generate` 在引擎上运行，用平台叶子合同 `ctx.guard(tx)`、`ctx.deadline_ms`、`ctx.signal`，根受理钩子 `rootAdmit` 与本类型受理钩子 `admit`）。没有模块依赖 `texts`：游戏按类型名提交子 Job。运行时依赖 `openai` 7.57.0（与 `images` 同一库同一版本）；客户端构造与错误分类在 `@erp4/platform/openai`（ADR-0019 §8）。

**进程选项**：模块不读环境变量。host 构建时注入 `TextsModuleOptions`：`openai: { apiKey, baseUrl } | null`（与生图共用 `apps/server/host/process.ts` 的 `openaiAccount`），`configured` 只看它是否为 null。测试另可注入 `fake.script`（按请求编排拒绝、不可用、输出不可用或等待；`made()` 是假供应商自己会给的结果）与 `now`。

## 接口（ADR-0040 §2.4a）

| # | 方法 | 路径 | 说明 |
| --- | --- | --- | --- |
| X1 | GET | `/text-settings` | `TextSettings` + `ETag`；未设置时 `provider`、`default_model` 为 `null`、`revision` 0 |
| X2 | PUT | `/text-settings` | `If-Match`（缺失 428、不符 412）；模型不属于供应商 `TEXT_MODEL_UNKNOWN`，OpenAI 没账号 `TEXT_PROVIDER_NOT_CONFIGURED`；修订号 +1，审计 `TEXT_SETTINGS_UPDATE`（`TEXT_SETTINGS` 对象，before / after 为 `{ provider, default_model, revision }`） |

`ETag` = `etagOf("text-settings", game_id, revision)`；写入先取每游戏事务级咨询锁（首次保存没有行可锁）再 `FOR UPDATE`。

## 错误码

受理（422）：`TEXT_PROVIDER_NOT_SET`、`TEXT_MODEL_UNKNOWN`、`TEXT_PROVIDER_NOT_CONFIGURED`（兼作执行失败码）、`TEXT_PARAM_UNSUPPORTED`。执行失败（均可重试，重试即重新请求）：`TEXT_PROVIDER_REJECTED`（4xx，408 除外）、`TEXT_PROVIDER_UNAVAILABLE`（408、5xx、网络、超时、中止）、`TEXT_OUTPUT_INVALID`（`detail` 只写 `INCOMPLETE` / `REFUSED` / `NOT_JSON` / `MALFORMED`）。截止与取消用引擎的 `JOB_TIMEOUT` 与取消。

## `texts.generate`

- **形态**：`INTERNAL`、exec（LEAF）、不标 `paid`；队列 `texts.generate`（全局并发 4、每分钟 50 次）；`timeout_ms` 5 分钟；不声明自动重试。
- **参数**（zod 严格）：`messages`（`system` / `user`，1–8 条，合计 ≤ 32 000 字符）、`output`（`{ kind: "TEXT" }` 或 `{ kind: "JSON", name, schema }`，`name` 形如 `^[a-z0-9_]{1,64}$`，`schema` ≤ 16 KB）、`max_output_tokens`（256–16 000）、可选 `reasoning_effort`（`none`…`max`）、`temperature`、`top_p`、`model`（根冻结的模型优先）。
- **结果**：`{ text, output, model, finish: "COMPLETED", usage }`；`output` 在 `JSON` 时为 `JSON.parse(text)`，`TEXT` 时为 `null`；`usage = { input_tokens, cached_input_tokens, output_tokens, reasoning_tokens }` 或 `null`。平台只保证是合法 JSON，schema 之外的语义由调用方校验。
- **受理**：`rootAdmit`——调用闭包含本类型的根受理时（含 `validate_only`）读本游戏设置，未设置 `TEXT_PROVIDER_NOT_SET`，OpenAI 没账号 `TEXT_PROVIDER_NOT_CONFIGURED`，设置里的模型已不在字典 `TEXT_MODEL_UNKNOWN`；通过则把 `text_provider: { provider, model }` 冻结进根的 `basis`，子 Job 继承。`admit`——按冻结的模型核对 `reasoning_effort`、`temperature`、`top_p`（`domain/params.ts`），不合即 `TEXT_PARAM_UNSUPPORTED`，不静默丢弃。
- **执行**（`application/generate.ts`）：`ctx.guard(tx)` → 剩余截止不足 120 s + 5 s 即 `JOB_TIMEOUT` → 一次请求（带 `ctx.signal`：取消或截止即中止在途请求）→ 分类。没有台账：崩溃恢复与人工重试会整段重跑、重新请求。
- **日志**：只记 `job_id`、尝试号、供应商、模型、结果分类、状态码、原因、`usage` 与耗时；不记消息、schema、模型输出与供应商错误消息。

## 供应商与模型（`domain/models.ts`，首个为默认）

| 供应商 | 模型 | `reasoning_effort` | `temperature` / `top_p` |
| --- | --- | --- | --- |
| `OPENAI` | `gpt-6-luna`（默认） | `none`…`max`，模型默认 `medium` | 仅 `effort = none`（实测） |
| `OPENAI` | `gpt-5.4-mini` | `none`…`xhigh`，模型默认 `none` | 不允许（未实测） |
| `OPENAI` | `gpt-6.1-terra` | `none`…`max`，模型默认 `medium` | 不允许（未实测） |
| `OPENAI` | `gpt-6.2-sol` | `low`…`max`（拒绝 `none`），默认未写明 | 不允许（未实测） |
| `FAKE` | `fake-schema` | 全部接受、忽略 | 接受、忽略 |

- `OPENAI`（`infrastructure/openai-provider.ts`）：`client.responses.create({ model, input, text: { format }, max_output_tokens, reasoning?, temperature?, top_p?, store: false, stream: false }, { signal })`；`format` 为 `json_schema`（`strict: true`）或 `text`；响应用 zod 解析 `status`、`output[].content[]`（`output_text` / `refusal`）与 `usage`（含 `cached_tokens`、`reasoning_tokens`）。`incomplete` → `INCOMPLETE`，有 `refusal` → `REFUSED`，形状不对、非 `completed` 或响应体不是 JSON → `MALFORMED`。
- `FAKE`（`infrastructure/fake-provider.ts`）：`TEXT` 返回 `fake:<sha256(messages) 前 16 位>`；`JSON` 按 schema 造合法实例（对象取全部属性、数组取 `minItems` 个、`enum` 取第 `(h + k) mod n` 个、数字取 `minimum` 或 0、`anyOf` 取第一支、本文档 `$ref`；有 `pattern` → `TEXT_PARAM_UNSUPPORTED`）。字符串取 `<属性名>-<8 位十六进制>`，8 位取自「请求摘要 + 该值的 JSON 指针」的摘要，同名字符串因位置不同而不同（ADR-0019 §15 第 1 条：只按请求摘要取同一个 `h` 时，调用方「名字不重复」一类校验永远不过）。`usage` 按字符数 ÷ 4。

## 表（迁移 `migrations/sql/0013_texts.sql`）

`texts.settings`：`game_id` PK、`provider`（`CHECK IN ('OPENAI','FAKE')`）、`default_model`、`revision`（≥ 1）、`updated_at`。本模块唯一的表；`game_id` 是 games 模块的 id，不建外键。

## 配置检查器

`TEXT_PROVIDER_NOT_SET`（`interface/config-checker.ts`）：游戏的某个 Job 类型沿 `child_types` 能到达 `texts.generate`、且本游戏没有文本模型设置时，Y2 报一条，对象为该游戏的 `TEXT_SETTINGS`。

## 测试

- `test/unit`：参数 schema 与条件能力（`params.test.ts`）、`fake-schema`（确定性、数组内 enum 互异、`minItems`、`pattern` 报错）、OpenAI 适配器经 msw（请求体形状、`store: false`、不读 `OPENAI_*`、拒绝 `OPENAI_CUSTOM_HEADERS`、一次请求、4xx / 408 / 5xx / 网络 / 中止分类、`incomplete` / `refusal` / 非 JSON、`usage` 含缓存与推理 token）、执行（截止门、结果映射、日志里没有提示词与输出）、设置用例（If-Match、审计、冻结）。
- `test/http`：X1、X2 的校验、`428` / `412` / `422`、`ETag`。
- `test/integration`：真实引擎 + 假供应商：受理预检与冻结（含 `validate_only`）、子 Job 受理时按冻结的 `gpt-6-luna` 拒绝 `effort = low` + `temperature`、成功结果与 `usage`、拒绝后人工重试重新请求、输出不可用、取消中止在途请求。
- e2e 由 bead-bus2 的主链路承担（[bead-bus2 ADR-0005](../../games/bead-bus2/docs/adr/0005-artwork-data.md) §3）。
