# ADR-0042：文本生成

- 状态：已采纳（2026-11-30；用户裁定默认模型 `gpt-6-luna`、首版不做计费，其余按推荐项；2026-12-01 实现，见文末「实施偏差」）
- 日期：2026-11-30

## 结论

- 新建业务模块 **`texts`**（schema `texts`），不把 `images` 扩成通用 AI 模块。它提供平台 Job 类型 `texts.generate`（内部可见、exec / LEAF）：**一次执行发一次请求**，支持结构化输出（JSON Schema）。
- **首版不做计费**（用户裁定「计费先不做」）：没有价格表、不记费、没有「只买一次」台账与熔断，不标 `paid`。Job 结果照样记录 `usage`（输入、缓存、输出、推理 token），供以后补计费，但不换算金额。
- 依赖：`texts` → `jobs`、`platform`；其他模块不依赖 `texts`（游戏按类型名提交子 Job）。**依赖方向不变**。
- 供应商：`FAKE`（免费、确定性，按请求的 JSON Schema 造实例）与 `OPENAI`（官方 SDK `openai` 7.57.0 的 **Responses API**，`text.format = json_schema, strict: true`）。`openai` 已是 `modules/images` 的依赖，`texts` 只是同一库同一版本加到另一个包。
- **默认模型 `gpt-6-luna`**（用户裁定）。`temperature` / `top_p` 只在 `reasoning_effort = none` 时允许（实测，§5）。
- 设置：`GET/PUT /text-settings`（每游戏一份 `{ provider, default_model }`，`If-Match`），照 `/image-settings` 写；受理时未设置 → `TEXT_PROVIDER_NOT_SET`。接口清单增 2 个端点（79 → 81）。
- 密钥复用 `ERP4_OPENAI_API_KEY`；日志不出现请求体与模型输出；测试一律 `FAKE` 与 msw，真实调用按 [ADR-0039](0039-security-and-cost.md) §3 授权。

## 背景

- 用户裁定（2026-11-30）：画作生图前要有「提示词调优步骤」，用文本大模型把主题扩写成详细提示词（「提示词太简单了……让画面复杂一点」；对「大模型扩写」方案「直接做 b」）；「设置默认扩写模型为 GPT-6-Luna」；「计费先不做」。
- 平台目前只有图像生成（`modules/images`）。[ADR-0019](0019-images-and-cost.md)「后果」写明「文本类 AI 调用……出现时按同一『调用位置』模式扩展，先改本 ADR」。本 ADR 首版**不**扩展调用台账（不计费，便宜到可以重发），采纳后把 ADR-0019 那句改为指向本 ADR；以后补计费时再开 ADR 修订，届时按 ADR-0019 §3 的台账模式扩展。
- 游戏只依赖 `@erp4/sdk`（ADR-0003、ADR-0027），不能自己调 `openai`；文本调用必须是平台 Job，才能在 Job 树里可见、可重试、受截止与取消约束。
- 价格参考（**只作参考，首版不进代码**；2026-11-30 核实，USD / 百万 token，Standard、≤ 272K 上下文）：

  | 模型 | 输入 | 缓存输入 | 输出 | 来源 |
  | --- | --- | --- | --- | --- |
  | `gpt-6-luna` | 0.10 | 0.01 | 0.50 | 定价页、模型页 |
  | `gpt-5.4-mini` | 0.75 | 0.075 | 4.50 | 定价页、模型页（默认快照 `gpt-5.4-mini-2026-03-17`） |
  | `gpt-6.1-terra` | 1.00 | 0.05 | 5.00 | 仅定价页 |

  一次扩写（输入 1.5–2k token、输出含推理约 1–2.5k）按 `gpt-6-luna` 约 0.0007–0.0015 USD。
- 改动门槛（ADR-0002 §3）：新增业务模块按指南；ADR-0040 新增端点需用户确认，所以写成 ADR。依赖方向、运行时依赖类别都不变。

## 决定

### 1. 模块归属：新建 `texts`

