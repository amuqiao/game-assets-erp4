# ADR-0019：生图网关与费用

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

用户裁定：候选 = 证据，不入库；生图是子 Job；模型参数化，「暂时不维护复杂的模型网关……比如字典」，默认 flare；结果未知「永久不可重试」；熔断只针对生图；「费用只记录，不拦截」，格式要有 key（`status`）、支持多币种（「如果有 DeepSeek 这种中文计费的呢」）；每次尝试记自己新花的；未选供应商报错，不悄悄用假供应商。Kiln 的 AI 网关用「调用位置记录」保证崩溃后同键不重发。用户裁定生图供应商是每个游戏唯一的运行时设置（需求 §9）。

M4 开工前推演「只买一次」发现三处缺口：台账若以尝试为键，人工重试会把已收到的图再买一次；中止在途 HTTP 等于花费不明；同根的兄弟各自买图，熔断要在发送前的同一事务里判定。开工前对抗审查又指出：按尝试状态判「在途」分不清发送者进程是否还活着；熔断依赖 Job 状态会多一个跨模块读合同且有竞态；发送前没有确认尝试存活与剩余截止；重跑补记费用会记错尝试；已买的图在登记前丢失无从追回。下文标「agent 裁决，M4」「agent 裁决，M4 审查」的条目是对应结论，标「M4 调研」的是读 openai SDK 源码与实验得出的约束（ADR-0004「M4 依赖」）。

## 决定

### 1. 生图子 Job

- 平台 Job 类型 `images.generate`（内部可见性）：参数 `{ prompt, size, quality, model? }`，结果 `{ evidence_id }`。**一个 `images.generate` 只买一张图**，不设 `count`（agent 裁决，M4）。
- 由产件编排提交为子 Job；「买 2 挑 1」由产件并发提交两个可选子 Job（ADR-0015 §1），读两份证据挑选、规整后入库。证据不是件。
- 前置检查（agent 裁决，M4 审查）：沿装配期已算的调用闭包（ADR-0015 §3 死锁检查用的同一份）判断，根 Job 类型的任一后代类型（不只看直接 `child_types`）是 `images.generate` 时，受理阶段（`POST /jobs`，`validate_only=true` 同样适用）就预检本游戏已设置供应商，未设置 → 422 `IMAGE_PROVIDER_NOT_SET`，不等子 Job 受理时才失败。通过则把 `{ provider, model }` 冻结进根的执行依据 `basis`；子 Job 继承父冻结的依据（ADR-0015 §1），父冻结的值优先于子参数里的 `model?`。

### 2. 供应商

- 供应商是平台内置的适配器：`openai`（gpt-image 系列，模型字典参数化，默认 flare）、`fake`（免费、确定性，测试与开发用；模型 `fake-flat`：白底中央三条横带，三色色相由提示词哈希决定、彼此相差 120°，同参数同字节——纯色图过不了珠车「至少 2 种颜色」的准入，链路会断，agent 裁决，M4 第 4 步）；模型 `fake-multi`：纯白背景 + 居中的椭圆主体，从正上方顺时针等分成 N 个同面积扇形、一扇一色，N 读提示词里第一处「N colors」（`at most 6 distinct colors`、`5 colours` 都认，夹到 1–12），没写取提示词哈希（3–8）；色相从哈希起步按 360°/N 等分、奇数序号用暗色拉开；主体占画面面积取哈希，30%–60%；同模型、同提示词、同尺寸同字节（agent 裁决，B2：bead-bus2 休闲、挑战档要 4–7 色的画作，三色横带只能过入门档；不加 `images.generate` 参数，颜色数从提示词推出，因为真实供应商同样只从提示词得知颜色要求）。`fake-flat` 的画法与测试不变。
- 每个游戏的供应商设置：`/image-settings`（`{ provider, default_model }`，带修订号与操作记录）；未设置 → `IMAGE_PROVIDER_NOT_SET`（§1）。
- 根受理时冻结所选供应商与模型（§1）；台账行也冻结 `provider` / `model`。
- OpenAI 配置（agent 裁决，M4；密钥键名是用户裁定，见需求 §9「付费调用与密钥名」与 ADR-0039 §2；构造写法为 M4 调研结论）：
  - 进程配置 `ERP4_OPENAI_API_KEY`，可选 `ERP4_OPENAI_BASE_URL`；
  - 构造客户端时显式传 `apiKey`、`baseURL`、`logLevel`，`organization`、`project`、`webhookSecret`、`adminAPIKey` 传 `null`：SDK 只在参数为 `undefined` 时才读 `OPENAI_*` 环境变量，显式传值即压掉；写测试断言设着这些环境变量时请求不受影响；
  - `OPENAI_CUSTOM_HEADERS` 没有参数能关掉（它的每一行都会并进所有请求头），构造前断言环境里没有它，有则拒绝启动并报配置问题；
  - 显式传 `fetch: (u, i) => globalThis.fetch(u, i)`：SDK 在构造时就取走全局 `fetch`，早于 msw 启动构造的客户端会绕过拦截；
  - SDK 自带重试关闭（`maxRetries: 0`），重试只由引擎决定（ADR-0015 §5）；SDK 对负数、小数等非法值会静默回落成 2，所以由配置校验保证传入的是 0；
  - SDK 不在运行时校验响应，`images.generate` 的响应（`data[].b64_json`、`usage` 都是可选字段）一律用 zod 解析，不合格按 `IMAGE_CORRUPT` 处理（§3）。
