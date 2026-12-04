# ADR-0027：游戏 SDK 与声明

- 状态：已采纳（2026-11-29，用户「按建议」）；2026-12-03 按 M6-3「游戏接入合同」改写（Job schema 严格性的装配校验、引擎同形的 Job 夹具与 Job 接入测试、新游戏交付清单）
- 日期：2026-11-28

## 背景

游戏是平台的使用方。M6 收口前的实测问题（2026-12-02，P2 收口）：`level_build` 把结果交给父 Job 前由游戏代码自己投影字段（`children.ts` 只留颜色与座位），机制字段全丢，双车关重放失败、冰冻等关落件时没有机制；单元测试没发现，是因为没有用例断言机制字段一路带到落件。另外每个游戏都自写一份子 Job 夹具（bead-bus2 `test/unit/support/make.ts`，含任务函数映射与属性检查的第二份实现），与引擎的差异各自维护。用户诉求（2026-12-03）：可变留给游戏业务模块，平台把接入合同夯实；游戏接入测试先只对 bead-bus2 强制。

用户：「通用优先……先做通用性,换个游戏,也能发现,而不是高度自定义」；不做游戏前端插件（「你考虑太复杂了」）。ERP3 的 `@gaerp/sdk` 纯声明式接入被珠车验证有效，但导出面过宽（约 80 行重导出，平台内部类型外泄）。

## 决定

### 1. 游戏是什么

`games/<游戏>/` 是一个 TS 包，只依赖 `@erp4/sdk`：

```text
games/<游戏>/
  module.ts        defineGame({...})：纯声明
  src/shared/      两端共用的纯算法（ADR-0028）
  src/server/      仅服务端的算法与适配（PNG 编解码经 @erp4/sdk/png）
  player/          Phaser 试玩器（ADR-0029）
  test/            单元测试（只靠 SDK）与 harness 集成测试
  README.md        产品、生产、册与导出、试玩器
```

- **静态注册**：host 的 `GAMES = [...]` 显式列出；不做目录扫描与动态加载。
- 游戏上线 = 代码登记；下线 = 从清单移除（定时任务随之删除、接口 404、数据保留）。
- 平台代码不出现游戏特例。

### 2. `defineGame`

```ts
export default defineGame({
  id: "bead-bus", title: "珠车", errorPrefix: "BEAD_BUS",
  products: [theme, artwork, level],          // ADR-0023
  jobs: [themeRecord, artGenerate, artSelect, levelMake, levelsMake],  // ADR-0025
  presets: [], preferences: [ranked],
  allocators: [curveAllocator(levelCurve)],                 // ADR-0026：曲线是参数，不单独登记
  exporters: [levels(levelCurve)], players: [levelPlayer, levelPreview, artworkViewer],  // ADR-0029
  errors: [ARTWORK_SIZE_MISMATCH, …], schedules: [],
});
```

声明全是值；Job 类型的执行形态字段是 `execution: LEAF | ORCHESTRATED`（ADR-0014）；产品的 `appearance` 只取平台封闭枚举、报告内容用 `ReportDocument`（ADR-0023）；参数与结果用 zod 写，平台转成 JSON Schema 2020-12 对外（`params_schema`），件引用用 SDK 的 `itemRef(product)`、档位引用用 `gradeRef(product)`，生成 `x-ref`；证据引用同样生成 `x-ref`（`kind` 取 `ITEM | GRADE | EVIDENCE`）。工作台显示游戏的词而不是键（ADR-0011、ADR-0033）：每个顶层参数带中文 `title`，枚举参数用 SDK 的 `choice({ 键: "中文" })` 写（JSON Schema 为 `{ type: "string", oneOf: [{ const, title }] }`），普通 `z.enum` 与缺标题的字面量联合在装配时报错。

队列（agent 裁决，B2）：Job 类型声明可带 `queue`，只能取 SDK 封闭枚举 `GAME_QUEUES`（CPU 队列 `jobs.compute` 给调用 `compute` 的叶子用；`jobs.compute_orchestration` 给子 Job 主要是 CPU 叶子的编排用，限制同时开跑的个数，ADR-0015 §3，M7）；不写时按执行形态取平台默认队列（ADR-0015 §3）。

步骤标题（agent 裁决，M5）：Job 类型声明可带 `steps?: [{ key, title }]`，`key` 与执行时 `ctx.step` 的步骤名一致，`title` 是给人看的中文；经 G3 `JobType.steps` 对外，工作台在尝试时间线（J11 `steps[].name`）里按 `key` 显示标题，不在前端另写一份步骤词（ADR-0011）。装配校验 `key` 在类型内唯一、`title` 非空。

