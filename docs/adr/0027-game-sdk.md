# ADR-0027：游戏 SDK 与声明

- 状态：已采纳（2026-11-29，用户「按建议」）；2026-12-03 按 M6-3「游戏接入合同」改写（Job schema 严格性的装配校验、引擎同形的 Job 夹具与 Job 接入测试、新游戏交付清单）；2026-12-06 加 §8「工具」（用户「按建议」：游戏声明同步纯函数工具，HTTP、CLI、MCP 通用调用，一键插拔）；同日交付清单加「工具」行（脚手架带示例工具与工具接入测试），「游戏专属工具」改称「游戏专属脚本」并写明与工具的划分；2026-12-06 加 §9「登记表」与 §10「注册方式与演进」（用户「好,继续」确认；已过一轮对抗审查）；同日改为「工艺 / 尺子 / 工序」单一机制：删数据模板与 `refs`，项即可调用函数，`kind` 以 `_craft` / `_ruler` 结尾（用户「按建议」）
- 日期：2026-11-28

## 背景

游戏是平台的使用方。M6 收口前的实测问题（2026-12-02，P2 收口）：`level_build` 把结果交给父 Job 前由游戏代码自己投影字段（`children.ts` 只留颜色与座位），机制字段全丢，双车关重放失败、冰冻等关落件时没有机制；单元测试没发现，是因为没有用例断言机制字段一路带到落件。另外每个游戏都自写一份子 Job 夹具（pixel-bus `test/unit/support/make.ts`，含任务函数映射与属性检查的第二份实现），与引擎的差异各自维护。用户诉求（2026-12-03）：可变留给游戏业务模块，平台把接入合同夯实；游戏接入测试先只对 pixel-bus 强制。

用户：「通用优先……先做通用性,换个游戏,也能发现,而不是高度自定义」；不做游戏前端插件（「你考虑太复杂了」）。ERP3 的 `@gaerp/sdk` 纯声明式接入被 Pixel Bus 验证有效，但导出面过宽（约 80 行重导出，平台内部类型外泄）。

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
- 游戏上线 = 代码登记；下线 = 从清单移除：接口 404、定时任务随之删除，数据先保留并生成下线计划，逐个模块列出要清的数据，用户确认后由平台 Job 清除（ADR-0043 §8）。游戏 id 永久不改（本节「身份」）。
- 平台代码不出现游戏特例。

### 2. `defineGame`

```ts
export default defineGame({
  id: "space-cats", title: "太空猫",          // 错误码前缀 SPACE_CATS 与 Job 命名空间 space_cats 由 id 推出
  products: [theme, artwork, level],          // ADR-0023
  jobs: [themeRecord, artGenerate, artSelect, levelMake, levelsMake],  // ADR-0025
  presets: [], preferences: [ranked],
  allocators: [curveAllocator(levelCurve)],                 // ADR-0026：曲线是参数，不单独登记
  exporters: [levels(levelCurve)], players: [levelPlayer, levelPreview, artworkViewer],  // ADR-0029
  errors: [ARTWORK_SIZE_MISMATCH, …], schedules: [],
  tools: TOOLS,                               // §8：同步纯函数工具
  registries: REGISTRIES,                     // §9：登记表（工艺、尺子）
});
```

声明全是值；Job 类型的执行形态字段是 `execution: LEAF | ORCHESTRATED`（ADR-0014）；产品的 `appearance` 只取平台封闭枚举、报告内容用 `ReportDocument`（ADR-0023）；参数与结果用 zod 写，平台转成 JSON Schema 2020-12 对外（`params_schema`），件引用用 SDK 的 `itemRef(product)`、档位引用用 `gradeRef(product)`，生成 `x-ref`；证据引用同样生成 `x-ref`（`kind` 取 `ITEM | GRADE | EVIDENCE`；M11 起 `EVIDENCE` 改名 `IMAGE_EVIDENCE` 并加 `AUDIO_EVIDENCE`，ADR-0040 §1.6）。工作台显示游戏的词而不是键（ADR-0011、ADR-0033）：每个顶层参数带中文 `title`，枚举参数用 SDK 的 `choice({ 键: "中文" })` 写（JSON Schema 为 `{ type: "string", oneOf: [{ const, title }] }`），普通 `z.enum` 与缺标题的字面量联合在装配时报错。

身份（用户 2026-12-23「全部改,避免兼容式更新,避免技术债」后的 agent 裁决）：`id` 是游戏的永久标识。它决定错误码前缀（`gameErrorPrefix`）与 Job 命名空间（`jobNamespace`），并写进格式名、导出档案名、证据存储键、合同和内容寻址原件；改 `id` 就要迁移全部数据，pixel-bus 改名时为此改写了 694 个原件并重建两个镜像。所以 `id` 在 `new-game` 时定下后不再改，对外名称用可随时修改的 `title`。由 `id` 推出的名字只在 `@erp4/sdk/naming` 计算，声明里不写，装配强制每个 Job 类型落在本游戏的命名空间，并拒绝错误码前缀与平台错误码首段相同的 id（如 `game` 会得到与 `GAME_NOT_FOUND` 同段的 `GAME_`）。游戏代码里的 `id` 与格式名各只定义一处（如 pixel-bus 的 `src/shared/game.ts`）。

本机工作台与种子（2026-12-23，用户「按建议收口」）：游戏在声明里写 `studios: [{ id, title, description, pages: [{ id, title }] }]`，装配校验 id 格式与唯一性。每个工作台的构建脚本在 `games/<游戏>/studios/<id>/build.mjs`，输出到 `apps/web/studios/<游戏 id>/<id>/`；`pnpm studios:build` 按声明构建，生成清单 `apps/web/studios/index.json`，并删除声明之外的目录（整个目录不入库）。开发服务只读这份清单，不扫描目录，G1 不变。种子由游戏在 `games/<游戏>/seed.ts` 提供，只用 `@erp4/sdk/seed` 的 HTTP 客户端类型与通用步骤；CLI 用一个清单编排，单元测试核对清单与 host 的 `GAMES` 一致（ADR-0038 §4）。

队列（agent 裁决，B2）：Job 类型声明可带 `queue`，只能取 SDK 封闭枚举 `GAME_QUEUES`（CPU 队列 `jobs.compute` 给调用 `compute` 的叶子用；`jobs.compute_orchestration` 给子 Job 主要是 CPU 叶子的编排用，限制同时开跑的个数，ADR-0015 §3，M7）；不写时按执行形态取平台默认队列（ADR-0015 §3）。