| 维度 | A. 新建 `texts`（推荐） | B. 扩展 `images` 为通用 `ai` 模块 |
| --- | --- | --- |
| 限界上下文 | 「生成一段文本」与「买一张图 + 证据（PNG 校验、对象存储、7 天过期、凭证据重选）」是两件事；文本没有证据对象 | 一个模块混两种产物，证据、清理、熔断按产物再分支 |
| 依赖方向 | `texts` → `jobs`、`platform`；无模块依赖它；不变 | 不变，但 `images` 的职责与表名要改 |
| 费用与台账 | 首版不计费、无台账；以后补计费时照 ADR-0019 §3 的模式建本模块的台账 | 要么共用台账（两种状态机），要么文本也走生图那套重型台账 |
| 改动面 | 新模块，`images` 不动（除 §1 末的可选抽取） | 改已实现、经崩溃测试的 `images`，回归面大 |
| 设置 | 生图与扩写可选不同供应商与模型 | 一份设置里放两套字段 |

- ADR-0012 §1 表加第 12 行：`texts` | 文本生成子 Job、供应商与每游戏设置 | `texts.settings`。
- 两个模块都要构造 OpenAI 客户端，构造约束（压掉 `OPENAI_*`、拒绝 `OPENAI_CUSTOM_HEADERS`、`maxRetries: 0`、请求时取 `fetch`、错误分类）是同一份技术底座：推荐把 `createOpenAIClient`、`classifyError` 从 `modules/images/infrastructure/openai-provider.ts` 挪到 `@erp4/platform/openai` 子路径共用（先例：ZIP 线程池 M5 挪到 `@erp4/platform` 子路径）（待讨论 1）。

### 2. Job `texts.generate`

| 项 | 值 |
| --- | --- |
| 可见性 / 形态 | `INTERNAL` · exec（LEAF）；只能由 run 作为子 Job 提交 |
| 付费标记 | 不标 `paid`（首版不计费），不进 production 的付费子类型与「停止购买」 |
| 队列 | `texts.generate`，`globalConcurrency: 4`、每分钟 50 次（ADR-0015 §3） |
| 超时 | `timeout_ms` 5 分钟；供应商请求超时 `TEXT_PROVIDER_TIMEOUT_MS` = 120 s |
| 重试 | `retriesAllowed = false`（ADR-0015 §5）；不声明自动重试。崩溃恢复与人工重试会整段重跑、**重新请求**（§3） |

参数（zod 严格，未知键拒绝）：

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| `messages` | `[{ role: "system" \| "user", content: string }]`，1–8 条，合计 ≤ 32 000 字符 | 不支持 assistant 回合与工具调用（无需求） |
| `output` | `{ kind: "TEXT" }` 或 `{ kind: "JSON", name, schema }` | `name` 形如 `^[a-z0-9_]{1,64}$`；`schema` 是 JSON Schema 对象（≤ 16 KB），调用方负责满足 OpenAI strict 要求（全部字段 `required`、`additionalProperties: false`；支持 `enum`、`anyOf`、`minItems`/`maxItems`、`pattern`；**不支持 `maxLength`、`uniqueItems`**，长度、去重等由调用方事后校验） |
| `max_output_tokens` | 整数 256–16 000，默认 4 000 | 含推理 token；到顶即 `incomplete`（§4） |
| `reasoning_effort` | `none` / `low` / `medium` / `high` / `xhigh` / `max`，可选 | 只取模型字典里该模型支持的值；不传用模型默认 |
| `temperature`、`top_p` | 可选 | 按模型字典的条件能力判定（§5）：不允许时受理即 422 `TEXT_PARAM_UNSUPPORTED`，不静默丢弃 |
| `model` | 可选 | 根冻结的 `text_provider.model` 优先（同生图） |

结果：`{ text, output, model, finish, usage }`——`text` 是模型输出原文；`output` 在 `kind = JSON` 时为 `JSON.parse(text)`（`TEXT` 时 `null`）；`finish` 恒为 `COMPLETED`（其他情形是失败，§4）；`usage = { input_tokens, cached_input_tokens, output_tokens, reasoning_tokens }`，没有用量时为 `null`。结果几 KB，直接放 Job 结果，不另建证据对象；调用方把需要的内容写进自己的报告。

受理：`rootAdmit` 沿调用闭包，根的任一后代是 `texts.generate` → 受理时（含 `validate_only`）读本游戏 `/text-settings`：未设置 → 422 `TEXT_PROVIDER_NOT_SET`；`OPENAI` 无账号 → 422 `TEXT_PROVIDER_NOT_CONFIGURED`；通过则把 `text_provider: { provider, model }` 冻结进根的 `basis`，子继承。子 Job 受理时按冻结的模型校验 `reasoning_effort`、`temperature`、`top_p`。配置检查器：游戏某类型能到达 `texts.generate` 而未设置时报 `TEXT_PROVIDER_NOT_SET`。