分配算子与导出器（ADR-0026，agent 裁决，M3）：
- 两者的声明带可选元数据 `curves?: CurveDeclaration[]`；用 SDK 的曲线辅助函数（如 `curveAllocator(curve)`）构造时自动带上，游戏不手写。
- 分配输入 `AllocationInput`：全部格（每格带 `target: boolean`）、`mode`、候选件（`EMPTY_ONLY` 时排除本册已放的件，`ALL` 时包含）；输出对**每个目标格恰好一条**（件或留空原因），漏格或多出非目标格即 `ALLOCATION_RESULT_INVALID`；平台随后规范化（去掉 `item_id == from_item_id`、`ALL` 下原件未被分走的 `null` 规范为保留原件、缺货留空条目保留），并按应用后的整册状态校验不重复（ADR-0026 §3，agent 裁决，M3 审查）。
- 曲线分配辅助按曲线行自动生成候选选择器 `{ product, match: Condition[], grade?, limit: T }`（`grade` 用于按档位匹配的行：条件结构只表达属性，agent 裁决，M3 第 1 步）（T = 该产品目标格数，按行条件去重），平台把条件下推到 `items` 的条件编译器后取前 T 件（先匹配后限量）；非曲线产品取该产品前 T 件；游戏不手写选择器（ADR-0026 §3，agent 裁决，M3 审查）。
- 导出快照 `ExportSnapshotItem` 除原件字节与 `sha256` 外，含 `title`、`recommended`、`sources: [{ role, position, item_id }]`（指向快照里的直接来源件）。
- 导出器输出 `{ files }` 的文件名须唯一、单段，不含 `/`、`\`、`..`、控制字符，长度 ≤ 128，扩展名与媒体类型一致；ZIP 内条目路径同样要求；平台在叶子步骤里校验，不合格 → 不可重试失败 `EXPORT_OUTPUT_INVALID`（ADR-0014 §6，agent 裁决，M3 审查）。

### 3. 装配校验

一次报全：id 与前缀唯一；产品、Job 类型、偏好、分配算子、导出器、试玩器内部引用存在；分配算子与导出器经 `curves` 元数据声明的曲线所引用的档位在 `default_grades` 中（M5 保存阶梯时的 `GRADE_REFERENCED_BY_CURVE` 用同一份元数据）；属性名 snake_case、类型合法（ADR-0023）；游戏参数不撞平台保留键 `preference`、`target_grade`（ADR-0025）；Job 类型的 `queue` 在 `GAME_QUEUES` 里；预设参数合 schema；错误码带前缀且有中文标题；参数 schema 能转成 JSON Schema。

### 4. 游戏上下文（执行时）

Job 执行时游戏代码只拿到 SDK 定义的 `GameContext`：参数、`readInput(role, index?)`、`readEvidence(id)`、`compute(task, input)`、`submitChild` / `awaitChildren`（编排）、`progress`、确定性 `now()` 与 `seed()`（来自参数或 Job id）、`fail(code, detail?)`、日志。碰不到数据库、对象存储与 HTTP。

### 5. SDK 导出面

| 子路径 | 内容 | 谁用 |
| --- | --- | --- |
| `@erp4/sdk` | 声明函数、`GameContext` 等类型、错误辅助、`itemRef` / `gradeRef`、曲线纯函数与曲线分配辅助（ADR-0026） | 游戏 `module.ts`、`src/server` |
| `@erp4/sdk/play` | 试玩器协议类型与客户端（浏览器可用） | 游戏 `player/`、工作台 |
| `@erp4/sdk/png` | PNG 解码与编码（fast-png，ADR-0004）：fast-png 没有解压上限、不检查块顺序（M4 调研），所以解码前**自写逐块预检**——IHDR 必须是第一块、宽高 1–2048、每块校验 CRC、只保留 IHDR / PLTE / tRNS / IDAT / IEND；再用 fflate `Unzlib` 按 16 KB 切片累计解压 IDAT，超过按 IHDR 算出的精确大小即中止（防 PNG 炸弹）；然后交给 `decode(..., { checkCrc: true })`，输出统一成 RGBA8（16 位、调色板、tRNS 都并入），不把 fast-png 的多种形状暴露给游戏；位深 < 8 的隔行图明确拒绝（fast-png 解不对）。编码只写 RGBA8 / RGB8、固定 `zlib.level`，结果确定（同像素同字节）（agent 裁决，M4；做法为 M4 调研结论） | 游戏 `src/server` |
| `@erp4/sdk/testing` | 单元测试辅助：伪造上下文（含 `readEvidence` 的伪造，按 id 返回给定字节，agent 裁决，M4）；与引擎同形的 Job 夹具与 Job 接入测试（§7） | 游戏测试 |

平台内部类型不经 SDK 暴露；SDK 不依赖平台实现。游戏 `module.ts` 与 `src/server` 只许依赖 `@erp4/sdk`（含子路径）、本游戏 `src/shared/` 与 Node 内置；经 `package.json` 声明的第三方包（如 phaser）也不许被它们引用（ADR-0003 §3，agent 裁决，M4 审查）。

### 6. 新游戏

脚手架命令 `erp4 dev new-game <id>`（ADR-0038 §3）复制 `example` 模板并改名（Job 类型改到以游戏 id 推出的命名空间，agent 裁决，B2）；接入清单写在 `docs/guides/new-game.md`。

一个游戏交付时具备（指南逐项写出做法）：

| 项 | 位置 | 要求 | 脚手架带 |
| --- | --- | --- | --- |
| 声明与算法 | `module.ts`、`src/shared/`、`src/server/` | 必备（§1–§2） | 是（example 骨架） |
| 说明 | `README.md` | 必备 | 是 |
| 单元测试与 Job 接入测试 | `test/unit/`、`test/unit/job-contract.test.ts`（§7） | 必备 | 是 |
| 游戏 ADR、调研 | `docs/adr/`、`docs/README.md`、`docs/research/` | 有要讲理由的规则、算法、编排时必须（ADR-0002 §1） | 否 |
| 性能门槛 | `test/perf/`，门槛数值写在游戏 ADR | 有耗时目标时必须（ADR-0037 §3） | 否 |
| harness | `apps/server/test/integration/<游戏>-*.test.ts` | 有产件、册、导出时必须（ADR-0037 §1） | 否（在 apps/server） |
| 主链路 e2e | `apps/server/test/e2e/<游戏>.test.ts` | 可选（平台主链路已由 e2e 覆盖） | 否 |
| 游戏专属工具 | 游戏 `package.json` 脚本，`pnpm --filter @erp4/game-<游戏> <脚本>` | 可选（ADR-0038 §1） | 否 |
| 种子 | `apps/cli` 的种子函数 | 可选（ADR-0038 §4） | 否 |

**接入演练**（M6-4）：`pnpm drill:game` 证明「复制模板就能接入」这件事一直成立：在临时 git worktree 里用脚手架建一个演练游戏 → 按脚手架打印的步骤接入 host（`apps/server/package.json` 依赖、`host/index.ts` 的 `GAMES`）→ `pnpm install` → 合同导出 → 类型检查、依赖规则、新游戏的单元测试（含 Job 接入测试）与合同测试 → 清理 worktree 与分支（无论成败）。接入步骤只在脚手架的 `nextSteps` 一处定义，演练按它执行（演练与打印的步骤由同一份数据生成，不各写一份）。不进 `verify:full`（要装依赖、约一两分钟）；改脚手架、SDK 公开面、host 装配、example 模板时跑，里程碑收口时跑。

### 7. Job schema 严格性、引擎同形的 Job 夹具与 Job 接入测试

**严格性（装配校验）**：游戏 Job 的参数与结果 schema 里每个对象都必须是 strict（未知字段拒绝，ADR-0008）。装配时在已生成的 JSON Schema（input 模式）上递归检查：每个 `type: object` 节点带 `additionalProperties: false`（`z.record` 除外），否则装配失败并指出类型与路径。现状全部游戏 schema 已是 `strictObject`，这条把约定变成校验。结果不合 schema 时引擎如何失败（不可重试、带路径）属于引擎规则，在 M7 改写 ADR-0014 时定。

**Job 夹具** `runJob(game, type, params, options)`（`@erp4/sdk/testing`）：在进程内按游戏声明执行一个 Job 类型，模拟下表的引擎语义，不碰数据库与真实时间。它是引擎语义的第二份实现（SDK 不能依赖 `packages/jobs` 与平台模块），差异由对照表与对照测试约束：

| 引擎语义 | 引擎出处 | 夹具做法 |
| --- | --- | --- |
| 参数受理与开跑各解析一次 | `admission.ts`、`runtime.ts`（开跑） | 解析两次（发现不幂等的 default） |
| PRODUCTION 参数带平台保留键 | `modules/production` `productionParams` | 该纯函数下沉到 SDK，生产模块与夹具共用 |
| 参数与子结果存 jsonb（键序重排） | `jobs.params` / `jobs.result` | 对象键按 jsonb 规则（先长度后字节）重排后交给游戏 |
| 叶子 PLAIN 结果按 `result` 解析 | `runtime.ts` | 同样解析 |
| 编排步骤与 `compute` 是检查点 | `runtime.ts`（DBOS 步骤） | 步骤与 `compute` 的结果须是纯 JSON：经 JSON 往返后与原值不等即失败（比 DBOS 的 SuperJSON 严，游戏不该依赖非 JSON 值） |
| `compute` 在线程池执行 | `compute-runner.ts`（`import(task.file)` 取 `task.export`） | 同样按 `task.file` 动态导入执行；按 `transfer` 让调用方的缓冲失效 |
| 子类型须在 `child_types` 里 | 编排提交 | 同样拒绝 |
| 同游戏的子 Job | 真实执行 | 按其声明递归执行（以上全部规则） |
| 平台类型的子 Job（`images.generate`、`images.match`、`texts.generate`）与 PRODUCTION 子 Job | 平台模块 | 测试按类型给出替身（结果与证据字节），缺替身即失败 |
| 必需子 Job 失败结束本次尝试 | `children.ts` | 抛 `JOB_CHILD_FAILED` |

- 不模拟：截止时间、关树与取消、叶子按 `retry.on` 自动重试、`JOB_CHILD_MISMATCH`、批量选交、建件与排序。这些由引擎与平台模块自己的测试和游戏 harness 覆盖子 Job 在 `awaitChildren` 时才执行（引擎里提交即开跑），未被等待的子 Job 夹具不执行；jsonb 对整数样键（`"1"`、`"10"`）的排序不还原。
- 只读观察口 `observe`（子 Job 提交、开始、结束，`compute` 的原始输出）：供计时与读取中间输出的测试使用，不改变执行。
- 测试可按调用键改写子 Job 的结果或让它失败（模拟不命中、失败）；不提供改写子 Job 参数的口子（与引擎不同形）——要控制耗时用 Job 自己的公开参数（如 `level_make` 的 `config.stop`）。
- 产出件的属性检查：items 的属性检查是只依赖产品声明的纯函数，下沉到 SDK，items 与夹具共用一份；bead-bus2 自写的同口径检查删除。
- 对照测试：平台在 `apps/server/test/integration/example-game.test.ts` 加一例，用 example 的同一 Job 与参数，比较 `runJob` 与真实引擎的结果；这是夹具的回归测试。

**Job 接入测试** `describeJobContract(game, cases)`：游戏在 `test/unit/job-contract.test.ts` 给出用例（参数、输入件、种子、平台子类型替身），SDK 生成测试：

1. 每个 PLAIN 与 PRODUCTION 用例经 `runJob` 跑通，PRODUCTION 产出件的属性合产品声明；
2. 同参数、同输入、同种子再跑一次（复用第 1 次的产出比较），产出（件属性与原件字节、结果）逐字节相同；
3. BATCH 类型：只跑纯 `plan(params)`，每个条目参数经条目类型的生产参数 schema 解析通过，并抽 1 条经 `runJob` 跑；
4. 覆盖：游戏声明的每个 Job 类型（含内部子类型）都被至少一个用例执行到（平台类型不计）。

- 用例用小参数（最小尺寸、最少候选），守 unit 层 5 秒单例上限（ADR-0037 §1）。
- 先只对 bead-bus2 强制（用户 2026-12-03），强制方式只是 bead-bus2 自己的测试文件；`example` 带一份作范例与脚手架模板。平台与工具不写「检查某个游戏有接入测试」的特例。bead-bus、card-lab 接入时再补（roadmap 待议）。
- bead-bus2 的单元测试改用 `runJob`，删除 `support/make.ts` 中与之重复的部分（子 Job 执行、任务函数映射）与 `support/attributes.ts`；已有的同种子一致性用例并入接入测试后删除重复。
- 名字区别于 bead-bus2 已有的「出关组件合格测试」（`conformance.test.ts`，B2-0014 §1.1）。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 动态加载游戏 | 单人内部工具收益小，装配与测试变复杂 |
| 游戏直接用平台服务 | 游戏会碰到数据库，平台无法保证确定性与冻结 |
| 每个游戏自写子 Job 夹具 | 每个游戏各维护一份与引擎的差异（任务映射、属性检查已出现第二份实现）；SDK 一份夹具加对照表与对照测试 |
| 接入测试走 integration（真实引擎 + 数据库） | 每个用例秒级起步、要 Docker；可跑与确定性在进程内就能发现，真实引擎由 harness 覆盖 |
| 引擎解析后逐层比对「不丢字段」 | 防的事没发生过：游戏 schema 全是 strict，P2 的字段是游戏代码自己投影丢的；装配校验 strict 即可 |
| 夹具直接复用 DBOS 或真实引擎（类似 Temporal `TestWorkflowEnvironment`） | 需要数据库与引擎进程，单元测试做不到毫秒到秒级；真实引擎的覆盖由 harness 与对照测试承担 |

## 后果

- 新游戏 = 复制模板、写声明与算法，不改平台。
- Job schema 的严格性由装配校验保证，不靠约定。
- 游戏单元测试经一份 SDK 夹具接近引擎行为，差异有表可查、有对照测试；接入测试保证每个 Job 类型可跑、确定。

## 依据

- 需求基线 §5；ERP3 `packages/sdk/index.ts`、`docs/guides/new-game.md`、ADR-0020。
