# ADR-0019：生成服务：图像与文本

- 状态：已采纳（图像 2026-11-29，用户「按建议」；文本 2026-11-30，用户裁定默认模型 `gpt-6-luna`、首版不做计费；2026-12-01 实现）
- 日期：2026-11-28

## 背景

平台的生成服务分两个模块：图像（`images`，生图网关与费用，§1–§7）与文本（`texts`，结构化文本生成，§8–§14）。文本模块的理由与备选见「理由」「备选方案」两节的文本行。

- 文本：画作生图前要有「提示词调优步骤」，用文本大模型把主题扩写成详细提示词（用户裁定「直接做 b」「设置默认扩写模型为 GPT-6-Luna」「计费先不做」）。游戏只依赖 `@erp4/sdk`（ADR-0003、ADR-0027），不能自己调 `openai`；文本调用必须是平台 Job，才能在 Job 树里可见、可重试、受截止与取消约束。

用户裁定：候选 = 证据，不入库；生图是子 Job；模型参数化，「暂时不维护复杂的模型网关……比如字典」，默认 flare；结果未知「永久不可重试」；熔断只针对生图；「费用只记录，不拦截」，格式要有 key（`status`）、支持多币种（「如果有 DeepSeek 这种中文计费的呢」）；每次尝试记自己新花的；未选供应商报错，不悄悄用假供应商。Kiln 的 AI 网关用「调用位置记录」保证崩溃后同键不重发。用户裁定生图供应商是每个游戏唯一的运行时设置（需求 §9）。

M4 开工前推演「只买一次」发现三处缺口：台账若以尝试为键，人工重试会把已收到的图再买一次；中止在途 HTTP 等于花费不明；同根的兄弟各自买图，熔断要在发送前的同一事务里判定。开工前对抗审查又指出：按尝试状态判「在途」分不清发送者进程是否还活着；熔断依赖 Job 状态会多一个跨模块读合同且有竞态；发送前没有确认尝试存活与剩余截止；重跑补记费用会记错尝试；已买的图在登记前丢失无从追回。下文标「agent 裁决，M4」「agent 裁决，M4 审查」的条目是对应结论，标「M4 调研」的是读 openai SDK 源码与实验得出的约束（ADR-0004「M4 依赖」）。

## 决定

### 1. 生图子 Job

- 平台 Job 类型 `images.generate`（内部可见性）：参数 `{ prompt, size, quality, background?, references?, model? }`（`size` 使用 `WIDTHxHEIGHT`。宽高均为 16 的正整数倍，最长边不超过 3840，宽高比在 1∶3 至 3∶1 之间，总像素为 655360 至 8294400。保留常用尺寸 `1024x1024` / `1536x1024` / `1024x1536` / `1536x1536`；`references: [{ sha256 }]` 是参考原件，只放行根 Job 受理时授予的摘要（依据 `image_references`），发送前按摘要从对象存储读并核对；证据记所用参考的件 id 与摘要；`images.custom` 不开放，ADR-0042 §6），结果 `{ evidence_id, model }`（`model` 是本次实际调用的模型，即根受理时冻结的模型；游戏据此记画作的生图模型）。`background` 取 `auto` / `opaque` / `transparent`，不填为 `auto`，原样传给供应商（OpenAI 同名参数）：游戏要透明 PNG 时传 `transparent`，要铺满的画面时传 `opaque`，免得模型自作主张画出透明底（pixel-bus 实测：铺满尺寸 9 张有 6 张因此失败，2026-12-05 用户确认加参数）。**一个 `images.generate` 只买一张图**，不设 `count`（agent 裁决，M4）。
- 平台 Job 类型 `images.custom`「自定义生图」（公开、编排，用户 2026-12-05「先做一个通用生图job,支持自定义提示词,作为基建功能」「先不用做页面,作为 cli 命令支持即可」）：参数 `{ prompt, size, quality（不填为 low）, background?, count（1–4，不填为 1）}`；按 `count` 提交 `image_1` … `image_<n>` 必需子 Job `images.generate`（同一份请求，每张单独买、单独计费），结果 `{ images: [{ evidence_id, model }] }`，按调用键顺序。不入库、不经游戏管线，原图就是证据（保留期见 §5：默认永久，按模块环境变量设保留天数）。任一张失败，本 Job 以引擎的 `JOB_CHILD_FAILED` 失败，已买到的图仍可按根 Job 在证据列表（M1 `root_job_id`）里取到。用途是调研与试验（如按任意提示词对照出图），经 CLI `erp4 image generate` 提交、等待并下载原图（ADR-0038 §3）；工作台不另做页面（「新建生产」按参数 schema 通用渲染，自然可选）。不新增接口：提交走 J3，取图走 M1、M2。
- 由产件编排提交为子 Job；「买 2 挑 1」由产件并发提交两个可选子 Job（ADR-0015 §1），读两份证据挑选、规整后入库。证据不是件。
- 前置检查（agent 裁决，M4 审查）：沿装配期已算的调用闭包（ADR-0015 §3 死锁检查用的同一份）判断，根 Job 类型的任一后代类型（不只看直接 `child_types`）是 `images.generate` 时，受理阶段（`POST /jobs`，`validate_only=true` 同样适用）就预检本游戏已设置供应商，未设置 → 422 `IMAGE_PROVIDER_NOT_SET`，不等子 Job 受理时才失败。通过则把 `{ provider, model }` 冻结进根的执行依据 `basis`；子 Job 继承父冻结的依据（ADR-0015 §1），父冻结的值优先于子参数里的 `model?`。