- 结果分类（agent 裁决，M4；错误类为 M4 调研结论）：4xx（408 除外）算**明确拒绝**，未花钱；408、5xx、网络错误、超时、响应读到一半中断，一律算**结果未知**（可能已花钱）。`APIUserAbortError`（调用方信号中止）与 `APIConnectionTimeoutError`（SDK `timeout` 到点）分开归类、分开记日志，二者都算结果未知。

### 3. 只买一次（agent 裁决，M4；M4 审查修正）

- 台账 `images.calls` 以 **Job** 为单位：主键 `(job_id, seq)`，另记 `sent_by_attempt`（发出请求的尝试号）、`sender_boot_id`（发出请求的 worker 进程标识）与 `expires_at`。人工重试开新尝试时读到同一行，已收到的图不再买。
- 状态：`OPENED`（已登记、未发送）/ `SENDING`（已决定发送）/ `RECEIVED`（对象已写齐、证据已建）/ `RECORDED`（Job 已成功登记）/ `REJECTED`（供应商明确拒绝）/ `UNKNOWN`（花费不明，终态）。
- 发送者进程（agent 裁决，M4 审查）：「在途」不看尝试状态，看发送者进程是否还是本进程。worker 进程启动时随机生成 `boot_id`（当前只有一个 worker）；进程内维护「在途发送」表，键为 `(job_id, seq)`，值为发送的 promise，第 1 步提交后登记，第 5 步结束或失败后移除。
- 发送顺序：
  1. 一个事务内，锁顺序先 jobs 后 calls（与 Job 成功写入事务一致，ADR-0015 锁序）：
     - 经引擎合同 `ctx.guard(tx)` 锁本 Job 路径并确认本尝试仍存活（未取消、未结束、仍是当前尝试），否则按引擎给出的结局结束，不发送（agent 裁决，M4 审查）；
     - 检查剩余截止：`ctx.deadline_ms − now ≥ 供应商请求超时 + 对象写入预算`，不够就不发送，以可重试失败 `JOB_TIMEOUT` 结束（剩余时间不够一次完整发送，等同超时；agent 裁决，M4 审查）；
     - 本进程正在停机时拒绝新发送，以可重试失败 `IMAGE_SEND_DEFERRED` 结束（见下文「停机」）；
     - `pg_advisory_xact_lock(hashtext(root_job_id))`，同根的发送决策串行化（§4）；
     - `FOR UPDATE` 锁本调用行（没有就建为 `OPENED`）；读到 `SENDING` 按下文处理；
     - 熔断判定（§4）；通过则改为 `SENDING`，写 `sent_by_attempt`、`sender_boot_id`，**提交**，登记进在途发送表。
  2. 调用供应商（不接 `cancelSignal`，SDK `timeout` = 供应商请求超时）。
  3. 收到图：一个事务内记 `usage`、`cost`（按 §6 价格表算）、`sha256`，状态仍为 `SENDING`；**同一事务**里经引擎合同把费用记到 `sent_by_attempt` 那个尝试，去重键 `images:<job_id>:<seq>`（ADR-0014 §4，agent 裁决，M4 审查）。
  4. 写对象（原图与供应商响应，ADR-0018），瞬时错误有限重试。
  5. 一个事务内改为 `RECEIVED`，同时建证据行 `images.evidence`（含 `expires_at`，§5、ADR-0018 §4）。
  6. Job 的成功写入事务以证据 id 作为结果，改为 `RECORDED`。
- 恢复或新尝试在第 1 步读到 `SENDING`（agent 裁决，M4 审查）：
  - 键在本进程的在途发送表里 → await 原 promise 接着用它的结果；不便等待时（如它属于另一次尝试）以可重试失败 `IMAGE_IN_FLIGHT` 结束；
  - 不在表里、哈希已记、对象齐全 → 接管这张图，从第 5 步继续，不再发送；**接管只登记证据，不再记费用**（第 3 步已记过）；
  - 不在表里、哈希已记、对象缺失 → 不可重试失败 `IMAGE_LOST`：钱已花、费用已在第 3 步确认，不算花费不明，不进熔断；台账行留作记录，按过期清理；
  - 不在表里、哈希未记 → 在**同一事务**里改为 `UNKNOWN`，以 `COST_UNKNOWN`（花费不明）不可重试失败。