步骤标题（agent 裁决，M5）：Job 类型声明可带 `steps?: [{ key, title }]`，`key` 与执行时 `ctx.step` 的步骤名一致，`title` 是给人看的中文；经 G3 `JobType.steps` 对外，工作台在尝试时间线（J11 `steps[].name`）里按 `key` 显示标题，不在前端另写一份步骤词（ADR-0011）。装配校验 `key` 在类型内唯一、`title` 非空。

分配算子与导出器（ADR-0026，agent 裁决，M3）：
- 两者的声明带可选元数据 `curves?: CurveDeclaration[]`；用 SDK 的曲线辅助函数（如 `curveAllocator(curve)`）构造时自动带上，游戏不手写。
- 分配输入 `AllocationInput`：全部格（每格带 `target: boolean`）、`mode`、候选件（`EMPTY_ONLY` 时排除本册已放的件，`ALL` 时包含）；输出对**每个目标格恰好一条**（件或留空原因），漏格或多出非目标格即 `ALLOCATION_RESULT_INVALID`；平台随后规范化（去掉 `item_id == from_item_id`、`ALL` 下原件未被分走的 `null` 规范为保留原件、缺货留空条目保留），并按应用后的整册状态校验不重复（ADR-0026 §3，agent 裁决，M3 审查）。
- 曲线分配辅助按曲线行自动生成候选选择器 `{ product, match: Condition[], grade?, limit: T }`（`grade` 用于按档位匹配的行：条件结构只表达属性，agent 裁决，M3 第 1 步）（T = 该产品目标格数，按行条件去重），平台把条件下推到 `items` 的条件编译器后取前 T 件（先匹配后限量）；非曲线产品取该产品前 T 件；游戏不手写选择器（ADR-0026 §3，agent 裁决，M3 审查）。
- 导出快照 `ExportSnapshotItem` 除原件字节与 `sha256` 外，含 `title`、`recommended`、`sources: [{ role, position, item_id }]`（指向快照里的直接来源件）。`ExportSnapshot.album` 带 `game_id`、`exporter` 与 `manifest`，册位带 `target`、`part`、`variant`，件带 `media`（`sample_frames`，由平台读 WAV 头，M13）；产品可声明 `delivery(item, slot)` 把件映射成素材包条目（ADR-0044 §7）；导出器声明可选 `task`（线程池任务文件）与 `needs_source_bytes`（为 `false` 时快照不载入来源件字节）；交付包的 `pack.json` 用 SDK 纯函数 `packManifest(snapshot)` 写（ADR-0026 §5、ADR-0042 §9）。
- 内容产品（ADR-0042）：产品声明的 `measure_content`、`importable`、`slot_attribute`、`media.max_bytes`、`media.fields`、`media.frames`、来源角色的 `required_on_restore` 与 `propagate` 见 ADR-0023 §2；产件读风格参考用 `readInput("<参数>.<来源角色>", i)`（如 `style.references`，受理时已并入原料，ADR-0042 §6；角色由 `attachedInputRoles` 推出，`runJob` 夹具按 `inputs["style.references"]` 给）；`describeJobContract` 对声明了 `measure_content` 的产品先量再查属性，并断言游戏没自己给 `MEASURED` 属性。
- 导出器输出 `{ files }` 的文件名须唯一、单段，不含 `/`、`\`、`..`、控制字符，长度 ≤ 128，扩展名与媒体类型一致；ZIP 内条目路径同样要求；平台在叶子步骤里校验，不合格 → 不可重试失败 `EXPORT_OUTPUT_INVALID`（ADR-0014 §6，agent 裁决，M3 审查）。

### 3. 装配校验

一次报全：id 与前缀唯一；产品、Job 类型、偏好、分配算子、导出器、试玩器内部引用存在；分配算子与导出器经 `curves` 元数据声明的曲线所引用的档位在 `default_grades` 中（M5 保存阶梯时的 `GRADE_REFERENCED_BY_CURVE` 用同一份元数据）；属性名 snake_case、类型合法（ADR-0023）；游戏参数不撞平台保留键 `preference`、`target_grade`（ADR-0025）；Job 类型的 `queue` 在 `GAME_QUEUES` 里；预设参数合 schema；错误码带前缀且有中文标题；参数 schema 能转成 JSON Schema；工具（§8）与登记表（§9.3）的追加校验。

### 4. 游戏上下文（执行时）

Job 执行时游戏代码只拿到 SDK 定义的 `GameContext`：参数、`readInput(role, index?)`、`readEvidence(id)`、`compute(task, input)`、`submitChild` / `awaitChildren`（编排）、`progress`、确定性 `now()` 与 `seed()`（来自参数或 Job id）、`fail(code, detail?)`、日志。碰不到数据库、对象存储与 HTTP。

### 5. SDK 导出面

| 子路径 | 内容 | 谁用 |
| --- | --- | --- |
| `@erp4/sdk` | 声明函数、`GameContext` 等类型、错误辅助、`itemRef` / `gradeRef`、曲线纯函数与曲线分配辅助（ADR-0026） | 游戏 `module.ts`、`src/server` |
| `@erp4/sdk/play` | 试玩器协议类型与客户端（浏览器可用） | 游戏 `player/`、工作台 |
| `@erp4/sdk/png` | PNG 解码与编码（fast-png，ADR-0004）：fast-png 没有解压上限、不检查块顺序（M4 调研），所以解码前**自写逐块预检**——IHDR 必须是第一块、宽高 1–2048、每块校验 CRC、只保留 IHDR / PLTE / tRNS / IDAT / IEND；再用 fflate `Unzlib` 按 16 KB 切片累计解压 IDAT，超过按 IHDR 算出的精确大小即中止（防 PNG 炸弹）；然后交给 `decode(..., { checkCrc: true })`，输出统一成 RGBA8（16 位、调色板、tRNS 都并入），不把 fast-png 的多种形状暴露给游戏；位深 < 8 的隔行图明确拒绝（fast-png 解不对）。编码只写 RGBA8 / RGB8、固定 `zlib.level`，结果确定（同像素同字节）（agent 裁决，M4；做法为 M4 调研结论）。另有帧素材工序（ADR-0042 §6，M11 阶段 2a）：`resizeRgba`、`contentBox`、`pickGrid`、`gridToStrip`、`nineSliceFit`、`joinStrip`；着色分层（2a+）：`splitKeyLayers`、`composeLayers`、`stackRows`、`rowOf`、`keyWeight`。都是纯 TS、确定性，带身份常量；锚点 `parseAnchor` / `formatAnchor` 在 `@erp4/sdk` | 游戏 `src/server` |
| `@erp4/sdk/audio` | 48 kHz PCM WAV 读写与音频量法（积分响度、真峰值、时长、首尾静音、循环接缝），纯 TS、确定（ADR-0042 §8；未实现，M11） | 游戏 `src/server`（`measure_content` 与工序） |
| `@erp4/sdk/testing` | 单元测试辅助：伪造上下文（含 `readEvidence` 的伪造，按 id 返回给定字节，agent 裁决，M4）；与引擎同形的 Job 夹具与 Job 接入测试（§7） | 游戏测试 |

平台内部类型不经 SDK 暴露；SDK 不依赖平台实现。游戏 `module.ts` 与 `src/server` 只许依赖 `@erp4/sdk`（含子路径）、本游戏 `src/shared/` 与 Node 内置；经 `package.json` 声明的第三方包（如 phaser）也不许被它们引用（ADR-0003 §3，agent 裁决，M4 审查）。

### 6. 新游戏

脚手架命令 `erp4 dev new-game <id>`（ADR-0038 §3）从 Git 索引取 `example` 模板的普通文件并改名（Job 类型改到以游戏 id 推出的命名空间，agent 裁决，B2）；接入清单写在 `docs/guides/new-game.md`。

一个游戏交付时具备（指南逐项写出做法）：

| 项 | 位置 | 要求 | 脚手架带 |
| --- | --- | --- | --- |
| 声明与算法 | `module.ts`、`src/shared/`、`src/server/` | 必备（§1–§2） | 是（example 骨架） |
| 说明 | `README.md` | 必备 | 是 |
| 单元测试与 Job 接入测试 | `test/unit/`、`test/unit/job-contract.test.ts`（§7） | 必备 | 是 |
| 游戏 ADR | `docs/adr/`、`docs/README.md` | 有要讲理由的规则、算法、编排时必须（ADR-0002 §1）；研究原稿与附件留本地，精选正文按[维护指南](../guides/maintenance.md)提交 | 否 |
| 性能门槛 | `test/perf/`，门槛数值写在游戏 ADR | 有耗时目标时必须（ADR-0037 §3） | 否 |
| harness | `apps/server/test/integration/<游戏>-*.test.ts` | 有产件、册、导出时必须（ADR-0037 §1） | 否（在 apps/server） |
| 主链路 e2e | `apps/server/test/e2e/<游戏>.test.ts` | 可选（平台主链路已由 e2e 覆盖） | 否 |
| 工具 | `src/server/tools/`、`test/unit/tool-contract.test.ts`（§8） | 可选 | 是（示例工具与工具接入测试） |
| 游戏专属脚本 | 游戏 `package.json` 脚本，`pnpm --filter @erp4/game-<游戏> <脚本>` | 可选（ADR-0038 §1） | 否 |
| 种子 | `apps/cli` 的种子函数 | 可选（ADR-0038 §4） | 否 |

**工具与脚本的划分**：同步、纯值入参、上限内约 1 秒算完、要给 CLI 或 agent 调用的算法（尺子、读数、校验）做成工具（§8）；性能对比、批量实验这类耗时长或要读写文件的留作游戏专属脚本；一次性调研脚本只放本地 `docs/research`，不进项目。

**接入演练**（M6-4）：`pnpm drill:game` 证明「复制模板就能接入」这件事一直成立：在临时 git worktree 里先按锁文件安装依赖，再用脚手架建一个演练游戏 → 按脚手架打印的步骤接入 host（`apps/server/package.json` 依赖、`host/index.ts` 的 `GAMES`）→ `pnpm install` → 合同导出 → 类型检查、依赖规则、新游戏的单元测试（含 Job 接入测试与工具接入测试）、全部游戏的工具经 G10 / G11 调用（http 层，真实装配）与合同测试 → 清理 worktree 与分支（无论成败）。接入步骤只在脚手架的 `nextSteps` 一处定义，演练按它执行（演练与打印的步骤由同一份数据生成，不各写一份）。不进 `verify:full`（要装依赖、约一两分钟）；改脚手架、SDK 公开面、host 装配、example 模板时跑，里程碑收口时跑。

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
- 产出件的属性检查：items 的属性检查是只依赖产品声明的纯函数，下沉到 SDK，items 与夹具共用一份；pixel-bus 自写的同口径检查删除。
- 对照测试：平台在 `apps/server/test/integration/example-game.test.ts` 加一例，用 example 的同一 Job 与参数，比较 `runJob` 与真实引擎的结果；这是夹具的回归测试。

**Job 接入测试** `describeJobContract(game, cases)`：游戏在 `test/unit/job-contract.test.ts` 给出用例（参数、输入件、种子、平台子类型替身），SDK 生成测试：

1. 每个 PLAIN 与 PRODUCTION 用例经 `runJob` 跑通，PRODUCTION 产出件的属性合产品声明；
2. 同参数、同输入、同种子再跑一次（复用第 1 次的产出比较），产出（件属性与原件字节、结果）逐字节相同；
3. BATCH 类型：只跑纯 `plan(params)`，每个条目参数经条目类型的生产参数 schema 解析通过，并抽 1 条经 `runJob` 跑；
4. 覆盖：游戏声明的每个 Job 类型（含内部子类型）都被至少一个用例执行到（平台类型不计）。

- 用例用小参数（最小尺寸、最少候选），守 unit 层 5 秒单例上限（ADR-0037 §1）。
- 先只对 pixel-bus 强制（用户 2026-12-03），强制方式只是 pixel-bus 自己的测试文件；`example` 带一份作范例与脚手架模板。平台与工具不写「检查某个游戏有接入测试」的特例。card-lab 接入时再补（roadmap 待议）。
- pixel-bus 的单元测试改用 `runJob`，删除 `support/make.ts` 中与之重复的部分（子 Job 执行、任务函数映射）与 `support/attributes.ts`；已有的同种子一致性用例并入接入测试后删除重复。
- 名字区别于 pixel-bus 已有的「出关组件合格测试」（`conformance.test.ts`，B2-0014 §1.1）。

### 8. 工具

**诉求**（用户 2026-12-06）：平台像 Job 一样给出通用合同，各游戏声明自己的工具（如 Pixel Bus 的各把尺子），游戏代码、HTTP（CLI、工作台）、agent（MCP）都能调用；「每次需要的时候，就不用单独写离线工具，反而可以直接写工具，直接调用，不用的工具也可以随时移除，方便卸载」；要求一键插拔，删掉工具不能连带改 CLI 与 MCP。

**工具是什么**：一个同步纯函数加一份说明，字段对齐 MCP 工具规范（name / title / description / inputSchema / outputSchema）：

```ts
export const pictureReadingsTool = defineTool({
  name: "picture_readings",            // snake_case，游戏内唯一
  title: "画面读数",                    // 给人看的中文名
  description: "……",                   // 给人和 agent 看：算什么、入参含义、读数怎么解读
  input: z.strictObject({ rows: Rows, seat_cap: z.int().min(8).max(64) }),   // 宽高由行推出
  output: z.strictObject({ choice: z.number(), occluded_share: z.number(), /* … */ }),
  run: ({ rows, seat_cap }) => toReadings(pictureReadings(gridOf(rows), seat_cap)),   // 驼峰 → snake_case 显式映射
  examples: [{ rows: ["..jjoo", "jjjooo", "uuqquu"], seat_cap: 15 }],
});
```

- **只收纯值、不解析引用**（用户「按建议」）：入参与出参都是纯 JSON 数据，工具不碰数据库、对象存储与网络，不认识件、证据等 id；`input` / `output` 里不得出现 `x-ref`。「引用 → 内容」由调用方做：游戏代码手里本来就有数据；CLI 与 agent 先用已有读接口取出内容再调工具。以后若「按 id 量」成为高频，再由平台在调用端点统一解析引用（入参 schema 标明引用，平台读出后交给工具，工具不变）——触发条件登记在 roadmap 待议，不预留。
- **同步、不留记录**：`run(input) => output` 在 api 进程内即时执行，不入队、不写库、不审计；耗时长、要留记录、要读写平台数据的事仍用 Job，Job 里可以直接调用同一个算法函数。工具不得用 `Math.random`、`Date.now`，同入参同出参（同 ADR-0028）；需要随机的写成入参里的种子。
- **工具只是一层声明**：算法写在游戏的 `src/shared` / `src/server`，工具文件只把它包成合同。游戏自己的代码调用算法函数，**不调用工具声明**。
- **入参写全前置条件、设上限**：算法会抛错的输入（行不等宽、未知键、没有珠子……）都写进 `input` 的校验，调用方的错误得 422 而不是 500；工具在 api 进程里同步执行、没有超时，所以入参必须有尺寸上限，上限内最坏耗时实测在约 1 秒内并写在工具文件里（画面读数：边长 ≤ 52、座位数 ≥ 8，最坏约 1 s）。超过的写成 Job。
- **示例写在声明里**：`examples` 至少一个入参，`describeToolContract(game)` 逐个执行；用例跟着工具走，删工具不改测试。

**一键插拔**：

| 位置 | 做法 | 删除一个工具时 |
| --- | --- | --- |
| 游戏 | 一个工具一个文件 `src/server/tools/<name>.ts`（含 `examples`）；`src/server/tools/index.ts` 导出有序数组 `TOOLS`；`module.ts` 写 `tools: TOOLS` | 删工具文件（与它的 `test/unit/tools/<工具>.test.ts`，有的话）、删 `TOOLS` 里一行；算法代码与 `tool-contract.test.ts` 不动 |
| 依赖规则 | `src/server/tools/` 只能被本游戏的 `module.ts`、`tools/` 自身与 `test/` 引用（dependency-cruiser `game-tools-leaf`）；几个工具共用的入参 schema 放在 `tools/` 之外 | 规则保证删除不会让管线、Job、报告编译失败 |
| HTTP | 只有两个通用端点：列出 G10 `GET /tools`、调用 G11 `POST /tools/{tool_name}:call`（ADR-0040 §2.1）；工具的 schema 是列表里的数据，不进 OpenAPI 的 paths 与 components | OpenAPI、`@erp4/api-types` 不变；调用已删工具得 404 `TOOL_NOT_FOUND` |
| CLI | 不设逐工具命令：`erp4 api listTools` / `erp4 api callTool`（ADR-0038 §3） | 不变 |
| MCP | `erp4 mcp`（stdio）每次 `tools/list` 都经 G1 + G10 现取清单，`tools/call` 转发 G11（ADR-0038 §3） | 不变。注册表在 api 启动时冻结：增删工具后 `./run.sh up` 重启 api；多数 MCP 客户端只在连接时列出一次，重新连接后可见（调用已删工具得 `-32602`） |
| 工作台 | 不做工具页面（无需求） | — |

**装配校验**（§3 之外追加，一次报全）：`name` snake_case、游戏内唯一；`title`、`description` 非空；`input`、`output` 的字段名（含嵌套）snake_case，顶层是对象，每个对象节点 strict（同 §7 严格性）、能转成 JSON Schema（`input` 按 input 模式、`output` 按 output 模式）、不含 `x-ref`；对外名 `<游戏 id>_<工具名>` 不超过 50 个字符（MCP 客户端常见的工具名上限 64 减去 `mcp__erp4__` 前缀；游戏 id 是 kebab-case、工具名是 snake_case，所以对外名在第一个 `_` 处能无歧义地拆开）；每游戏工具数 ≤ 200（注册数据上限）。

**调用语义**（G11，`games` 模块执行；工具是游戏注册数据的一部分）：

1. 游戏不存在 404 `GAME_NOT_FOUND`，工具不存在 404 `TOOL_NOT_FOUND`。
2. 请求体 `{ input }`（写请求，要 `X-Client`）；`input` 按工具的 `input` schema 解析（含 refine），不合 → 422 `VALIDATION_FAILED`，`errors[].pointer` 相对请求体（`/input/rows/3`），与 J3 校验 Job 参数（`/params/...`）同口径。
3. 执行 `run`；抛错 → 500 `TOOL_FAILED`（`detail` 为错误名与消息，同 `JOB_EXECUTION_ERROR`：工具对合法入参抛错是程序错误；堆栈进 error 日志）。
4. 结果按 `output` schema 解析，不合 → 500 `TOOL_OUTPUT_INVALID`（`detail` 为字段路径）；通过 → 200 `{ output }`。两个 500 码是 `INTERNAL_ERROR`「不暴露内部信息」的登记例外（ADR-0040 §1.4）。
5. 每次调用写一条日志 `games.tool_called`（游戏、工具、耗时、结果；不记入参与出参）。不设超时：同步代码无法中途打断，靠入参上限控制最坏耗时；单用户本机，阻塞的代价是 api 暂时不响应，日志里的耗时可查（触发条件见 roadmap 待议「工具超时与隔离执行」）。
6. 入参、出参的 JSON Schema 在装配后生成一次（注册表已冻结），G10 不逐次重算。

**测试**：调用语义（入参解析 → `run` → 出参解析）只在 SDK 的 `invokeTool` 一处实现，G11 与测试共用。`@erp4/sdk/testing` 提供 `describeToolContract(game)`：对每个工具的每个 `examples` 入参经 `invokeTool` 执行，跑通、结果合 `output`、同入参再跑一次结果相同。游戏在 `test/unit/tool-contract.test.ts` 调用它（增删工具不改这个文件）；工具专属的行为测试（如与算法函数口径一致、入参错误指到具体行）写在 `test/unit/tools/<工具>.test.ts`，拔工具时连同删除；平台不写「检查某个游戏有工具测试」的特例。

**MCP 映射**（`erp4 mcp`，官方 `@modelcontextprotocol/sdk` 低层 `Server` + stdio，ADR-0004）：

| MCP | 来自 |
| --- | --- |
| `name` | `<游戏 id>_<工具名>`（`pixel-bus_picture_readings`） |
| `title` | `<游戏标题>·<工具标题>` |
| `description` | G10 原样 |
| `annotations` | 固定 `readOnlyHint: true`、`idempotentHint: true`、`openWorldHint: false`（工具只算不存、确定、不访问外部） |
| `inputSchema`、`outputSchema` | G10 的 `input_schema`、`output_schema` 原样透传（JSON Schema 2020-12，MCP 默认方言） |
| 成功 | `structuredContent` = `output`，同时给一个 text 块放 `output` 的 JSON（MCP 规范的向后兼容要求） |
| 422 / 500 problem | `isError: true` 的结果，text 为 problem 的 `title`、`detail` 与 `errors[]`（指针去掉 `/input` 前缀：模型给的 arguments 本身就是 input）——执行错误交给模型自行改正（MCP 规范：输入校验错误也属执行错误） |
| 名字拆不开、404（游戏或工具不存在） | JSON-RPC 错误 `-32602`（MCP 规范：未知工具是协议错误） |
| api 不可达 | JSON-RPC 错误 `-32603` |

- 不声明 `listChanged`：每次 `tools/list` 都现取；客户端何时重新列出由客户端决定（见上表「MCP」行）。
- 对外名长度上限 50 假定 MCP 服务器名是 `erp4`（Claude Code 显示为 `mcp__erp4__<名>`，常见上限 64）；改服务器名要同步改上限。
- stdout 只写协议消息，日志一律写 stderr；stdin 关闭即退出。
- 只暴露工具，不把其他接口包成 MCP 工具（agent 要别的能力用 `erp4 api`）。

### 9. 登记表：工艺与尺子

**诉求**（用户 2026-12-06）：「注册某种类型的策略,这种策略可能有很多种,但是输入和交付物,格式可能是类似的,就像 job,注册工具一样」「我希望登记表有规范,游戏业务来复用这个范式」「我要的策略很简单就是注册一个策略,内部写自己的逻辑,不同策略互相独立,公共方法可以抽象成工具」「工具分 2 种,注册工具和非注册工具,注册工具可以被外部调用 mcp,agent……非注册工具就是普通函数」「游戏模块可以用登记表来实现自己的策略和评估尺子」「我不想重新设计一套工作流」。术语按用户裁定（2026-12-06「同意」）：登记的做法叫**工艺**，登记的量法叫**尺子**，工艺里的一小步叫**工序**；「策略」退回普通用法，不指登记项（ADR-0035 §4）。

**为什么要登记表**：游戏是内容生产线，好坏只能靠量，调优像训练——几种做法并存 → 尺子量读数 → 比较 → 留下赢的，再放进新的做法。登记表是这个循环的底座：① 同一位置的几种工艺同时存在、按名选用，加一种不改骨架；② 产物记下用的是哪种工艺、哪个版本，可追溯、可分组比较；③ 尺子也登记，读数带「尺子@版本」，换了尺子的读数不与旧读数混比。

**登记表是什么**：游戏声明里与 `jobs`、`tools` 并列的一栏 `registries`。它是「游戏声明」这一种扩展机制（ADR-0013 §5）里的一栏：平台只校验、列出，**选用由游戏的 Job 骨架按名进行**，平台不调度、不编排。登记表不对外暴露，不进接口清单（ADR-0040）。

```text
defineGame
├─ products   产品
├─ jobs       Job 类型（defineJob）
├─ tools      工具（defineTool）：普通函数的对外入口（§8）
└─ registries 登记表（defineRegistry）
     ├─ 工艺表 <名>_craft：按名选用、互相比较的完整做法，自己写逻辑
     └─ 尺子表 <名>_ruler：读数要带「名字@版本」的量法
                │ 都调用
                ▼
     普通函数（不登记）：工序（工艺里的一小步）与其余公共方法；要给外部用时另注册成工具