### 2. 供应商

- 供应商是平台内置的适配器：`openai`（gpt-image 系列，模型字典参数化，默认 flare）、`fake`（免费、确定性，测试与开发用；模型 `fake-flat`：白底中央三条横带，三色色相由提示词哈希决定、彼此相差 120°，同参数同字节——纯色图过不了 Pixel Bus「至少 2 种颜色」的准入，链路会断，agent 裁决，M4 第 4 步）；模型 `fake-multi`：纯白背景 + 居中的椭圆主体，从正上方顺时针等分成 N 个同面积扇形、一扇一色，N 读提示词里第一处「N colors」（`at most 6 distinct colors`、`5 colours` 都认，夹到 1–12），没写取提示词哈希（3–8）；色相从哈希起步按 360°/N 等分、奇数序号用暗色拉开；主体占画面面积取哈希，30%–60%；同模型、同提示词、同尺寸同字节（agent 裁决，B2：pixel-bus 休闲、挑战档要 4–7 色的画作，三色横带只能过入门档；不加 `images.generate` 参数，颜色数从提示词推出，因为真实供应商同样只从提示词得知颜色要求）。`fake-flat` 的画法与测试不变。两个假模型收到 `background: transparent` 时，同一张图的白色背景像素改成全透明（RGBA），主体不变；`opaque` 与 `auto` 同字节。
- 模型字典带能力标记（支持参考、原生透明等），不支持的组合受理即 422，不静默降级（ADR-0042 §6）。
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

- 原图与供应商响应存对象存储（ADR-0018），默认永久保留，设了 `ERP4_IMAGES_EVIDENCE_RETENTION_DAYS` 才按天过期（用户 2026-12-13：默认永久，按模块环境变量设保留天数）；被件的报告引用（报告 `IMAGES` 块的 `EVIDENCE` 来源）的证据钉住、不过期，件永久清除时解钉（ADR-0018 §4，用户 2026-12-06）；可下载、可查看；产件可「凭已购证据重选」（不再花钱），被报告钉住的证据随时可重选。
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
- 前置检查与冻结经引擎 `rootAdmit` 沿调用闭包生效：批量 → `example.art_draw` → `images.generate` 的根（含 `validate_only`）在受理时就 422 `IMAGE_PROVIDER_NOT_SET`；`{ provider, model }` 冻结在批量根上，经继承到达每个 `images.generate`。

### 7a. 音频：`audio` 模块（ADR-0042 §7，未实现，M11）

音频生成 `audio.generate` 放在与 `images` 平行的 `audio` 模块，§1–§7 的子 Job、供应商设置、根受理冻结、只买一次、熔断、证据、费用与付费授权照搬，参数、返回格式与证据细节只写在 ADR-0042 §7、§11。

### 8. 文本模块：`texts`（归属与首版不计费）

- 新建业务模块 **`texts`**（schema `texts`），不把 `images` 扩成通用 AI 模块。它提供平台 Job 类型 `texts.generate`（内部可见、exec / LEAF）：**一次执行发一次请求**，支持结构化输出（JSON Schema）。
- **首版不做计费**：没有价格表、不记费、没有「只买一次」台账与熔断，不标 `paid`。Job 结果照样记录 `usage`（输入、缓存、输出、推理 token），供以后补计费，但不换算金额。
- 依赖：`texts` → `jobs`、`platform`；其他模块不依赖 `texts`（游戏按类型名提交子 Job）。依赖方向不变。