### 3. 执行

1. `ctx.guard(tx)` 确认本尝试存活；剩余截止 < 120 s + 5 s → `JOB_TIMEOUT`（可重试）。
2. 调用供应商：一次请求，接 `cancelSignal` 与截止信号（不计费，中止在途请求只损失一次便宜调用）。
3. 分类结果（§4），成功则写 Job 结果。

不建调用台账、不判同根熔断。worker 停机时在途请求随 DBOS 停机被中止，恢复后整段重跑。

### 4. 结果分类与错误码

| 情形 | 码 | 可重试 |
| --- | --- | --- |
| 受理时未设置供应商 | `TEXT_PROVIDER_NOT_SET`（422） | — |
| 设置或冻结的模型不在字典 | `TEXT_MODEL_UNKNOWN`（422） | — |
| `OPENAI` 无账号 | `TEXT_PROVIDER_NOT_CONFIGURED`（422，兼作执行失败码） | — |
| 参数与模型能力不符（`reasoning_effort` 不支持；非 `none` 时传 `temperature` / `top_p`） | `TEXT_PARAM_UNSUPPORTED`（422） | — |
| 4xx（408 除外）：明确拒绝 | `TEXT_PROVIDER_REJECTED` | 是 |
| 408、5xx、网络错误、超时 | `TEXT_PROVIDER_UNAVAILABLE` | 是 |
| 收到响应但不可用：`status = incomplete`（到 `max_output_tokens`）、`refusal`、`kind = JSON` 时 `text` 不能 `JSON.parse`、响应外壳不合 zod | `TEXT_OUTPUT_INVALID`（`detail` 只写原因 `INCOMPLETE` / `REFUSED` / `NOT_JSON` / `MALFORMED`，不写模型原文） | 是（重试即重新请求，结果可能不同） |
| 取消、截止 | 引擎的取消与 `JOB_TIMEOUT` | 按引擎 |

- 平台只保证「是合法 JSON」，不按 schema 再校验语义：strict 模式已按 schema 约束生成，schema 之外的规则只有调用方知道。调用方用自己的 zod schema 校验（游戏侧用 `z.toJSONSchema` 从同一个 zod schema 生成 `output.schema`，一份定义两处用）。

### 5. 供应商与模型

适配器（`texts/infrastructure/openai-provider.ts`）：`client.responses.create({ model, input: messages, text: { format }, max_output_tokens, reasoning?, temperature?, top_p?, store: false })`，非流式；响应用 zod 解析 `status`、`incomplete_details`、`output[].content[]`（`output_text` / `refusal`）、`usage`（`input_tokens`、`input_tokens_details.cached_tokens`、`output_tokens`、`output_tokens_details.reasoning_tokens`）。`store: false`：不在 OpenAI 侧留存会话。

| 接口 | 取舍 |
| --- | --- |
| Responses API（推荐） | `gpt-6-luna` 模型页标明 Responses 与 Chat Completions 都支持，但 Chat Completions「只在 `reasoning_effort = none` 时支持函数调用」；Responses 是推理模型的主接口，`text.format` 承载 json_schema，refusal 与 `incomplete` 都在结构里；SDK 7.57.0 已含 `responses` 资源与 `ResponseFormatTextJSONSchemaConfig` 类型 |
| Chat Completions | 同样支持 `response_format: json_schema`；不选：多一套响应形状，推理 token 与 refusal 的结构较旧 |

模型字典（`texts/domain/models.ts`，首个为默认；不含价格）：

| 供应商 | 模型 id | `reasoning_effort` | `temperature` / `top_p` | 用途 |
| --- | --- | --- | --- | --- |
| `OPENAI` | **`gpt-6-luna`（默认）** | `none` / `low` / `medium`（默认）/ `high` / `xhigh` / `max` | **仅 `effort = none` 时允许** | 扩写这类短结构化输出 |
| `OPENAI` | `gpt-5.4-mini`（可选） | `none`（默认）/ `low` / `medium` / `high` / `xhigh` | 未实测 → 首版一律不允许 | 若 luna 质量不够，第一个替换候选 |
| `OPENAI` | `gpt-6.1-terra`（可选） | 未核实 → 首版只允许不传 | 未实测 → 首版一律不允许 | 质量上限对照 |
| `FAKE` | `fake-schema` | 全部接受、忽略 | 接受、忽略 | 测试与开发 |