```

#### 9.1 结构与身份（平台固定，所有游戏一样）

- **只有一种机制**：表 → 项。一张表 = 骨架里的一个位置、一份合同；项 = 这个位置上的一个工艺或一把尺子，是一个**可直接调用的函数**。不支持表里套表、项引用项、子类别；没有「数据项」，不用数据拼装做法（那是自造工作流）。
- **两种用途，靠 `kind` 后缀区分**：`kind` 以 `_craft`（工艺）或 `_ruler`（尺子）结尾，造表时检查。两种用途机制相同，区别只在准入门槛（§10）。
- **身份** = `游戏/kind/key@版本`，如 `pixel-bus/pick_craft/profile@1`。游戏是命名空间，`kind` 是表，`key` 是项，版本是项的字段。
- **唯一性**：`kind` 游戏内唯一，`key` 表内唯一；不同表的 `key` 可以同名。
- **记法**：报告、日志与测试名里写文本身份 `kind/key@版本`（不许只写 `key`），跨游戏的场合加游戏前缀；`@` 只用于版本。**属性**不用文本身份：用「ENUM 的 key + INTEGER 的版本」两个字段（如 `pick_craft` + `pick_craft_version`），工作台按中文名显示与筛选。身份只认代码本身：可调参数另记成「生效配置」，按种子跑出的变体另记种子，都不进身份。
- **命名**：`kind`、`key` 为 snake_case，各 ≤ 40 字符。
- **版本**：正整数，从 1 起；同输入同种子可能给出不同输出即 +1（含随机数消耗顺序、判定口径、默认参数），只改性能不加。工艺的版本覆盖它调用的工序：工序的行为变了，工序自己的身份常量与用到它的工艺一律 +1（游戏的黄金或特征测试守住）；尺子的版本同样覆盖只经 `meta` 使用它的路径（如出关快测读难度尺子的玩家参数）。合同改了，受影响的项一律 +1；表不记版本（未发布，不留兼容层）。
- **顺序与默认**：登记顺序有意义（列表展示与平局按它）；登记表不管默认，默认写在 Job 参数上，**默认列表显式写出**（新项登记后先点名试用，§10 ③）。表提供 `choice()`（Job 参数的带中文名选项）与 `enumValues()`（属性 ENUM 的 `enum_values`）。
- **删除**：项可以删，旧记录保留身份文本，展示时不要求能找回实现；只有凭证据重放要求实现还在，找不到明确报错。改名等于删除再新增（未发布，不维护别名）。
- **不跨游戏**：没有跨游戏的登记表；多个游戏要用的通用算法放进 SDK 当普通函数，各游戏在自己的表里各登记一项。

#### 9.2 合同、定义与调用

```ts
// 合同：一份合同对应一张表（`kind` 写在合同里）
export const PickCraftContract = registryContract({
  kind: "pick_craft",
  input: PickInput, output: PickOutput,                  // zod
  invariants: (input, output) => [/* 英文条目："picked repeats a candidate" … */],
  examples: [/* 几份输入 */],                            // 可选 `meta`（项必须声明的纯数据）、`context`（项的第二个参数）
});