| 维度 | A. 新建 `texts`（采纳） | B. 扩展 `images` 为通用 `ai` 模块 |
| --- | --- | --- |
| 限界上下文 | 「生成一段文本」与「买一张图 + 证据（PNG 校验、对象存储、可设保留期（默认永久）、凭证据重选）」是两件事；文本没有证据对象 | 一个模块混两种产物，证据、清理、熔断按产物再分支 |
| 依赖方向 | `texts` → `jobs`、`platform`；无模块依赖它 | 不变，但 `images` 的职责与表名要改 |
| 费用与台账 | 首版不计费、无台账；补计费时按 §3 的模式建本模块的台账 | 要么共用台账（两种状态机），要么文本也走生图那套重型台账 |
| 改动面 | 新模块，`images` 不动 | 改已实现、经崩溃测试的 `images`，回归面大 |
| 设置 | 生图与扩写可选不同供应商与模型 | 一份设置里放两套字段 |

- ADR-0012 §1 表有第 12 行：`texts` | 文本生成子 Job、供应商与每游戏设置 | `texts.settings`。
- 两个模块都要构造 OpenAI 客户端。客户端构造（压掉 `OPENAI_*`、拒绝 `OPENAI_CUSTOM_HEADERS`、`maxRetries: 0`、请求时取 `fetch`、错误分类）放在 `@erp4/platform/openai` 子路径共用，两模块各自传入超时（见 §15）。

### 9. Job `texts.generate`

| 项 | 值 |
| --- | --- |
| 可见性 / 形态 | `INTERNAL` · exec（LEAF）；只能由 run 作为子 Job 提交 |
| 付费标记 | 不标 `paid`，不进 production 的付费子类型与「停止购买」 |
| 队列 | `texts.generate`，`globalConcurrency: 4`、每分钟 50 次（ADR-0015 §3） |
| 超时 | `timeout_ms` 5 分钟；供应商请求超时 `TEXT_PROVIDER_TIMEOUT_MS` = 120 s |
| 重试 | `retriesAllowed = false`（ADR-0015 §5）；不声明自动重试。崩溃恢复与人工重试会整段重跑、**重新请求**（§10） |

参数（zod 严格，未知键拒绝）：

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| `messages` | `[{ role: "system" \| "user", content: string }]`，1–8 条，合计 ≤ 32 000 字符 | 不支持 assistant 回合与工具调用 |
| `output` | `{ kind: "TEXT" }` 或 `{ kind: "JSON", name, schema }` | `name` 形如 `^[a-z0-9_]{1,64}$`；`schema` 是 JSON Schema 对象（≤ 16 KB），调用方负责满足 OpenAI strict 要求（全部字段 `required`、`additionalProperties: false`；支持 `enum`、`anyOf`、`minItems`/`maxItems`、`pattern`；**不支持 `maxLength`、`uniqueItems`**，长度、去重等由调用方事后校验） |
| `max_output_tokens` | 整数 256–16 000，默认 4 000 | 含推理 token；到顶即 `incomplete`（§10） |
| `reasoning_effort` | `none` / `low` / `medium` / `high` / `xhigh` / `max`，可选 | 只取模型字典里该模型支持的值；不传用模型默认 |
| `temperature`、`top_p` | 可选；`temperature` 0–2、`top_p` 0–1 | 按模型字典的条件能力判定（§11）：不允许时受理即 422 `TEXT_PARAM_UNSUPPORTED`，不静默丢弃 |
| `model` | 可选 | 根冻结的 `text_provider.model` 优先（同生图） |

结果：`{ text, output, model, finish, usage }`。`text` 是模型输出原文；`output` 在 `kind = JSON` 时为 `JSON.parse(text)`（`TEXT` 时 `null`）；`finish` 恒为 `COMPLETED`（其他情形是失败，§10）；`usage = { input_tokens, cached_input_tokens, output_tokens, reasoning_tokens }`，没有用量时为 `null`。结果几 KB，直接放 Job 结果，不另建证据对象；调用方把需要的内容写进自己的报告。

受理：`rootAdmit` 沿调用闭包，根的任一后代是 `texts.generate` → 受理时（含 `validate_only`）读本游戏 `/text-settings`：未设置 → 422 `TEXT_PROVIDER_NOT_SET`；`OPENAI` 无账号 → 422 `TEXT_PROVIDER_NOT_CONFIGURED`；通过则把 `text_provider: { provider, model }` 冻结进根的 `basis`，子继承。子 Job 的 `admit` 钩子按父的冻结模型核对 `reasoning_effort`、`temperature`、`top_p`（引擎的类型受理钩子看不到根受理钩子刚冻结的值）。`texts.generate` 作根提交（只在测试、开发）时自己读设置。配置检查器：游戏某类型能到达 `texts.generate` 而未设置时报 `TEXT_PROVIDER_NOT_SET`。

