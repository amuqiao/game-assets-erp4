# ADR-0012：模块地图与边界

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

ERP3 模块边界大体合理，但出现过依赖回环的苗头（档位放在产品模块却要回写件）、引擎合同混进业务词（jobs 的列表关系 `input_item`「用它作输入的件」）、专用接口过多（「大胆合并与删除专用接口」）。对抗审查指出 ERP4 草稿把档位阶梯放在 `games` 会成环。

## 决定

### 1. 模块与归属

依赖自上而下，不成环；每个模块一个 PostgreSQL schema，数据只经本模块仓储访问。平台 `jobs` 与 `audit` 模块同样用 `defineModule` 登记路由、错误码、引用检查器与系统定时（ADR-0013），只是不含业务词。

| # | 模块 | 职责 | 拥有的数据 |
| --- | --- | --- | --- |
| 1 | 平台 `jobs`（`packages/jobs`） | Job 引擎；Job、尝试、步骤、子 Job 树、原料绑定、产出登记、Job 临时文件、费用（记在尝试上）；唯一的 DBOS 定时（ADR-0014） | `jobs.jobs`、`jobs.attempts`、`jobs.job_inputs`、`jobs.job_outputs`、`jobs.job_files`（自 M3 起写入） |
| 2 | 平台操作记录（`packages/platform`） | 操作记录写入端口 `audit.record`、表与查询函数（各模块写用例都要调，所以留在底座） | `audit.records` |
| 3 | `games` | 游戏注册的只读投影；启动时同步产品登记与停用 | `games.products`（登记与停用时间） |
| 4 | `items` | 件、原件引用与原件台账、报告、来源关系、推荐；档位阶梯、判档、重判、试算；原件回收；件的删除、回收站种类与件导出 ZIP | `items.items`、`items.item_sources`、`items.grade_ladders`、`items.grade_tombstones`、`items.blobs` |
| 5 | `images` | 生图子 Job、证据、供应商与每游戏供应商设置、只买一次台账、购买熔断 | `images.calls`、`images.evidence`、`images.settings` |
| 6 | `production` | 平台的产件、批量、选交、偏好排名（Job 类型执行侧），建件经 `items` 服务 | 无表（结果在 Job 与件上） |
| 7 | `albums` | 册、册位、格、发布、复制、册格候选、自动分配（含平台算子 `recommended_first`）、导出（含通用 ZIP 导出器；ZIP 打包的线程池任务在 `@erp4/platform` 子路径，与 items 的件导出共用，agent 裁决，M5）、回收站种类、件所在册位查询；分配算子与导出器的注册数据列表（G6、G7，OpenAPI tag 仍为 `games`） | `albums.albums`、`albums.slots`、`albums.cells` |
| 8 | `schedules` | 定时生产（每分钟由 `jobs` 的定时调用其扫描） | `schedules.schedules`、`schedules.runs` |
| 9 | `play` | 试玩分享、只读试玩网关、试玩器静态资源托管；试玩器注册数据列表（G8，OpenAPI tag 仍为 `games`，agent 裁决，M4） | `play.shares` |
| 10 | `trash` | 回收站统一视图；恢复与清除委托登记的种类 | 无表（读各种类） |
| 11 | `audit`（`modules/audit`） | 操作记录接口（U1–U4：查询、导出、保留期设置）、保留期清理 Job 类型与系统定时；读写 `audit.records` 一律经平台的端口与查询函数（agent 裁决，M5） | `audit.settings` |
| 12 | `texts` | 文本生成子 Job `texts.generate`（结构化输出，首版不计费）、供应商与模型字典、每游戏文本模型设置（ADR-0019 §8–§15） | `texts.settings` |
| 13 | `audio`（未实现，M11） | 音频生成子 Job `audio.generate`、证据（含定时清理）、供应商与每游戏音频设置、只买一次台账与熔断；与 `images` 平行（ADR-0042 §7） | `audio.calls`、`audio.evidence`、`audio.settings` |

表名到此为止；列、索引与约束写在模块 README 与迁移里。

例外：`audit` schema 由两方共用——`audit.records` 归 `packages/platform`（只追加），`audit.settings` 归 `modules/audit`；`modules/audit` 读写记录只经平台的端口与查询函数，不直接写 SQL（agent 裁决，M5）。

