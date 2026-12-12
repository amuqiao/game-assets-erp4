# ADR-0041：全栈分层、五道合同与职责划分

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28（2026-11-29 按对抗审查修订）

## 背景

ERP3 无法迭代的根源不在某个模块，而在层与层之间没有清晰的分界：前端靠「目录」旁路猜测后端；引擎合同混进业务词（「用它作输入的件」）；组合根靠延迟取值硬撑；为了某个页面方便，后端不断加专用接口，界面的职责被搬进了后端（ERP3 ADR-0034 背景、ADR-0036 背景）。

用户诉求：「前后端 + phaser + 游戏注册包,该怎么规划全栈架构,有序对接」；「我是怕你为了实现前端功能,乱加接口,把前端应该承担的责任放到后端来做,我希望前后端设计,包括对接,有需要有成熟的范式参考并写到 adr 里,避免漂移」。

本 ADR 是全部 ADR 的总纲：其他 ADR 写各自的机制，本文写**层怎么分、合同在哪、职责归谁、接口怎么准入、准入怎么落到工具**。

## 决定

### 1. 采用的范式（每条写明参考）

| 范式 | 参考 | 在本项目中 |
| --- | --- | --- |
| 资源导向 API | Zalando RESTful API Guidelines 为基准，偏差与优先级以 ADR-0006 登记为准；Google AIP-121 只借「资源建模」思路，与 0006 冲突时以 0006 为准 | 接口描述**业务资源与业务操作**，不描述页面 |
| 合同先行于实现 | 取 Zalando「API First」的精神，按本项目含义改写 | 本里程碑的 zod schema 与路由声明先写、导出 OpenAPI，再写用例；不手写 OpenAPI 规格（ADR-0005 已否决） |
| 表现 / 领域 / 数据分层 | Martin Fowler《PresentationDomainDataLayering》 | 前端是表现层；后端接口层是适配器，业务在领域与应用层 |
| 端口与适配器（六边形） | Alistair Cockburn《Hexagonal Architecture》 | HTTP 路由、仓储实现是适配器，用例在中间，不知道 HTTP；Job 引擎是用例直接依赖的平台包（`packages/jobs` 公开入口，ADR-0003），不是用例自有的端口 |
| 应用服务 + 领域模型 | DDD（Evans；Vernon《Implementing DDD》应用服务） | 每个模块的 `application/` 是业务层；「一个写操作一个用例」是本项目约定（接近 Command Handler），不是引自 Vernon |
| 服务端状态与客户端状态分离 | TanStack Query 文档 Overview、Important Defaults、Does this replace client state | 服务端数据只经查询钩子取并缓存；界面状态、偏好、组合在前端 |
| 页面结构 | Ant Design Pro（PageContainer、ProTable、FooterToolbar、详情抽屉） | ADR-0032 |
| 不采用 BFF | Sam Newman《Backends For Frontends》 | BFF 本意是多种前端各配一层；本项目只有一个工作台与 CLI，同一套资源 API 即可；首页等组合由前端完成 |

### 2. 五道合同与一道内部缝

```text
工作台前端 ───┐
CLI / AI 助手 ─┼─①HTTP（OpenAPI；含 play-gateway）──▶ 后端接口层（路由：解析、开事务）──┐
试玩器（取数）─┘                                                                       │
Job 执行（DBOS 步骤：入口开事务）───────────────────────────────────────────────────────┤
定时扫描（jobs 的 DBOS 定时 → host 注入的 schedules.scan：入口开事务）─────────────────┤
                                                                                       ▼
                                   业务层（各模块用例，只接收 Tx）──②模块合同──▶ 其他模块
                                        │                        │
                     ③引擎合同（defineJob / ctx / submit）     仓储 ──[缝] 每模块自有 schema──▶ PostgreSQL
                                        ▼
                     Job 引擎（被依赖的平台包，DBOS 薄封装）
                                        │ 执行游戏 Job 类型时经 SDK 上下文（GameContext）调用游戏函数
                                        ▼
host 组合根 ──④游戏 SDK 合同：装配 defineGame → 冻结注册表（喂给 games / items / production）──▶ 游戏包
试玩器（sandbox iframe）──⑤试玩协议（只有 postMessage）──▶ 工作台宿主
```