### 10. 执行与结果分类

执行：

1. `ctx.guard(tx)` 确认本尝试存活；剩余截止 < 120 s + 5 s → `JOB_TIMEOUT`（可重试）。
2. 调用供应商：一次请求，接 `cancelSignal` 与截止信号（不计费，中止在途请求只损失一次便宜调用）。
3. 分类结果（下表），成功则写 Job 结果。

不建调用台账、不判同根熔断。worker 停机时在途请求随 DBOS 停机被中止，恢复后整段重跑。

| 情形 | 码 | 可重试 |
| --- | --- | --- |
| 受理时未设置供应商 | `TEXT_PROVIDER_NOT_SET`（422） | — |
| 设置或冻结的模型不在字典 | `TEXT_MODEL_UNKNOWN`（422） | — |
| `OPENAI` 无账号 | `TEXT_PROVIDER_NOT_CONFIGURED`（422，兼作执行失败码） | — |
| 参数与模型能力不符（`reasoning_effort` 不支持；非 `none` 时传 `temperature` / `top_p`） | `TEXT_PARAM_UNSUPPORTED`（422） | — |
| 4xx（408 除外）：明确拒绝 | `TEXT_PROVIDER_REJECTED` | 是 |
| 408、5xx、网络错误、超时 | `TEXT_PROVIDER_UNAVAILABLE` | 是 |
| 收到响应但不可用：`status` 既非 `completed` 也非 `incomplete`；`status = incomplete`（到 `max_output_tokens`）；`refusal`；`kind = JSON` 时 `text` 不能 `JSON.parse`；响应体不是 JSON 或外壳不合 zod | `TEXT_OUTPUT_INVALID`（`detail` 只写原因 `INCOMPLETE` / `REFUSED` / `NOT_JSON` / `MALFORMED`，不写模型原文） | 是（重试即重新请求，结果可能不同） |
| 取消、截止 | 引擎的取消与 `JOB_TIMEOUT` | 按引擎 |

- 平台只保证「是合法 JSON」，不按 schema 再校验语义：strict 模式已按 schema 约束生成，schema 之外的规则只有调用方知道。调用方用自己的 zod schema 校验（游戏侧用 `z.toJSONSchema` 从同一个 zod schema 生成 `output.schema`，一份定义两处用）。

### 11. 供应商与模型

- 供应商：`FAKE`（免费、确定性，按请求的 JSON Schema 造实例）与 `OPENAI`（官方 SDK `openai` 7.57.0 的 **Responses API**，`text.format = json_schema, strict: true`）。`openai` 已是 `modules/images` 的依赖，`texts` 只是同一库同一版本加到另一个包。
- 适配器（`texts/infrastructure/openai-provider.ts`）：`client.responses.create({ model, input: messages, text: { format }, max_output_tokens, reasoning?, temperature?, top_p?, store: false })`，非流式；响应用 zod 解析 `status`、`incomplete_details`、`output[].content[]`（`output_text` / `refusal`）、`usage`（`input_tokens`、`input_tokens_details.cached_tokens`、`output_tokens`、`output_tokens_details.reasoning_tokens`）。`store: false`：不在 OpenAI 侧留存会话。
- 接口取舍：采用 Responses API。`gpt-6-luna` 模型页标明 Responses 与 Chat Completions 都支持，但 Chat Completions「只在 `reasoning_effort = none` 时支持函数调用」；Responses 是推理模型的主接口，`text.format` 承载 json_schema，refusal 与 `incomplete` 都在结构里；SDK 7.57.0 已含 `responses` 资源。Chat Completions 同样支持 `response_format: json_schema`，不选：多一套响应形状，推理 token 与 refusal 的结构较旧。
- 默认模型 **`gpt-6-luna`**（用户裁定）。`temperature` / `top_p` 只在 `reasoning_effort = none` 时允许（实测，见「依据」）。

模型字典（`texts/domain/models.ts`，首个为默认；不含价格）：