依赖方向（箭头指向被依赖方）：`items` → `games`；`production` → `items`；`items` → `images`（导入件读证据）；`production` → `images`（产件提交生图子 Job、读证据，agent 裁决，M4）；`albums` → `items`；`albums` → `games`（判产品停用，agent 裁决，M3）；`schedules` → `jobs`、`items`；`jobs` 被所有提交 Job 的模块依赖；`trash` 经平台服务读登记的回收站种类（ADR-0013 §2），不依赖 `items`、`albums` 包；`audit` → `jobs`（保留期清理是 Job 类型）；`play` 依赖 `items`、`games`；`texts` → `jobs`，没有模块依赖 `texts`（游戏按类型名提交 `texts.generate` 子 Job，ADR-0019 §9）；`audio` → `jobs`，`production` → `audio`，`items` → `audio`（导入时钉住、件永久清除时解钉），与 `images` 对称（ADR-0042 §7）。`schedules.scan` 由 host 经引擎 `register` 交给 `jobs` 的定时，不构成 `jobs` → `schedules` 的包依赖。

### 2. 跨模块协作

- 只经对方 `contract/` 的服务接口，由 host 注入；不读写对方的表、不引用对方内部文件。
- 跨模块只存 id，不建外键、不级联；写入时调对方服务校验存在，删除时经引用检查器（ADR-0013）。
- 校验存在与删除之间的竞态用行锁封住：`items` 合同提供 `lockAlive(tx, ids)`（`SELECT … FOR SHARE`，件须在库），Job 受理与册放置在自己的事务里调用；删除先 `FOR UPDATE` 锁件行再跑引用检查器（ADR-0020）。
- 同步调用即可，不用事件总线；需要「某事发生后」做事的，放进同一用例的事务里显式调用。
- 平台包（`jobs`、`packages/platform` 的操作记录）不认识任何业务词；需要业务关系（如「用某件作输入的 Job」）时，平台存中性结构（`job_inputs(job_id, ref_kind, ref_id, role)`），业务词由前端与调用方赋予。产出同理：`job_outputs(job_id, ref_kind, ref_id)` 与 `job_inputs` 对称，带登记方给定的顺序 `position`，`first` 取第一位；Job 表示带产出 `outputs: { count, first }`（`first` 是中性引用 `{ ref_kind, ref_id }`），列表可按 `input_ref_*` / `output_ref_*` 反查。
- Job 的机制与 HTTP 接口（`/jobs` 的提交、列表、详情、重试、取消、尝试）都归平台 `jobs`，对所有已登记类型通用；业务模块与游戏只登记 Job 类型（参数、执行逻辑、错误码）与它的受理钩子（如产件锁原料），不提供 `/jobs` 路由（对齐 Kiln：`kiln/jobs/runtime/http.py` 的 `jobs_router` 由 host 以全部类型装配一次）。
- 需要「反向」关系时由依赖方提供查询，不让被依赖方反查：件所在册位是 `albums` 的 `GET /album-placements?item_id=`，`items` 不依赖 `albums`。
- 注册数据列表按「谁拥有平台项」归属：`/allocators`、`/exporters` 由 `albums` 提供（平台项在前，游戏项按声明顺序），因为平台的推荐优先算子与通用 ZIP 导出器属于 `albums`，而 `games` 不能反向依赖 `albums`（agent 裁决，M3）。
- `/players` 由 `play` 提供：试玩器声明、构建产物检查、静态托管与分享都在 `play`，列表与它们放在一起（agent 裁决，M4）。

### 3. 游戏数据隔离

所有业务数据带 `game_id`，跨游戏不可见；接口路径挂在 `/api/games/{game_id}/` 下。例外只有平台级记录：平台级系统定时及其 Job、无游戏上下文的操作记录，`game_id` 为空，查询时用 `scope = PLATFORM` 单独筛出。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 档位放 `games` | `items` 依赖 `games`，重判又要写 `items`，成环 |
| 单独 `grading` 模块 | 判档只读写件，拆出来多一次服务调用，收益小 |
| 回收站作为表（ERP3 `trash_entries`） | 软删除状态已在各自表上，统一视图按种类读取即可，少一份冗余 |
| 事件总线解耦 | 单进程单用户，同步调用更直观可测 |
| 操作记录整个留在 `packages/platform` | 保留期清理是 Job 类型，而 `packages/platform` 不能依赖 `@erp4/jobs`（ADR-0003）；拆出 `modules/audit` 放接口、设置与 Job，写入端口留在底座供所有模块调用（agent 裁决，M5） |
| ZIP 打包任务留在 `modules/albums/infrastructure/zip-pool.ts` | items 的件导出（I10）也要用，模块之间不能引用内部文件；线程池任务是通用技术底座，挪到 `@erp4/platform` 子路径（agent 裁决，M5） |

## 后果

- 新增业务能力先判断属于哪个模块；跨模块需求先看能否用现有服务接口满足。
- `trash` 列表要合并两种来源分页：按删除时间归并，规模小时可接受（ADR-0020）。

## 依据

- 需求基线 §2、§3；ERP3 ARCHITECTURE、ADR-0036 §6.4；对抗审查 must-fix 3。