- `gpt-6-luna` 的条件能力是**实测结果**（主 agent，2026-11-30，对 Responses API 直接请求）：`reasoning.effort = none` 时 `temperature = 0.2` 返回 200；`effort = low` 时传 `temperature` 或 `top_p` 都返回 400「Unsupported parameter: 'temperature' / 'top_p' is not supported with this model.」。官方模型页没写这条；`effort` 的取值来自模型页（没有 `minimal`）。字典把它写成「允许 `temperature` / `top_p` 的 effort 集合」，`gpt-6-luna` 为 `{ none }`，其余模型为空集，实测后再补。
- `fake-schema`（免费、确定性）：`kind = TEXT` 返回 `fake:<sha256(messages) 前 16 位>`；`kind = JSON` 按 schema 造一个合法实例——对象取全部属性；数组取 `minItems` 个元素；`enum` 取第 `(h + k) mod |enum|` 个值（`h` 由请求摘要派生，`k` 为元素在所在数组里的序号，同一数组内对象元素的同名 enum 字段因此尽量互不相同）；字符串取 `<属性名>-<h 的 8 位>`（有 `pattern` → `TEXT_PARAM_UNSUPPORTED`）；数字取 `minimum` 或 0；`anyOf` 取第一支。同请求同字节；`usage` 按字符数 ÷ 4 造数。
- 进程配置：`ERP4_OPENAI_API_KEY`、可选 `ERP4_OPENAI_BASE_URL`，与生图共用（`apps/server/host/process.ts` 的 `openaiAccount` 注入两个模块）。

### 6. 设置与接口（ADR-0040 增补 §2.4a texts，2 个）

| # | 方法 | 路径 | 用途 | 请求 | 响应 | 错误 | 页面 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| X1 | GET | `/text-settings` | 算子页「扩写」一节 | — | `TextSettings` + `ETag`；未设置时 `provider`、`default_model` 为 `null`、`revision` 0 | — | 设置 · 算子 |
| X2 | PUT | `/text-settings` | 设置供应商与默认模型 | `If-Match`；`{ provider, default_model }` | `200` + `TextSettings` + 新 `ETag` | `PRECONDITION_*`、`TEXT_MODEL_UNKNOWN` 422、`TEXT_PROVIDER_NOT_CONFIGURED` 422 | 同上 |

- `TextSettings` 与 `ImageSettings` 同形；`ETag = etagOf("text-settings", game_id, revision)`；写入先取每游戏事务级咨询锁再 `FOR UPDATE`；审计 `TEXT_SETTINGS_UPDATE`（对象种类 `TEXT_SETTINGS`）。
- ADR-0040 同步：§1.1 `If-Match` / `ETag` 列表、§2.12 端点数（texts 2，合计 81）、§3「算子」页行、§5.5 单例路径加 `/text-settings`；§1.6 平台枚举加 `TextProvider`（`OPENAI`、`FAKE`）；错误注册表加 §4 的码。
- 表 `texts.settings`：`game_id` PK、`provider`（`CHECK IN ('OPENAI','FAKE')`）、`default_model`、`revision`、`updated_at`。迁移 `migrations/sql/00NN_texts.sql`。这是本模块唯一的表。

### 7. 密钥与日志

- 密钥只来自 `ERP4_OPENAI_API_KEY`，显式传入 SDK；不读 `OPENAI_API_KEY`（ADR-0039 §2）。
- 日志只记 `job_id`、模型、状态码、原因分类、`usage` 与耗时；**不记 `messages`、`schema`、模型输出与供应商错误消息**（可能回显请求）。提示词与输出只进 Job 结果（数据库），由调用方决定写进哪份报告。
- 测试、CI、`verify:full` 一律 `FAKE` 与 msw；真实调用只在用户当次授权并给出上限时执行（ADR-0039 §3）。首版不计费，真实调用的花费按 `usage` 与「背景」的参考价手算，写进交付说明。

### 8. 测试