| 供应商 | 模型 id | `reasoning_effort` | `temperature` / `top_p` | 用途 |
| --- | --- | --- | --- | --- |
| `OPENAI` | **`gpt-6-luna`（默认）** | `none` / `low` / `medium`（默认）/ `high` / `xhigh` / `max` | **仅 `effort = none` 时允许** | 扩写这类短结构化输出 |
| `OPENAI` | `gpt-5.4-mini`（可选） | `none`（默认）/ `low` / `medium` / `high` / `xhigh` | 未实测 → 一律不允许 | 若 luna 质量不够，第一个替换候选 |
| `OPENAI` | `gpt-6.1-terra`（可选） | `none` / `low` / `medium`（默认）/ `high` / `xhigh` / `max`（模型页 2026-12-04） | 未实测 → 一律不允许 | 扩写质量对照 |
| `OPENAI` | `gpt-6.2-sol`（可选） | `low` / `medium` / `high` / `xhigh` / `max`（模型页：拒绝 `none`；档位取自第三方说明） | 未实测 → 一律不允许 | 扩写质量对照（用户指定 2026-12-04） |
| `FAKE` | `fake-schema` | 全部接受、忽略 | 接受、忽略 | 测试与开发 |

- 条件能力只实测了 `gpt-6-luna` 的 `none` 与 `low`；`medium` 及以上同样按「不允许」处理，未逐一实测。字典把它写成「允许 `temperature` / `top_p` 的 effort 集合」，`gpt-6-luna` 为 `{ none }`，其余模型为空集，实测后再补。
- `fake-schema`（免费、确定性）：`kind = TEXT` 返回 `fake:<sha256(messages) 前 16 位>`；`kind = JSON` 按 schema 造一个合法实例——对象取全部属性；数组取 `minItems` 个元素；`enum` 取第 `(h + k) mod |enum|` 个值（`h` 由请求摘要派生，`k` 为元素在所在数组里的序号，同一数组内对象元素的同名 enum 字段因此尽量互不相同）；字符串取 `<属性名>-<8 位>`，8 位取自「请求摘要 + 该值的 JSON 指针」的 sha256（有 `pattern` → `TEXT_PARAM_UNSUPPORTED`）；数字取 `minimum` 或 0；`anyOf` 取第一支。同请求同字节；`usage` 按字符数 ÷ 4 造数。
- 进程配置：`ERP4_OPENAI_API_KEY`、可选 `ERP4_OPENAI_BASE_URL`，与生图共用（`apps/server/host/process.ts` 的 `openaiAccount` 注入两个模块）。

### 12. 设置与接口（ADR-0040 §2.4a texts，2 个）

| # | 方法 | 路径 | 用途 | 请求 | 响应 | 错误 | 页面 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| X1 | GET | `/text-settings` | 算子页「扩写」一节 | — | `TextSettings` + `ETag`；未设置时 `provider`、`default_model` 为 `null`、`revision` 0 | — | 设置 · 算子 |
| X2 | PUT | `/text-settings` | 设置供应商与默认模型 | `If-Match`；`{ provider, default_model }` | `200` + `TextSettings` + 新 `ETag` | `PRECONDITION_*`、`TEXT_MODEL_UNKNOWN` 422、`TEXT_PROVIDER_NOT_CONFIGURED` 422 | 同上 |

- `TextSettings` 与 `ImageSettings` 同形；`ETag = etagOf("text-settings", game_id, revision)`；写入先取每游戏事务级咨询锁再 `FOR UPDATE`；审计 `TEXT_SETTINGS_UPDATE`（对象种类 `TEXT_SETTINGS`）。
- 设置是两个端点、两块资源：扩写设置与生图设置分别管理，页面同一节放两块，排版归前端。
- ADR-0040 同步：§1.1 `If-Match` / `ETag` 列表、§2.12 端点数（texts 2，合计 81）、§3「算子」页行、§5.5 单例路径加 `/text-settings`；§1.6 平台枚举加 `TextProvider`（`OPENAI`、`FAKE`）；错误注册表加 §10 的码。
- 表 `texts.settings`：`game_id` PK、`provider`（`CHECK IN ('OPENAI','FAKE')`）、`default_model`、`revision`、`updated_at`。迁移 `migrations/sql/00NN_texts.sql`。这是本模块唯一的表。
- 里程碑与需求：X1、X2 记在 M5 名下（ADR-0040，合同里程碑不前移），需求基线能力 `C-texts-01`。

### 13. 密钥、日志与费用