- `REJECTED`：本次以拒绝失败；拒绝不花钱，之后的尝试可从该行重走第 1 步。
- 发送绝不接 `cancelSignal`：中止在途 HTTP 等于花费不明，取消只在发送前与收到后生效。截止时间打断不了在途请求，由第 1 步的剩余截止检查保证发出的请求在截止前能收完并写齐对象。
- 费用只记一次（agent 裁决，M4 审查）：只在第 3 步记，记给 `sent_by_attempt`；接管、恢复、重跑都不再记，也不从台账补记。
- 收到的图不合格（响应不合 zod schema、不是合法 PNG、尺寸不符、哈希与台账不符）→ 不可重试失败 `IMAGE_CORRUPT`；钱已花，费用已在第 3 步记下。
- 停机（agent 裁决，M4 审查）：worker 收到停机信号后，先让第 1 步拒绝新发送（`IMAGE_SEND_DEFERRED`，可重试），再等在途发送表清空，等待上限 = 供应商请求超时；PM2 的 worker `kill_timeout` 大于这个上限；在途发送清空后才关引擎，所以 DBOS 停机不必再等（实施时不传 `workflowCompletionTimeoutMS`，被截断的步骤靠恢复时接管，agent 裁决，M4 2A）（ADR-0038 §1）。超过上限仍被杀掉的发送，重启后按上文「不在表里」处理。
- 已买未登记的图（agent 裁决，M4 审查）：证据行在第 5 步（`RECEIVED`）就建，之后即使父失败或可选子被关，也能「凭已购证据重选」（§5）。台账行与证据都有 `expires_at`；清理覆盖「状态不是 `RECORDED` 且所属 Job 已终态」的台账行及其对象（ADR-0018 §4）。

### 4. 购买熔断（agent 裁决，M4；M4 审查修正）

- 在第 1 步、取得同根咨询锁（`pg_advisory_xact_lock(hashtext(root_job_id))`）之后判定，**只读 `images.calls`**：同一根 Job 下存在 `UNKNOWN` 的调用，或存在「`SENDING`、哈希未记、`sender_boot_id` ≠ 本进程」的调用 → 拒绝发送，不可重试失败 `IMAGE_PURCHASE_HALTED`。
- 本进程在途的兄弟（`SENDING` 且 `sender_boot_id` = 本进程）不算；哈希已记的行（含 `IMAGE_LOST`）花费已确认，也不算。
- 损失上限：生图叶子队列 `globalConcurrency: 4`（ADR-0015 §3），同根最坏损失 4 张。
- `images` 不读 `jobs` 的表，也不需要 Job 状态的只读合同；部分索引 `(root_job_id) WHERE state IN ('SENDING', 'UNKNOWN')` 支撑判定。

### 5. 证据

- 原图与供应商响应存对象存储（ADR-0018），7 天过期；可下载、可查看；产件可「凭已购证据重选」（不再花钱）。
- 证据行在台账进入 `RECEIVED` 时建（§3 第 5 步），不等 Job 成功（agent 裁决，M4 审查）。
- Job 对证据的引用复用 `jobs.job_inputs`（`ref_kind = EVIDENCE`）；清理规则见 ADR-0018 §4。

### 6. 费用

```json
"cost": { "status": "CONFIRMED", "micros": { "USD": 52000 } }
```

- `status`：`CONFIRMED / PENDING`（花费不明即待核）；`micros` 按币种分开，不换汇。
- 价格（agent 裁决，M4）：平台内置静态价格表，按供应商返回的用量（`usage`）计价，算出的 `cost` 存进台账；价格变动单独提交，不与其他改动混在一起。
- 费用只记在尝试上（`jobs.attempts`）：游戏叶子经 `ctx.addCost` 记自己新花的；`images.generate` 经引擎的按尝试记费合同在台账事务里记（§3 第 3 步，按键去重）；子 Job 的尝试带 `parent_attempt`，父尝试的汇总 = 自身 + 归属于它的子尝试；计费子花费不明时父记 PENDING。
- 免费 Job 没有 `cost` 字段（不等于 0）。
- 只记录不拦截：不设预算、不按费用拒绝 Job。
- Job 的 `cost` = 它各次尝试的汇总之和；生产记录的合计只取根 Job 的尝试汇总（不对整棵树再求和，避免重复计数）：同币种相加，存在 PENDING 时标「含待核」（规则只在本 ADR 定义）。

### 7. 错误码

