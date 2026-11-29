# ADR-0019：生图网关与费用

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

用户裁定：候选 = 证据，不入库；生图是子 Job；模型参数化，「暂时不维护复杂的模型网关……比如字典」，默认 flare；结果未知「永久不可重试」；熔断只针对生图；「费用只记录，不拦截」，格式要有 key（`status`）、支持多币种（「如果有 DeepSeek 这种中文计费的呢」）；每次尝试记自己新花的；未选供应商报错，不悄悄用假供应商。Kiln 的 AI 网关用「调用位置记录」保证崩溃后同键不重发。用户裁定生图供应商是每个游戏唯一的运行时设置（需求 §9）。

M4 开工前推演「只买一次」发现三处缺口：台账若以尝试为键，人工重试会把已收到的图再买一次；中止在途 HTTP 等于花费不明；同根的兄弟各自买图，熔断要在发送前的同一事务里判定。下文标「agent 裁决，M4」的条目是对应结论。

## 决定

### 1. 生图子 Job

- 平台 Job 类型 `images.generate`（内部可见性）：参数 `{ prompt, size, quality, model? }`，结果 `{ evidence_id }`。**一个 `images.generate` 只买一张图**，不设 `count`（agent 裁决，M4）。
- 由产件编排提交为子 Job；「买 2 挑 1」由产件并发提交两个可选子 Job（ADR-0015 §1），读两份证据挑选、规整后入库。证据不是件。
- 前置检查（agent 裁决，M4）：根 Job 类型的 `child_types` 含 `images.generate` 时，受理阶段（`POST /jobs`，`validate_only=true` 同样适用）就预检本游戏已设置供应商，未设置 → 422 `IMAGE_PROVIDER_NOT_SET`，不等子 Job 受理时才失败。

### 2. 供应商

- 供应商是平台内置的适配器：`openai`（gpt-image 系列，模型字典参数化，默认 flare）、`fake`（免费、确定性，测试与开发用）。
- 每个游戏的供应商设置：`/image-settings`（`{ provider, default_model }`，带修订号与操作记录）；未设置 → `IMAGE_PROVIDER_NOT_SET`（§1）。
- 受理时冻结所选供应商与模型；台账行也冻结 `provider` / `model`。
- OpenAI 配置（agent 裁决，M4；密钥键名是用户裁定，见需求 §9「付费调用与密钥名」与 ADR-0039 §2）：
  - 进程配置 `ERP4_OPENAI_API_KEY`，可选 `ERP4_OPENAI_BASE_URL`；
  - 适配器构造客户端时显式传 `apiKey`、`baseURL`，并压掉 SDK 对 `OPENAI_BASE_URL`、`OPENAI_ORG_ID`、`OPENAI_PROJECT_ID` 等环境变量的隐式读取（压掉的写法以第 0 步读到的 SDK 实现为准，写测试断言）；
  - SDK 自带重试关闭（`maxRetries: 0`），重试只由引擎决定（ADR-0015 §5）。
- 结果分类（agent 裁决，M4）：4xx（408 除外）算**明确拒绝**，未花钱；408、5xx、网络错误、超时、响应读到一半中断，一律算**结果未知**（可能已花钱）。

### 3. 只买一次（agent 裁决，M4）

- 台账 `images.calls` 以 **Job** 为单位：主键 `(job_id, seq)`，另记 `sent_by_attempt`（发出请求的尝试号）。人工重试开新尝试时读到同一行，已收到的图不再买。
- 状态：`OPENED`（已登记、未发送）/ `SENDING`（已决定发送）/ `RECEIVED`（对象已写齐）/ `RECORDED`（证据已登记）/ `REJECTED`（供应商明确拒绝）。
- 发送顺序：
  1. 事务内 `FOR UPDATE` 锁本调用行（没有就建为 `OPENED`），做熔断判定（§4）；通过则改为 `SENDING`、写 `sent_by_attempt`，**提交**；
  2. 调用供应商；
  3. 事务内记 `usage`、`cost`（按 §6 价格表算）、`sha256`，状态仍为 `SENDING`；
  4. 写对象（原图与供应商响应，ADR-0018），瞬时错误有限重试；
  5. 改为 `RECEIVED`；
  6. Job 的成功写入事务登记证据（`images.evidence`），改为 `RECORDED`。
- 恢复或新尝试读到 `SENDING`：
  - 哈希已记、对象齐全 → 接管这张图，从第 5 步继续，不再发送；
  - 发出它的那次尝试仍在途（未到终态）→ 可重试失败 `IMAGE_IN_FLIGHT`，等它结束再重试；
  - 其余 → `COST_UNKNOWN`（花费不明），不可重试。