- 密钥只来自 `ERP4_OPENAI_API_KEY`，显式传入 SDK；不读 `OPENAI_API_KEY`（ADR-0039 §2）。
- 日志只记 `job_id`、模型、状态码、原因分类、`usage` 与耗时；**不记 `messages`、`schema`、模型输出与供应商错误消息**（可能回显请求）。提示词与输出只进 Job 结果（数据库），由调用方决定写进哪份报告。
- 测试、CI、`verify:full` 一律 `FAKE` 与 msw；真实调用只在用户当次授权并给出上限时执行（ADR-0039 §3）。真实调用的花费按 `usage` 与下表的参考价手算，写进交付说明。
- 价格参考（只作参考，不进代码；2026-11-30 核实，USD / 百万 token，Standard、≤ 272K 上下文）：

  | 模型 | 输入 | 缓存输入 | 输出 | 来源 |
  | --- | --- | --- | --- | --- |
  | `gpt-6-luna` | 0.10 | 0.01 | 0.50 | 定价页、模型页 |
  | `gpt-5.4-mini` | 0.75 | 0.075 | 4.50 | 定价页、模型页（默认快照 `gpt-5.4-mini-2026-03-17`） |
  | `gpt-6.1-terra` | 1.00 | 0.05 | 5.00 | 定价页、模型页 |
  | `gpt-6.2-sol` | 2.00 | 0.10 | 10.00 | 模型页（2026-12-04 核实） |

  一次扩写（输入 1.5–2k token、输出含推理约 1–2.5k）按 `gpt-6-luna` 约 0.0007–0.0015 USD。

- 后果（文本）：
  - 重试与恢复会重新请求：worker 崩溃、截止、人工重试都整段重跑 `texts.generate`，多花一次扩写，输出也可能不同。扩写便宜、结果不要求逐字可复现，可以接受；调用方要把「成功的扩写」作为子 Job 结果复用（run 重放时已成功的子 Job 不重跑），不要在同一 exec 里串两次调用。
  - 不受「停止购买」约束：`texts.generate` 不标 `paid`，同一根里生图出现花费不明、触发停止购买后，后续扩写仍会发出；扩写失败也不触发停止购买。
  - 花费不进 Job 的 `cost`：生产记录的费用合计不含扩写，界面上看到的是「只有生图」的费用。
  - `gpt-6-luna` 是推理模型：推理 token 计入输出、数量未实测；`max_output_tokens` 太小会频繁 `incomplete`。首轮实测 `usage` 后再定默认值。
  - strict 不支持 `maxLength`、`uniqueItems`，长度与去重只能事后校验，不合格就要再请求一次。

### 14. 测试（文本）

| 层 | 测什么 |
| --- | --- |
| unit | 参数 schema（未知键、`reasoning_effort` 取值、`temperature` / `top_p` 的条件能力）；`fake-schema` 实例生成（确定性、数组内 enum 尽量互异、`minItems`、`pattern` 报错）；OpenAI 适配器经 msw：请求体形状（`text.format`、`store: false`、`effort ≠ none` 时不带 `temperature`）、不读 `OPENAI_*`、拒绝 `OPENAI_CUSTOM_HEADERS`、只发一次、4xx / 408 / 5xx / 超时分类、`incomplete` / `refusal` / 非 JSON → `TEXT_OUTPUT_INVALID`、`usage` 解析（含缓存与推理 token）、日志里没有提示词原文（捕获 pino 输出断言） |
| http | X1、X2 的校验、`428` / `412`、`ETag`、审计 |
| integration | 真实引擎 + 假供应商：受理预检与冻结（含 `validate_only`）、受理时的参数能力校验、成功结果与 `usage`、拒绝后人工重试重新请求、截止门、取消中止在途请求 |
| e2e | 由 pixel-bus 的主链路承担（[pixel-bus ADR-0005](../../games/pixel-bus/docs/adr/0005-artwork-data.md) §3「采集」）：游戏 run → `texts.generate`（`FAKE`）→ `images.generate`（`FAKE`）→ 落件 |

### 15. 文本实现约定

| # | 约定 | 理由 |
| --- | --- | --- |
| 1 | `fake-schema` 字符串的 8 位取自「请求摘要 + JSON 指针」的哈希 | 只用属性名与请求摘要会让同名字符串全相同（如每个物体的 `name`），调用方「名字不重复」一类校验永远不过；仍确定 |
| 2 | 客户端构造 `createOpenAIClient` 带参数 `{ timeoutMs }`（生图 180 s、文本 120 s），错误分类为 `classifyOpenAIError`；`@erp4/platform` 声明 `openai` 7.57.0（同库同版本） | 两模块超时不同；平台子路径需要声明依赖 |
| 3 | `TEXT_OUTPUT_INVALID` / `MALFORMED` 还包括「响应体不是 JSON」（SDK 抛错）与 `status` 既非 `completed` 也非 `incomplete` | 都是收到了响应但不可用；连接、超时、中止、408 / 5xx 归 `TEXT_PROVIDER_UNAVAILABLE` |
| 4 | `temperature` 取值 0–2、`top_p` 取值 0–1 | 与供应商取值一致，超出即 400 校验失败 |