| 层 | 测什么 |
| --- | --- |
| unit | 参数 schema（未知键、`reasoning_effort` 取值、`temperature` / `top_p` 的条件能力）；`fake-schema` 实例生成（确定性、数组内 enum 尽量互异、`minItems`、`pattern` 报错）；OpenAI 适配器经 msw：请求体形状（`text.format`、`store: false`、`effort ≠ none` 时不带 `temperature`）、不读 `OPENAI_*`、拒绝 `OPENAI_CUSTOM_HEADERS`、只发一次、4xx / 408 / 5xx / 超时分类、`incomplete` / `refusal` / 非 JSON → `TEXT_OUTPUT_INVALID`、`usage` 解析（含缓存与推理 token）、日志里没有提示词原文（捕获 pino 输出断言） |
| http | X1、X2 的校验、`428` / `412`、`ETag`、审计 |
| integration | 真实引擎 + 假供应商：受理预检与冻结（含 `validate_only`）、受理时的参数能力校验、成功结果与 `usage`、拒绝后人工重试重新请求、截止门、取消中止在途请求 |
| e2e | 由 bead-bus2 的主链路承担（B2-0016 §9）：游戏 run → `texts.generate`（`FAKE`）→ `images.generate`（`FAKE`）→ 落件 |

## 理由

- 按限界上下文拆：文本与图像的产物、证据生命周期、失败形态都不同；共用的只是 OpenAI 客户端构造，放到平台子路径即可。
- 首版不计费就不需要「只买一次」：一次扩写约 0.001 USD，崩溃或重试时重发的损失远小于台账、在途表、熔断与崩溃测试的成本；exec 整段可重跑，语义最简单。
- 结构化输出用 strict json_schema：形状由供应商在生成时约束，游戏少写一层自由文本解析；schema 外的规则留给拥有它的调用方。
- `temperature` 的条件能力在受理时报错而不是静默丢弃：调用方以为在控制随机性、实际没生效，是最难查的一类问题。

## 备选与放弃理由

| 方案 | 不选的理由 |
| --- | --- |
| 扩展 `images` 为通用 AI 模块 | 见 §1：两种产物混在一起、改已实现并经崩溃测试的模块 |
| 首版就照 ADR-0019 做台账与计费 | 用户裁定「计费先不做」；扩写便宜，台账的收益不抵成本 |
| 游戏直接调用 `openai` SDK | 违反「游戏只依赖 `@erp4/sdk`」；调用不在 Job 树里，无截止、取消与重试语义 |
| SDK 暴露「同步调一次 LLM」的函数 | 编排重放会重复调用，且不可见、不可单独重试 |
| 本地模型（Ollama 等） | 新增运行时与进程，无需求；以后要接只需加一个供应商适配器 |
| Chat Completions | 见 §5 |
| 平台按 schema 全量校验输出（引入 ajv） | 新依赖；strict 已保证形状，语义规则只有调用方知道 |
| 对不支持的参数静默丢弃 | 调用方以为生效、实际没有；违反「失败显式」 |

## 后果与风险

- **重试与恢复会重新请求**：worker 崩溃、截止、人工重试都整段重跑 `texts.generate`，多花一次扩写（约 0.001 USD），输出也可能不同。扩写便宜、结果不要求逐字可复现，可以接受；调用方要把「成功的扩写」作为子 Job 结果复用（run 重放时已成功的子 Job 不重跑），不要在同一 exec 里串两次调用。
- **不受「停止购买」约束**：`texts.generate` 不标 `paid`，同一根里生图出现花费不明、触发停止购买后，后续扩写仍会发出；扩写失败也不触发停止购买。扩写每次约 0.001 USD，可以接受；补计费时一并纳入。
- **花费不进 Job 的 `cost`**：生产记录的费用合计不含扩写，界面上看到的是「只有生图」的费用。真实调用量小时手算即可；何时补计费见待讨论 3。
- `gpt-6-luna` 是推理模型：推理 token 计入输出、数量未实测；`max_output_tokens` 太小会频繁 `incomplete`。首轮实测 `usage` 后再定默认值。
- 条件能力只实测了 `gpt-6-luna` 的 `none` 与 `low`；`medium` 及以上同样按「不允许」处理，未逐一实测。
- strict 不支持 `maxLength`、`uniqueItems`，长度与去重只能事后校验，不合格就要再请求一次。
- 采纳后需同步：ADR-0012 模块表、ADR-0040 清单、ADR-0019「后果」那句改为指向本 ADR。

## 待讨论