| 码 | 何时 | 可重试 |
| --- | --- | --- |
| `IMAGE_PROVIDER_NOT_SET`（HTTP 422） | 受理时本游戏未设置供应商（§1） | — |
| `COST_UNKNOWN` | 读到 `SENDING`、哈希未记、不是本进程在途的发送（§3） | 否 |
| `IMAGE_IN_FLIGHT` | 本进程仍在途的发送属于另一次尝试（§3，agent 裁决，M4 审查） | 是 |
| `IMAGE_LOST` | 哈希已记、对象缺失：已花钱、费用已确认，不进熔断（§3，agent 裁决，M4 审查） | 否 |
| `IMAGE_SEND_DEFERRED` | worker 停机中，拒绝新发送（§3，agent 裁决，M4 审查） | 是 |
| `IMAGE_PROVIDER_REJECTED` | 供应商明确拒绝（4xx，408 除外），没有花费；人工重试可再发（如限流），内容被拒时重试仍会被拒（§2，agent 裁决，M4 2A） | 是 |
| `IMAGE_CORRUPT` | 收到的图不合格（§3，agent 裁决，M4） | 否 |
| `IMAGE_PURCHASE_HALTED` | 同根已有花费不明，熔断（§4，agent 裁决，M4） | 否 |

剩余截止不够一次完整发送时用引擎已有的 `JOB_TIMEOUT`（可重试，ADR-0015 §6），不另设码。

### 实施说明（M4 第 3 步，产件接线）

- 证据绑定：游戏 Job（产件、批量、组合、普通）的受理钩子按参数里的 `x-ref EVIDENCE` 经 `ImagesService.lockEvidence` 加 `FOR SHARE`（与清理的 `FOR UPDATE SKIP LOCKED` 互斥），不存在或已过期 → 422 `VALIDATION_FAILED`（`REF_NOT_FOUND`，定位到参数），并登记 `job_inputs(ref_kind = EVIDENCE, role = 顶层参数名)`；批量把计划里的证据一并绑到根。锁序先件后证据。
- `ctx.readEvidence` 经 `ImagesService.readEvidence`（按 Job 的游戏）；证据已清理 → `EVIDENCE_EXPIRED`（不可重试），每个游戏类型都允许以它结束。人工重试不重跑受理钩子，所以「失败后证据过期被清理、再人工重试」的结局是执行时的 `EVIDENCE_EXPIRED`，带注册表的标题与提示。
- 停止购买（需求 C-images-03，agent 裁决，M4）：production 包装给游戏的编排上下文记下每个子的类型；等待返回某个付费子（`images.generate` 或本游戏声明 `paid` 的类型）以 `COST_UNKNOWN` 或 `IMAGE_PURCHASE_HALTED` 失败后，本次编排再提交付费子即以 `IMAGE_PURCHASE_HALTED` 结束，不提交。状态由同样的提交与检查点里的等待结果重建，重放一致；不改 SDK 公开面。明确拒绝（`IMAGE_PROVIDER_REJECTED`）、坏图（`IMAGE_CORRUPT`）的花费已知，不触发停止。批量一次提交全部条目，后续条目的发送由 §4 的同根熔断拦下（三层树的根是批量）。
- 前置检查与冻结经引擎 `rootAdmit` 沿调用闭包生效：批量 → `art.draw` → `images.generate` 的根（含 `validate_only`）在受理时就 422 `IMAGE_PROVIDER_NOT_SET`；`{ provider, model }` 冻结在批量根上，经继承到达每个 `images.generate`。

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
| 按发出它的尝试是否终态判「在途」 | 进程崩溃后尝试仍是 RUNNING，要等对账才变终态，期间新尝试与兄弟都会误判为在途（M4 审查） |
| 熔断经引擎只读合同读 Job 状态 | 多一个跨模块读合同，且读到的状态与台账不在同一把锁下，有竞态；`sender_boot_id` 只读本模块的表就能判定（M4 审查） |
| 重跑时按台账补记费用 | 补记落在重跑的尝试上，与发出请求的尝试不一致，崩溃窗口里还可能重复记（M4 审查） |

## 后果

- 真实付费调用只在用户授权并设预算上限时发生（ADR-0039）。
- 发送期间取消不生效，最长等一次供应商超时；停机同样最长等一次供应商超时。
- worker 进程重启后，旧进程未收完的发送一律判花费不明，同根后续发送被熔断；将来扩到多个 worker 时在途表仍按进程，`boot_id` 的语义不变。
- 文本类 AI 调用见 [ADR-0042](0042-text-generation.md)：独立模块 `texts`，首版不计费、不建调用台账；以后补计费时再按本 ADR §3 的台账模式扩展。

## 依据

- 需求基线 §2.10、§4.1 #7–#10、§9；Kiln ADR-KILN-0004；ERP3 ADR-0010、0015、0016、image README。
- openai 7.57.0 源码与实验（ADR-0004「M4 依赖」openai 行）。