### 16. 图文匹配：`images.match`（用户 2026-12-04 采纳方案 B，放 `images`；开工前对抗审查修订）

用途：判断一张小图更像哪段文字，供游戏给画作打可读性参考分（pixel-bus B2-0005 §3.12）。本机模型，免费，不留证据，不计费。用户已知情：OpenAI 模型卡把「任何部署用途」列为超出范围。所以它只用作开发期内部的参考读数，类别集合固定，只记录、不拦截；用户 2026-12-04 确认在此范围内「继续做 B」。

| 项 | 值 |
| --- | --- |
| 类型 | `images.match`，内部可见、叶子；队列 `images.match`（`globalConcurrency: 1`，`minPollingIntervalMs: 200`）；`timeout_ms` 2 分钟 |
| 参数 | `{ image, labels }`。`image` 是 PNG 的 base64，解码后 ≤ 64 KB、宽高 1–512。`labels` 2–64 条，每条 1–200 个可打印 ASCII 字符，互不相同。条数、长度与重复在提交时由参数 schema 拒绝 |
| 结果 | `{ model, probabilities }`。`probabilities` 与 `labels` 同序、和为 1，取自 Transformers.js 官方零样本分类 pipeline（合并模型的 `logits_per_image` 已乘训练所得的 logit 系数，再做 softmax；`hypothesis_template: "{}"`，标签原样进模型）。`model` 形如 `Xenova/clip-vit-base-patch32@6b7c523/q8` |
| 预处理 | 用 `@erp4/sdk/png` 解码成 RGBA。透明处按灰底 `#808080` 合成，再最近邻整数倍放大到最长边不超过 448，然后用灰底补成正方形，最后交给 pipeline（模型处理器缩到 224）。目的是不平滑像素画，也不让中心裁剪切掉上下（模型处理器默认先缩短边再中心裁剪，会切掉非正方形图的两端）。这一步是纯函数，在单元测试里测 |
| 模型 | `Xenova/clip-vit-base-patch32` 的合并模型 `onnx/model_quantized.onnx`（q8，约 154 MB），固定修订号 `6b7c523703ae26e39be4b03774966f8571c7f523`；在 worker 进程内运行，`session_options.intraOpNumThreads = 1`，不和计算线程池抢核（ADR-0004「可读性依赖」） |
| 模型文件 | 位置：`var/models/Xenova/clip-vit-base-patch32/<修订号>/`（不入库）。下载：单独命令 `./run.sh models`，由 Transformers.js 自己按 `cacheDir` 与 `revision` 下载（原子写入），镜像地址可用参数传入；`./run.sh up` 不下载。运行时：host 把这个目录的绝对路径作为模块选项传入；pipeline 直接按绝对路径加载，`allowRemoteModels = false`、`useFSCache = false`，不联网，也不读其他缓存。`env` 是进程级全局单例，只在 `infrastructure/clip-matcher.ts` 里设置 |
| 加载 | 每个进程第一次执行时加载一次，之后复用；加载失败不缓存，下次执行再试。常驻内存约 300–450 MB |
| 进程 | 匹配器是必填的模块选项：worker 与 api 都传 CLIP 匹配器（api 不执行 Job，不会触发加载）；测试传假匹配器。模块里没有默认值，避免测试误加载真模型 |
| 确定性 | 同一模型、同一输入在同一台机器上结果相同（单线程推理）；不承诺跨机器逐位相同 |
| 费用 | 免费：不建台账，不记 `cost`，不冻结供应商，不经根受理钩子 |
| 失败码 | `IMAGE_MATCH_INPUT_INVALID`：PNG 不合法或超限，或某条标签超过 CLIP 的 77 token（按分词器实数；不静默截断）；不可重试。`IMAGE_MATCHER_UNAVAILABLE`：模型文件缺失或加载失败；可重试，`detail` 写「运行 ./run.sh models 下载模型」 |
| 测试 | 单元与集成测试用假匹配器：按「图的 sha256 + 标签」哈希出确定的分数，再归一化。真实模型只在独立命令里跑（`pnpm --filter @erp4/mod-images clip:check`），不进 vitest，不进 `verify` |