| 合同 | 主人 | 表达方式 | 消费方 | 怎么守住 | 管辖 ADR |
| --- | --- | --- | --- | --- | --- |
| ① HTTP | 后端接口层 | zod → OpenAPI → `@erp4/api-types` | 工作台、CLI / AI 助手、试玩器（`play-gateway`，只类型引用 `api-types`） | 规则测试、漂移测试、0040 双向比对、前端编译期 | 0005–0011、0029 §3、0040 |
| ② 模块之间 | 被依赖的模块 | `contract/` 的 TS 接口 | 其他模块（由 host 注入） | 依赖检查（只许引用对方 `contract/`） | 0012、0013 |
| ③ 引擎 | `packages/jobs` | `defineJob`、`ctx`、`submit` | 提交与定义 Job 的模块 | 引擎只用夹具 Job 类型测试；业务模块不得直接用 DBOS；引擎表与字段不含业务词 | 0014、0015 |
| ④ 游戏 SDK | `packages/sdk` | `defineGame` 声明（host 装配、冻结）；`GameContext`（引擎执行时传给游戏函数） | host、引擎、平台模块读冻结注册表 | 装配校验一次报全；SDK 测试工具 | 0013、0027、0028 |
| ⑤ 试玩协议 | `@erp4/sdk/play` | `erp4.play/1` postMessage 消息类型 | 工作台宿主、试玩器 | 协议类型共享 | 0029 §2 |

**内部缝（不是合同）**：数据库 schema 与迁移。每模块一个自有 schema，表定义只经模块 `./tables` 入口开放给单一 `migrations/` 目录；跨模块不建外键、只存 id（ADR-0012、ADR-0016）。别的模块与前端都看不到表结构。

请求只有三个入口，都在入口开事务，然后走同一条路径：HTTP 路由 / Job 步骤 / 定时扫描 → 用例（业务判定与写入，可提交 Job）→ 仓储 / 其他模块合同 / 引擎合同。路由不写业务；用例不知道 HTTP；引擎不知道业务。

### 3. 职责划分

**硬判据**：下列任一满足，归后端；都不满足，归前端。「换一个前端（CLI、AI 助手）还需要吗？」只用来打破平局，不单独作为理由。读写持久业务资源本身（Job、件、册、定时、设置）天然归后端，不再逐条论证。

| 代码 | 判据 | 例 |
| --- | --- | --- |
| `AGG` | 需要全量数据或一致性 | 计数、分组计数、按属性查询与排序、引用检查、缩略图沿来源推出 |
| `SAME` | 必须与执行时同一实现，且前端无法用同版本库复现 | 档位试算（与建件判档同一实现、需全量件）、权威校验 `validate_only` |
| `BYTES` | 产出文件字节（同输入字节相同） | 原件 ZIP、导出交付包、CSV、审计导出；同步 GET 还是 Job 的判据见 ADR-0010 |
| `JUDGE` | 业务判定 | 状态迁移、能否操作（`actions`）、判档、来源链 |
| `SERVER` | 只有服务端知道的值 | `play_url` / `lan_url`、令牌 |

**灰区判定**（照此执行，不再逐案争论）：

| 事项 | 归属 | 做法 |
| --- | --- | --- |
| 表单校验 | 两边分开 | 即时提示：前端按下发的 JSON Schema 用 ajv；权威判定：后端，同一路径加 `validate_only=true` |
| 跨资源搜索 | 前端 | 分别调用各集合的 `q`，不设聚合 `/search` |
| 复制引用文案、cron 转中文、「效果」说明文字 | 前端 | 由已取字段拼出 |
| 定时的未来几次触发时间 | 前端 | 用与后端同版本的 croner 计算；契约测试比对两端结果 |
| 列表行摘要字段（如 `outputs.count`） | 后端 | 只限资源自身子集合的聚合，且在 ADR-0040 登记；平台资源（Job、操作记录）只给中性引用 `{ ref_kind, ref_id }`，业务摘要由前端用对应集合的 `id[]` 一次批量取（每页一次，不逐行） |
| 常用视图、最近使用、草稿、列宽 | 前端 | 存本机 |
| 页面组合（首页、详情的关系分节） | 前端 | 一页调多个接口拼起来 |
| 显示：平台枚举中文、格式化、标签颜色、排序与分组的**展示** | 前端 | ADR-0011、ADR-0035 |
| 由已取数据推导：调用关系图、注册数据本地筛选、并排对比、表单联动 | 前端 | — |
| 哪个产品给导入入口、音频并排试听、界面图边距预览 | 前端 | 按产品声明的 `importable` 与已取件显示；服务端导入照常按媒体类型、`validate_content`、`measure_content` 把关（ADR-0042 §12） |
| 服务端量出的属性（`MEASURED`） | 后端 | `SAME`：导入与产件由同一个 `measure_content` 量出，客户端只传 `GIVEN`（ADR-0042 §1） |

### 4. 接口准入（新增或保留一个接口必须同时满足）

1. **对应能力**：它代表一个业务资源或业务操作，能在需求 §3 找到能力编号 `C-<领域>-<序号>`；名字是名词或业务动词，不是页面名。
2. **三步顺序**：前端拿不到所需结果时依次尝试——① 给已有集合加通用参数（`id[]`、按字段筛选、中性引用如 `input_ref_*`；参数只能是资源自身的字段或中性引用，不得是页面概念）→ ② 降级界面 → ③ 都不行才新增接口，在 ADR-0040 写明 ①② 为何不行。新增的接口须满足 §3 至少一条硬判据。
3. **不含展示信息**：响应没有界面文案、布局、为某个界面准备的排序或分组。以下**业务派生值**不算展示信息：
   - 错误与 `actions.*.reason` 文本（业务判定的结果）；
   - `ItemSummary.title`（标题属性的值）；
   - 缩略图引用；
   - `ReportDocument`（游戏产出的数据，平台固定格式）；
   - 游戏注册的词（ADR-0011 §1 第 1 行）；
   - `play_url` / `lan_url`（只有服务端知道公开地址）。