// 项：自己写逻辑，调普通函数；define 当场校验字段并包好调用语义，返回可调用的项
export const profile = PickCraftContract.define(
  { key: "profile", version: 1, title: "准入 → 损失小 → 保真分高 → 序号小" },
  ({ candidates, count }) => ({ picked: rank(candidates).slice(0, count) }),
);

// 造表、取用、身份
export const PICK_CRAFTS = defineRegistry({ title: "挑选规则", contract: PickCraftContract, entries: [profile, admitted] });
PICK_CRAFTS.get("profile")(input);           // 执行 → 交付按合同解析 → 约束
PICK_CRAFTS.ref("profile");                  // "pick_craft/profile@1"
PICK_CRAFTS.ref("profile", 1);               // 记录过的版本（不查是否仍登记）
```

- **只有一条调用路径**：`define` 返回的项就是带校验的函数（身份 `kind/key@版本` 在合同与字段里已齐），直接调用与按名取出后调用走同一个入口；`define` 之外不存在未包装的实现。
- **项 = 函数 + 四个只读字段**：`key`、`version`、`title`、`meta`。附加数据一律放在 `meta` 命名空间下（同 pluggy 只在函数上挂一个带命名空间的属性），不平铺到函数上，避开函数自带的 `name`、`length` 与原型方法。项冻结；`{...项}` 会丢掉可调用性，调用方不展开项。
- **`meta` 只放纯数据**：造表时按合同的 `meta` schema 解析，并拒收任何函数值（深查）。热路径直接读 `meta`；需要的工厂与判断写成普通函数、收 `meta` 的数据（不把方法挂在项上——那是数据模板从后门回来）。
- **定义时校验项、造表时校验表**（同 pluggy `register` 先全量校验再写入）：`define` 查 `key`、`version`、`title`、命名与 `meta`（一项的问题一次报全）；`defineRegistry` 查 `kind`（snake_case，以 `_craft` / `_ruler` 结尾）、表内唯一、项都出自这份合同。消息英文带 `kind` 与 `key`；表构造后冻结，带平台标记（symbol），装配时据此认出是工厂造的表。
- **每次调用都校验交付**（只有一处实现，同 §8 `invokeTool`）：执行 → 交付按 `output` 解析 → `invariants`。**不设关闭开关**（测试与生产行为分叉，生产里会静默产出坏数据）。实测（2026-12-06，38×52 网格上的工艺调用 300 次）：交付解析约 8 µs、约束约 23 µs，开销约 4%。入参由骨架构造，不逐次解析（合同测试对示例解析）；内部类型字段（位图、随机数流）由骨架构造、写成 `z.custom`。
- **失败分阶段、不可重试**：项自身抛错、交付不合格式、违反约束，分别是 `RegistryContractError` 的 `stage`：`FAILED` / `OUTPUT_INVALID` / `INVARIANT_VIOLATED`，带身份与条目。项抛出的游戏业务错误（`GameFailure`）原样抛出。`RegistryContractError` 是程序缺陷：引擎的 `isProgramError` 认它 → `JOB_EXECUTION_ERROR`（不可重试，`detail` 为「身份 阶段：条目」，ADR-0014 §5）。
- **上下文由骨架造**：项收第二个参数当且仅当合同声明了 `context`，类型就是它的返回类型（SDK 不认识游戏的随机数、评估函数等类型）；生产里由骨架按路径推出种子造出同类型的上下文，合同的 `context(seed)` 只给合同测试用。项不得用 `Math.random`、`Date.now`（同 ADR-0028）。
- **工艺不按名取尺子**：工艺需要量的时候（如回环要量画面），由骨架把量法经上下文传进去；工艺不自己 `get` 尺子表，工艺版本与尺子版本各自独立。
- **工序的约束由公共函数核对**：工序是普通函数，不经登记表的逐次校验；每一步都要守的约束（如不改尺寸与空格）由工艺共用的公共函数在每步后调用一个核对函数检查，违反即抛 `RegistryContractError`（带工艺身份与工序名）。工艺合同的 `invariants` 只管交付本身。
- **schema 用 zod 4**（SDK 已因 `defineTool` 依赖 zod，一种口径）。

#### 9.3 装配校验与合同测试

- **装配校验**（§3 之外追加，一次报全；项与表的检查已在定义与造表时做过）：`registries` 里每一项都是工厂造的表；`kind` 游戏内唯一。
- **合同测试**：`@erp4/sdk/testing` 的 `describeRegistryContract(game)`，对每张表的每一项 × 每份示例 × 两个种子（合同没有 `context` 时每份示例跑两次）执行：交付合格式、不违反约束、同输入同种子两次结果深度相等。示例要小（如最少的回环步数与局数），守 unit 单例上限。游戏一个 `test/unit/registry-contract.test.ts`，增删项与表都不改它；项自己的行为测试另写，删项时连同删除。
- **不另存注册树快照**：版本变化由游戏的黄金或特征测试按身份 → 版本守住。
- **普通函数单独导出**：调研、测试与临时代码直接调用工序与公共函数，不必经过登记表。

#### 9.4 迁移与历史

- 2026-12-06 首版两个模板（数据、策略）与 `refs`，pixel-bus 十张表迁入；同日按 §10 门槛复审留四张；同日按用户的「工艺 / 尺子 / 工序」模型改为本节的单一机制（删数据模板、`refs`、`run` / `apply`）。
- pixel-bus 现有两张表：挑选规则 `pick_craft`（`profile` / `admitted`）与难度尺子（项 = 精测读数；`meta` 只放玩家参数、难度区间、按尺寸的局数计划等纯数据，造玩家策略的工厂是普通函数；worker 线程按名字在线程内取项）。共用代码（规格检查与解析）不收整张表按名查，收骨架取出的项；画面模型维持常量（只有一种量法，不过 §10 ②）。

**两端共用的项**：游戏的 `src/shared` 两端都用、不得引用 SDK（ADR-0028），所以表一律在 `src/server`（或 `module.ts`）声明，项调用的普通函数与类型可以留在 `src/shared`；共用算法不按名查表，由骨架按名取出后把项（或项的 `meta` 数据）传进去。

### 10. 注册方式与演进

**平台提供的注册**（都在游戏声明里）：

| 注册 | 管什么 | 谁调用 | 平台做什么 |
| --- | --- | --- | --- |
| Job（`jobs`） | 生产流程：排队、检查点、续跑、计费、子 Job、落件与报告 | 平台调度 | 校验、调度、执行 |
| 工具（`tools`） | 普通函数的对外入口：同步纯函数（§8） | 工作台、CLI、agent | 校验、列出、转发调用 |
| 登记表（`registries`） | 工艺与尺子（§9） | 游戏的 Job 骨架 | 校验、列出；不调度 |

一句话分清：**工艺做东西，尺子量东西，工序是工艺里的一小步（普通函数），工具对外开门，Job 跑完整流程。** 普通函数可以注册成工具，也可以不注册；工艺与尺子调普通函数，不调工具（依赖规则 `game-tools-leaf`）。一个算法的内部身份最多一个（工艺或尺子，二选一；挑选规则用尺子的读数做决定，是工艺），对外身份（工具）可叠加。

**默认是普通函数**（用户 2026-12-06：「不能让所有函数都注册成为工具,一定有一个演进机制,不然最后成为维护这 3 个注册了」）。注册解决「按名选用、对外调用、平台调度」，不是去重：**重复代码的解法是抽成共用函数**（工序就是这样的共用函数）。

**登记的准入门槛**（用户 2026-12-06：「我设计登记的意义是让项目更好维护,如果什么都要登记,就失去维护的意义了……登记是需要有准入门槛的」）。登记独有的收益只有两样：同一位置的几种实现同时存在、可以比较；选哪一种由骨架或规格按名决定、不改代码。只为「记下用的是哪种做法」不必登记，写一个身份常量就够（同 `SKELETON_VERSION`）。所以登记要过门槛：

| 准入（满足任一条，证据在代码或已提交的文档里能查到） | 例 |
| --- | --- |
| ① **竞争**（工艺）：默认配置下一次运行就执行 ≥ 2 项（互相比或逐项试），产物记下用的是哪一项 | 同一次出图里并行比较几种加工做法 |
| ② **尺子**：项的名字决定存下来的读数能不能互比，且由规格按名选用（只有一项也登记） | 难度尺子 |
| ③ **对比**：每个非默认项都有一条未过期的 roadmap 待议对比条目（配置名、判据、截止里程碑） | 试用期的新工艺 |

- **不算理由**：有参数可选（加一个参数就成立，是循环论证）；「以后可能有别的做法」；「留作备用、留作对照」；只在测试或本地调研里点名。
- **不满足就是普通函数或常量**：身份 `kind/key@版本` 照样写进生效配置、报告与黄金键；属于骨架的并入骨架，由骨架版本覆盖。
- **项也要门槛**：每一项都要被默认配置、骨架的逐项尝试或 ③ 的条目引用到；没人引用即删。
- **加一个工艺**：登记（不进默认列表）→ 用 Job 参数点名、与默认同种子对比，roadmap 记 ③ 条目 → 赢了加进默认列表（更新黄金或特征摘要），没赢即删。
- **升级与降级**：满足条件马上升级（把现行做法登记为第一项，再登记新的；新的表在游戏 ADR 里写明满足哪一条）。降级在里程碑收口时判断：条件不再成立就降回普通函数或常量。Job 参数、属性、报告、黄金测试是降级要改的地方，算成本，不能用来否决降级（未发布，开发库可清）。与用户裁定冲突的升降，先请用户改裁定。

**其他注册的升级**：

| 从 → 到 | 条件 | 不算条件 |
| --- | --- | --- |
| 普通函数 → 工具 | 人或 agent 要在管线之外直接调用：已经为它写过离线脚本，或用户提出调用需求 | 「可能有用」；只是想测它（测试直接调函数） |
| 函数或工具 → Job | 要排队、花钱、留记录、读写平台数据，或耗时超出工具的约 1 秒上限 | — |

工具一个里程碑内没有调用（日志 `games.tool_called` 可查）即删除（§8「一键插拔」）。

**何时判断**：写代码时只问「它现在过门槛吗」，不过就写普通函数；登记表的降级与删项在里程碑收口时统一判断，结论写进交付说明。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 动态加载游戏 | 单人内部工具收益小，装配与测试变复杂 |
| 登记表由各游戏自建（现状） | 每个游戏各写一份登记表与合格测试，输入、交付只靠接口约定，约束校验分散；机制与业务无关，放 SDK 一份 |
| 每个工艺各声明自己的 schema（像工具） | 同一张表的工艺共用一份输入、交付才可替换、可比较；逐个声明等于没有类型 |
| 工艺注册成工具 | 工艺在热循环里被调用、用内部类型（随机数流、位图），不是对外的 JSON 函数。需要外部调用时把底下的普通函数另包成工具 |
| 登记表不进 `defineGame`、游戏自己检查 | 唯一性、命名与注册树要靠每个游戏自觉，换游戏就丢；进游戏声明由平台装配时统一校验，平台仍不调度 |
| 保留数据模板（项是数据对象、工厂或多方法对象）与 `refs` 跨表引用 | 用数据拼装做法（方案 = 一串策略名）等于自造工作流，把一小步与完整做法混成同一层，用户明确反对；比较器、工厂这类热路径小判断写普通函数，收尺子 `meta` 的纯数据 |
| 项上暴露 `run` / `apply` 两个名字 | 读起来像要执行一个任务（联想 Job）；项本身就是函数，直接调用 |
| 加 `role` 字段区分工艺与尺子 | 两种用途机制相同，只有准入门槛不同；`kind` 后缀已让用途在每个引用处可见，再加字段是同一信息写两处 |
| 登记项叫「策略」 | 仓库里「策略」有大量普通用法（发布时长、重试、玩家策略），登记项同名时一句话分不清；「工艺 / 尺子 / 工序」是一套没被占用、自成配对的词（ADR-0035 §4） |
| 尺子单设一个模板 | 尺子与工艺都是「输入 → 交付」的函数，合同、校验、身份完全一样；只靠 `kind` 后缀与 §10 ② 区分 |
| 表数、每表项数设上限 | 数量不是要害，膨胀由 §10 的准入门槛与项级引用规则管住；表数沿用游戏声明各栏共用的上限 |
| 可替换的节点一律登记（或「有参数可选、要记版本」即登记） | 2026-12-06 实测：pixel-bus 十张表里六张不过 §10 门槛（只有一项、备用项只在测试里点名），名字、版本、参数面与间接调用全是成本；只为可追溯，身份常量就够 |
| 装配校验加「每张表至少两项」门禁 | 尺子表（单项也登记）要另加豁免标记，门禁与例外一起维护；门槛的其余两条（选择在哪发生、项有没有引用）机器判断不了，仍靠收口评审，单加一条门禁收益小 |
| 存注册树快照 | 与游戏黄金输出测试按身份 → 版本的期望重复，加一次版本要改两处 |
| 属性也用文本身份 `kind/key@版本` | 属性的 ENUM 带中文名、可筛选，版本是单独的整数字段；改成文本会失去筛选与中文显示 |
| 登记表多层（表里套表、子类别）或尺子继承工具 | 每加一类都要争论挂在哪；一个算法同时要两种身份时出现菱形继承；固定两层 + 字段分组 + 组合（工具可叠加）足够，同 Kubernetes 的 Kind + name、Backstage 的 kind + `spec.type` |
| key 全游戏唯一 | 表多了以后 `base`、`loss` 这类名字互撞、前缀越来越长；引用一律带 `kind`，表内唯一就不会认错 |
| 登记表与 `defineModule`、`defineGame` 平级 | 成为第三种扩展机制（ADR-0013 §5）；登记表装的是游戏的业务，放在游戏声明下，游戏就是命名空间 |
| schema 用 Standard Schema 接口、不绑 zod | SDK 已依赖 zod（`defineTool`），两种口径增加认知成本；内部类型字段两者都只能写成自定义校验 |
| 交付校验设「生产关闭、测试打开」的开关 | 测试与生产行为分叉，生产里违反约束时静默产出坏数据（与「失败显式」冲突）；成熟库（MCP SDK）也每次校验、无开关 |
| 只校验格式、失败折叠成一种错误（MCP SDK 高层把三种失败都转成 `isError`） | 排查时分不清是项抛错、格式不对还是违反约束；分阶段给出 |
| 交付只做类型推断、不校验（Vercel AI SDK `tool()` 的 `outputSchema`） | 新工艺违反约束会混进候选，到准入或出关才暴露 |
| 一切可复用的代码都注册 | 注册有维护成本（登记表、合同测试、版本）；去重用共用函数，注册只给有按名选用、对外调用、调度需求的代码（§10） |
| 工具自己解析 id（入参写件 id，工具读库） | 工具不再纯：要事务、权限、IO，单元测试与游戏内直接调用都变重；「读平台数据」已有读接口与 Job，再实现一份会不一致（用户「按建议」） |
| 每个工具一个 HTTP 端点 / 一个 CLI 命令 / 静态生成 MCP 工具 | 删一个工具要连带改 OpenAPI、api-types、CLI 与 MCP，做不到一键插拔；FastMCP `from_openapi` 一类在启动时按 OpenAPI 静态生成，同样要跟着重建 |
| 工具做成 Job 类型 | 要入队、写库、轮询，量一下读数也要等；Job 适合耗时与留记录，工具是即时计算 |
| 工具在 compute 线程池执行 | 线程池在 worker 进程、任务按文件路径加载（ADR-0015 §8），工具要多写一个任务文件；即时计算在 api 进程内执行即可，耗时长的改写成 Job |
| MCP 端点做在 api 里（Streamable HTTP） | api 只监听本机且校验 `Host`、写请求要 `X-Client`（ADR-0039），再开一种传输要多一套会话与安全规则；CLI 的 stdio 服务器只经 HTTP，与「CLI 只经 HTTP」一致 |
| MCP 用高层 `McpServer.registerTool` | 只收 zod schema，透传不了 G10 的 JSON Schema；而且把未知工具也转成 `isError`，与规范的协议错误不一致 |
| 游戏直接用平台服务 | 游戏会碰到数据库，平台无法保证确定性与冻结 |
| 每个游戏自写子 Job 夹具 | 每个游戏各维护一份与引擎的差异（任务映射、属性检查已出现第二份实现）；SDK 一份夹具加对照表与对照测试 |
| 接入测试走 integration（真实引擎 + 数据库） | 每个用例秒级起步、要 Docker；可跑与确定性在进程内就能发现，真实引擎由 harness 覆盖 |
| 引擎解析后逐层比对「不丢字段」 | 防的事没发生过：游戏 schema 全是 strict，P2 的字段是游戏代码自己投影丢的；装配校验 strict 即可 |
| 夹具直接复用 DBOS 或真实引擎（类似 Temporal `TestWorkflowEnvironment`） | 需要数据库与引擎进程，单元测试做不到毫秒到秒级；真实引擎的覆盖由 harness 与对照测试承担 |

## 后果

- 新游戏 = 复制模板、写声明与算法，不改平台。
- Job schema 的严格性由装配校验保证，不靠约定。
- 游戏的算法可以声明成工具，经 HTTP、CLI、MCP 直接调用，不再为调研另写离线脚本；增删工具只动游戏里的一个文件和一行。
- 游戏单元测试经一份 SDK 夹具接近引擎行为，差异有表可查、有对照测试；接入测试保证每个 Job 类型可跑、确定。

## 依据

- §9：pluggy `src/pluggy/_manager.py`（`register` 先全量校验再写入、`_verify_hook` 核对实现与签名、失败抛带插件名的 `PluginValidationError`）与 `_decorators.py`（元数据只挂一个带命名空间的属性 `<project>_impl`）；importlib.metadata entry points（`load()` 交回原始对象、不校验）；`@modelcontextprotocol/sdk` `dist/esm/server/mcp.js`（CallTool：入参校验 → 执行 → 出参校验，每次调用都做）；Vercel AI SDK `tool()` 文档（`outputSchema` 只用于类型推断）；Standard Schema 规范 `packages/spec/src/index.ts`（`~standard.validate` 同步或异步返回）；Go `database/sql` 的 driver 一致性测试做法（一套用例跑所有实现）。

- MCP 规范 2025-11-25「Tools」（名字字符、`structuredContent` 与 text 并给、协议错误与执行错误之分）；`@modelcontextprotocol/sdk` 1.32.2 `src/server/mcp.ts`（高层 `registerTool` 的 zod 限制与错误转换）。
- 需求基线 §5；ERP3 `packages/sdk/index.ts`、`docs/guides/new-game.md`、ADR-0020。