- 归属：放 `images`，不新建模块。理由：它和生图同属「图像」上下文，复用 PNG 校验。它不碰台账、证据、熔断与设置；代码在 `application/match.ts`、`infrastructure/clip-matcher.ts`，与生图互不引用。
- 不做通用的「视觉模型网关」：只有一个模型、一种用法。换模型时改常量与修订号，结果里的 `model` 随之改变，调用方按 `model` 区分读数。
- 自研登记：预处理（合成、放大、补方，约 40 行）。考察过的方案：Transformers.js 的 `RawImage.resize` 与处理器只做平滑缩放和中心裁剪，会糊掉像素画、切掉竖图的上下，所以只用它做最后的 224 缩放。

## 理由

- 文本与图像按限界上下文拆：产物、证据生命周期、失败形态都不同；共用的只是 OpenAI 客户端构造，放到平台子路径即可。
- 文本首版不计费就不需要「只买一次」：一次扩写约 0.001 USD，崩溃或重试时重发的损失远小于台账、在途表、熔断与崩溃测试的成本；exec 整段可重跑，语义最简单。
- 结构化输出用 strict json_schema：形状由供应商在生成时约束，游戏少写一层自由文本解析；schema 外的规则留给拥有它的调用方。
- `temperature` 的条件能力在受理时报错而不是静默丢弃：调用方以为在控制随机性、实际没生效，是最难查的一类问题。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 通用模型网关（多供应商路由、降级） | 用户裁定不做复杂网关 |
| 文本：扩展 `images` 为通用 `ai` 模块 | 两种产物混在一起、改已实现并经崩溃测试的模块（§8） |
| 文本：首版就照本 ADR §3 做台账与计费 | 用户裁定「计费先不做」；扩写便宜，台账的收益不抵成本 |
| 文本：游戏直接调用 `openai` SDK | 违反「游戏只依赖 `@erp4/sdk`」；调用不在 Job 树里，无截止、取消与重试语义 |
| 文本：SDK 暴露「同步调一次 LLM」的函数 | 编排重放会重复调用，且不可见、不可单独重试 |
| 图文匹配：游戏经 `@erp4/sdk` 同步调用模型 | 违反「游戏只依赖 SDK」的原意（SDK 会带上原生依赖与模型）；不在 Job 树里，不可见、不可单独重试（用户 2026-12-04 选子 Job） |
| 图文匹配：MobileCLIP | `LICENSE_MODELS` 仅限研究用途、不得用于商业产品，`LICENSE_DATA` 为 CC BY-NC-ND 4.0 |
| 文本：本地模型（Ollama 等） | 新增运行时与进程，无需求；以后要接只需加一个供应商适配器 |
| 文本：Chat Completions | 见 §11 |
| 文本：平台按 schema 全量校验输出（引入 ajv） | 新依赖；strict 已保证形状，语义规则只有调用方知道 |
| 文本：对不支持的参数静默丢弃 | 调用方以为生效、实际没有；违反「失败显式」 |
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
- 文本生成首版不计费、不建调用台账，花费只按 `usage` 手算（§13）；补计费的时机见「待议」。

## 待议

| 问题 | 触发条件 |
| --- | --- |
| 文本生成何时补计费：开 ADR 修订，按 §3 加本模块台账、价格表与 `recordCost`，并标 `paid` | 真实调用量上来（如每月扩写 > 1 000 次），或接入第二个付费文本用途时 |

## 依据

- 需求基线 §2.10、§4.1 #7–#10、§9；Kiln ADR-KILN-0004；ERP3 ADR-0010、0015、0016、image README。
- openai 7.57.0 源码与实验（ADR-0004「M4 依赖」openai 行）；`responses` 资源与 `ResponseFormatTextJSONSchemaConfig` 类型（7.57.0 `resources/responses/responses.d.ts`）。
- 用户裁定 2026-11-30（「直接做 b」「设置默认扩写模型为 GPT-6-Luna」「计费先不做」）；ADR-0002 §3、ADR-0003、ADR-0012、ADR-0013、ADR-0014 §4、ADR-0015 §3 §5、ADR-0039、ADR-0040 §2.4。
- OpenAI 官方页（2026-11-30 核实）：定价 <https://developers.openai.com/api/docs/pricing>；模型 <https://developers.openai.com/api/docs/models/gpt-6-luna>、<https://developers.openai.com/api/docs/models/gpt-5.4-mini>；结构化输出 <https://developers.openai.com/api/docs/guides/structured-outputs>。
- 实测（2026-11-30，对 Responses API 直接请求）：`gpt-6-luna`，`effort = none` + `temperature = 0.2` → 200；`effort = low` + `temperature` 或 `top_p` → 400。