- `REJECTED`：本次以拒绝失败；拒绝不花钱，之后的尝试可从该行重走第 1 步。
- 发送绝不接 `cancelSignal`：中止在途 HTTP 等于花费不明，取消只在发送前与收到后生效。叶子的 `timeout_ms` 大于供应商请求超时加余量，截止时间打断不了在途请求。
- 重跑时从台账读 `cost`，按同一顺序补记 `ctx.addCost`，费用不因重跑丢失或重复。
- 收到的图不合格（不是合法 PNG、尺寸不符、哈希与台账不符）→ 不可重试失败 `IMAGE_CORRUPT`；钱已花，费用照记。

### 4. 购买熔断（agent 裁决，M4）

- 在第 1 步锁住本调用行的同一事务里判定：同一根 Job 下存在「`SENDING` 且所属 Job 已终态」的调用，或以 `COST_UNKNOWN` 失败的调用 → 拒绝发送，不可重试失败 `IMAGE_PURCHASE_HALTED`。
- 仍在途的兄弟（`SENDING` 且所属 Job 未终态）不算；最坏损失 = 生图队列并发上限 4 张（ADR-0015 §3）。
- Job 状态经引擎新增的只读合同读取（按 Job id 批量取状态与根 id）；`images` 不读 `jobs` 的表。部分索引 `(root_job_id) WHERE state = 'SENDING'` 支撑判定。

### 5. 证据

- 原图与供应商响应存对象存储（ADR-0018），7 天过期；可下载、可查看；产件可「凭已购证据重选」（不再花钱）。
- Job 对证据的引用复用 `jobs.job_inputs`（`ref_kind = EVIDENCE`）；清理规则见 ADR-0018 §4。

### 6. 费用

```json
"cost": { "status": "CONFIRMED", "micros": { "USD": 52000 } }
```

- `status`：`CONFIRMED / PENDING`（花费不明即待核）；`micros` 按币种分开，不换汇。
- 价格（agent 裁决，M4）：平台内置静态价格表，按供应商返回的用量（`usage`）计价，算出的 `cost` 存进台账；价格变动单独提交，不与其他改动混在一起。
- 费用只记在尝试上（`jobs.attempts`）：叶子经 `ctx.addCost` 记自己新花的；子 Job 的尝试带 `parent_attempt`，父尝试的汇总 = 自身 + 归属于它的子尝试；计费子花费不明时父记 PENDING。
- 免费 Job 没有 `cost` 字段（不等于 0）。
- 只记录不拦截：不设预算、不按费用拒绝 Job。
- Job 的 `cost` = 它各次尝试的汇总之和；生产记录的合计只取根 Job 的尝试汇总（不对整棵树再求和，避免重复计数）：同币种相加，存在 PENDING 时标「含待核」（规则只在本 ADR 定义）。

### 7. 错误码

| 码 | 何时 | 可重试 |
| --- | --- | --- |
| `IMAGE_PROVIDER_NOT_SET`（HTTP 422） | 受理时本游戏未设置供应商（§1） | — |
| `COST_UNKNOWN` | 读到 `SENDING` 且收图未完成（§3） | 否 |
| `IMAGE_IN_FLIGHT` | 上一次尝试的发送仍在途（§3，agent 裁决，M4） | 是 |
| `IMAGE_CORRUPT` | 收到的图不合格（§3，agent 裁决，M4） | 否 |
| `IMAGE_PURCHASE_HALTED` | 同根已有花费不明，熔断（§4，agent 裁决，M4） | 否 |

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 通用模型网关（多供应商路由、降级） | 用户裁定不做复杂网关 |
| 未配置时默认假供应商 | 会悄悄交付纯色图 |
| 预算拦截 | 用户裁定只记录 |
| 台账以尝试为键 `(job_id, attempt, seq)` | 人工重试会把已收到的图再买一次 |
| 一个生图 Job 买多张（`count`） | 一张出错拖累整组，台账与熔断粒度变粗；并发两个子 Job 更简单 |
| 发送时接 `cancelSignal` | 中止在途 HTTP 等于花费不明 |
| 发送之后再判熔断 | 判定前兄弟已发出，损失没有上限 |

## 后果

- 真实付费调用只在用户授权并设预算上限时发生（ADR-0039）。
- 发送期间取消不生效，最长等一次供应商超时。
- 文本类 AI 调用当前无需求，出现时按同一「调用位置」模式扩展，先改本 ADR。

## 依据

- 需求基线 §2.10、§4.1 #7–#10、§9；Kiln ADR-KILN-0004；ERP3 ADR-0010、0015、0016、image README。