| # | 问题 | 选项 | 推荐 |
| --- | --- | --- | --- |
| 1 | OpenAI 客户端构造放哪 | a. 抽到 `@erp4/platform/openai` 共用；b. `texts` 复制一份（约 60 行）；c. `texts` 依赖 `images` 的合同 | **a**：一份底座、一处修改；c 让平级模块互相依赖，b 会漂移 |
| 2 | 扩写设置是否与生图设置合并为一个资源 | a. 两个端点、页面同一节两块；b. 合并 | **a**：两模块各管自己的资源，页面排版是前端的事 |
| 3 | 何时补计费 | a. 真实调用量上来（如每月扩写 > 1 000 次）或接入第二个付费文本用途时；b. 现在就做 | **a**：届时开 ADR 修订，按 ADR-0019 §3 加本模块台账、价格表与 `recordCost`，并标 `paid` |
| 4 | 模型字典里的可选模型 | a. 只放 `gpt-6-luna`；b. 加 `gpt-5.4-mini`、`gpt-6.1-terra` | **b**：调优闭环要做模型对照；字典是代码常量 |

## 实施偏差（2026-12-01，实现时）

待讨论 1–4 均按推荐项实现（1a `@erp4/platform/openai`；2a 两个端点；3a 暂不计费；4b 字典含三个 OpenAI 模型）。与正文不一致处：

| # | 正文 | 实现 | 理由 |
| --- | --- | --- | --- |
| 1 | §5 `fake-schema` 字符串取 `<属性名>-<h 的 8 位>` | 8 位取自「请求摘要 + 该值的 JSON 指针」的 sha256 | 照原文同名字符串全相同（如每个物体的 `name`），调用方「名字不重复」一类校验（B2-0016 V6）永远不过；仍确定 |
| 2 | §1 `createOpenAIClient` 原样挪走 | 增加参数 `{ timeoutMs }`（生图 180 s、文本 120 s），错误分类改名 `classifyOpenAIError`；`@erp4/platform` 加 `openai` 7.57.0（同库同版本） | 两模块超时不同；平台子路径需要声明依赖 |
| 3 | §4 `MALFORMED` 指「响应外壳不合 zod」 | 另把「响应体不是 JSON」（SDK 抛错、分类为 `MALFORMED`）与 `status` 既非 `completed` 也非 `incomplete` 记为 `TEXT_OUTPUT_INVALID` / `MALFORMED` | 都是收到了响应但不可用；其余连接、超时、中止、408 / 5xx 为 `TEXT_PROVIDER_UNAVAILABLE` |
| 4 | §2 未写 `temperature` / `top_p` 的取值范围 | `temperature` 0–2、`top_p` 0–1 | 与供应商取值一致，超出即 400 校验失败 |
| 5 | §6 X1、X2 未写里程碑与需求能力 | ADR-0040 记在 M5 名下（合同里程碑不前移），需求基线新增能力 `C-texts-01` | 合同规则测试要求每个端点有里程碑与需求能力 |
| 6 | — | 子 Job 受理钩子 `admit` 按父的冻结模型核对参数；`texts.generate` 作根提交（只在测试、开发）时自己读设置 | 引擎的类型受理钩子看不到根受理钩子刚冻结的值 |


- 用户裁定 2026-11-30（「直接做 b」「设置默认扩写模型为 GPT-6-Luna」「计费先不做」）；ADR-0002 §3、ADR-0003、ADR-0012、ADR-0013、ADR-0014 §4、ADR-0015 §3 §5、ADR-0019、ADR-0039、ADR-0040 §2.4。
- `modules/images` 实现（`domain/models.ts`、`infrastructure/openai-provider.ts`）。
- OpenAI 官方页（2026-11-30 核实）：定价 <https://developers.openai.com/api/docs/pricing>；模型 <https://developers.openai.com/api/docs/models/gpt-6-luna>、<https://developers.openai.com/api/docs/models/gpt-5.4-mini>；结构化输出 <https://developers.openai.com/api/docs/guides/structured-outputs>（strict 需全部 `required` 与 `additionalProperties: false`；数组支持 `minItems`/`maxItems`；字符串只支持 `pattern`、`format`；refusal 与 `incomplete` 的判定）。
- 实测（主 agent，2026-11-30）：`gpt-6-luna` Responses API，`effort = none` + `temperature = 0.2` → 200；`effort = low` + `temperature` 或 `top_p` → 400。
- `openai` 7.57.0 `resources/responses/responses.d.ts`。