4. **对 CLI 同样有意义**：字段对 CLI 与 AI 助手同样有意义。

不满足的写成前端职责。新增接口按 ADR-0002 门槛：先改 ADR-0040（填能力、准入、里程碑三列），经用户确认。

### 5. 准入落到工具

| 检查 | 位置 | 失败条件 |
| --- | --- | --- |
| 0040 ↔ OpenAPI 双向比对 | `tooling/test/contract/openapi-rules.test.ts` | 解析 ADR-0040 各端点表的「方法 + 路径」，取里程碑 ≤ 当前已交付里程碑（`tooling/contract-milestone.ts`，每个里程碑收口时推进）的部分，与 `openapi.json` 比对：多一个或少一个都失败，未到期的端点不得提前出现；`sort` 只允许出现在 0040 标明「sort ∈」的集合上；每行「能力」「准入」「里程碑」三列非空，能力编号在需求 §3 存在，准入取 §3 的判据代码（或 `STATE` 表示读写资源本身） |
| 响应字段名黑名单 | `tooling/test/contract/openapi-rules.test.ts` | 响应 schema 出现 `label`、`color`、`icon`、`width`、`layout`、`order_for_display`、`ui_*`、`display_*` 即失败；放行 `appearance` 内的 `icon` / `color`（平台封闭枚举，ADR-0011 §2）与 `ReportDocument` 子树 |

两条与 ADR-0006 §3 的其余规则同属 contract 层（ADR-0037）。不用 `x-` 扩展关键字表达准入。

### 6. 有序对接

每个里程碑都是一个竖切片，单人加 AI 按以下现实顺序推进：

1. **后端（合同与用例同一提交）**：先写 zod schema 与路由声明，导出 OpenAPI、生成 `api-types`，更新 ADR-0040 对应行，再写用例与 http 测试；接口按 §4 逐条过准入。
2. **前端**：连种子开发库开发（ADR-0038），按生成的类型调用真实 api；不等 mock。
3. **组件测试**：msw 只用于前端组件测试，handler 按 `paths` 定类型，夹具手写并用 `satisfies components['schemas'][…]` 约束；不引入 openapi-msw。
4. **游戏**：按 SDK 写声明与算法，用 SDK 伪造上下文做单元测试。
5. **接通**：集成测试（含游戏 harness）跑通整条链路；样板切片截图给用户确认。

任何一方偏离合同，在编译期或测试中暴露，而不是到联调时才发现。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| BFF（为工作台单独一层聚合接口） | BFF 为多种前端各配一层；本项目只有一个前端与 CLI，同一套资源 API 即可 |
| 按页面设计接口（每页一个接口） | ERP3 的教训，接口随界面改版不断增删 |
| GraphQL 让前端自取 | 第二套接口范式；业务判定仍要在服务端，复杂度上升 |
| 不设准入、靠评审 | 接口会随页面需求慢慢膨胀 |
| 用 `x-` 扩展在 OpenAPI 里标准入 | 与 ADR-0006「除 `x-ref` 外不出现 `x-`」冲突；0040 表格已是唯一登记处 |
| openapi-msw 按规格自动出 mock | 新依赖（ADR-0004 门槛）；前端直接连种子库，组件测试的手写夹具已够用 |

## 后果

- 接口数量由业务能力决定，不随页面增长；界面改版只改前端。
- ADR-0040 每个端点写明能力编号、准入代码与里程碑，且与 OpenAPI 双向一致。
- 需求 §3 的能力编号只增不改，成为 0040 的引用目标。

## 依据

- Zalando RESTful API Guidelines：https://opensource.zalando.com/restful-api-guidelines/
- Google AIP-121：https://google.aip.dev/121
- Martin Fowler, PresentationDomainDataLayering：https://martinfowler.com/bliki/PresentationDomainDataLayering.html
- Alistair Cockburn, Hexagonal Architecture：https://alistair.cockburn.us/hexagonal-architecture/
- Sam Newman, Backends For Frontends：https://samnewman.io/patterns/architectural/bff/
- TanStack Query：Overview https://tanstack.com/query/latest/docs/framework/react/overview ；Important Defaults https://tanstack.com/query/latest/docs/framework/react/guides/important-defaults ；Does this replace client state https://tanstack.com/query/latest/docs/framework/react/guides/does-this-replace-client-state
- ERP3：ADR-0034、ADR-0036 背景。
- 本项目审查记录：ADR-0041 对抗审查与主 agent 第三轮仲裁（2026-11-29）。
