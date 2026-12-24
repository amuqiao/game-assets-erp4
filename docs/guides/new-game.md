# 新增游戏

细节层：步骤与检查清单。规则与理由以 [ADR-0027](../adr/0027-game-sdk.md)（游戏 SDK）、[ADR-0028](../adr/0028-shared-rules-determinism.md)（两端共用规则与确定性）、[ADR-0023](../adr/0023-products-attributes-grades.md)（产品与属性）、[ADR-0030](../adr/0030-first-games.md)（首批游戏）为准。模板是 `games/example`；按真实规则完整接入的范例是 `games/pixel-bus`（设计见其 [`docs/`](../../games/pixel-bus/docs/README.md)）。

## 步骤

1. **建包**：`pnpm erp4 dev new-game <游戏>` 复制 `games/example` 并改名（包名、id、错误前缀，Job 类型改到游戏 id 的命名空间，如 `space_cats.notes_write`，ADR-0038 §3），再按打印的步骤接入 host（`pnpm install`、`apps/server/package.json` 加 `"@erp4/game-<游戏>": "workspace:*"`、`host/index.ts` 加入 `GAMES`）。Job 类型名全 host 唯一，自己新加的类型也写在 `<游戏 id 的 snake>.*` 下（如 `pixel_bus.level_make`）。骨架带着 example 的说明 `README.md`、便签、合集、画作、示例工具 `tally` 及其测试，写真实声明时整体换掉，`README.md` 按实际内容改写；手建时 `games/<游戏>/`，包名 `@erp4/game-<游戏>`，只依赖 `@erp4/sdk`，`exports` 只开 `./module`（参照 `games/example/package.json`）。
2. **目录**：

   | 位置 | 内容 | 限制 |
   | --- | --- | --- |
   | `module.ts` | `defineGame`：`id`、`title`、产品、Job、错误码（错误码前缀与 Job 命名空间由 id 推出） | 只引用 `@erp4/sdk` 与本游戏代码 |
   | `src/shared/` | 两端共用的规则与算法 | 纯、确定：不用 `node:*`、`Math.random`、`Date.now` 等（Biome 与 tsconfig 拦截） |
   | `src/server/` | 只在服务端跑的步骤 | 碰不到数据库，经 `ctx` 用平台能力 |
   | `player/` | 试玩器（浏览器） | 只引用 `src/shared`、`@erp4/sdk/play`、`@erp4/api-types`（只许 `import type`） |

3. **先写游戏内 ADR**（规则、难度与档位、算法、编排这类要讲理由的决定）：放 `games/<游戏>/docs/adr/`，编号游戏内独立、标题带游戏简称前缀（如 `B2-0007`），`docs/README.md` 做索引（ADR-0002 §1）。平台能力不够时只在游戏内 ADR 列缺口与补法，平台改动另走平台 ADR 与改动门槛（见 [Pixel Bus 的平台缺口](../../games/pixel-bus/docs/adr/0015-platform-gaps.md)）。同一决策更新原文，裁定与研究按[资料维护指南](maintenance.md)归位。
4. **声明**：产品（属性 `type`、约束、`key`、`title_attribute`、列表默认显示的 `summary_attributes`、`appearance` 只取平台枚举）、Job（`params` / `result` 用 zod，件、档位、证据引用用 SDK 的 `itemRef` / `gradeRef` / `evidenceRef`，schema 里带 `x-ref`）、错误码（统一前缀）。游戏的中文词写在声明里（ADR-0011 §1），平台枚举的中文不在游戏里。参数都要有中文标题（`.meta({ title: "…" })`），枚举用 `choice({ CALM: "平静", BRIGHT: "明快" })` 而不是 `z.enum`，装配校验拦下缺标题的参数与没有中文的枚举值。
5. **队列与线程池**：调用 `ctx.compute` 的 CPU 叶子声明 `queue: "jobs.compute"`（`queue` 只能取 SDK 的 `GAME_QUEUES`），它的并发等于线程数，等线程的时间不计入截止；编排根与普通叶子不写 `queue`，按执行形态取默认队列（ADR-0015 §3、ADR-0027 §2）。编排里把波次、候选这类动态步骤表达成子 Job（子类型设 `visibility: INTERNAL`，列进根的 `child_types`），根只用固定步骤键，时间线才有中文标题。
6. **装配**：在 `apps/server/host/index.ts` 的 `GAMES` 里加入；启动时装配校验一次列出全部问题（重名、缺类型、错误码无前缀、保留参数撞名、Job 参数与结果里的对象不是 strict——每个对象写 `z.strictObject`，未知字段拒绝，`z.record` 除外，ADR-0027 §7）。
7. **合同**：`pnpm contract:export`；注册数据经 G1–G3 等接口自动出现在工作台「游戏接入」，前端不改代码。
8. **试玩器**（有的话）：`player/vite.config.ts` 存在即被 `pnpm players:build` 自动发现，构建到 `games/<游戏>/dist/player/`（ADR-0029）。游戏 `package.json` 的 `typecheck` 脚本要列出**全部** tsconfig（游戏根、`src/shared`、`player`，以及试玩器测试若有单独的 DOM tsconfig，如 pixel-bus 的 `test/unit/player/tsconfig.json`）：根 `pnpm typecheck` 只跑各包的这个脚本，漏列的 tsconfig 不会被检查。
9. **测试**（交付清单见 ADR-0027 §6）：
   - **单元测试**：算法与 Job 步骤写 unit（`games/<游戏>/test/unit`），Job 经 `@erp4/sdk/testing` 的 `runJob(game, type, params, options)` 跑，不自写子 Job 夹具、任务函数映射与属性检查。夹具与引擎同形：参数解析两次并经 jsonb 重排键序，编排步骤与 `compute` 的结果须是纯 JSON，`compute` 按 `task.file` 动态导入、按 `transfer` 让缓冲失效，子类型须在 `child_types` 里，同游戏的 PLAIN / COMPOSITE 子 Job 递归真实执行，必需子 Job 失败抛 `JOB_CHILD_FAILED`。平台类型（`images.generate`、`texts.generate`）与 PRODUCTION 子 Job 由用例按类型给替身（`options.stubs`，结果与证据字节），缺替身即失败；要模拟子 Job 的不命中或失败，用 `options.overrides` 按调用键改写它的结果或让它失败。没有改写子 Job 参数的口子，要控制耗时就用 Job 自己的公开参数（如 pixel-bus `level_make` 的 `config.stop`）。夹具不模拟截止时间、关树与取消、叶子自动重试、`JOB_CHILD_MISMATCH`、批量选交、建件与排序，这些由引擎与平台模块自己的测试和 harness 覆盖；对照表见 ADR-0027 §7，夹具与真实引擎的一致性由 `apps/server/test/integration/example-game.test.ts` 的对照用例守住。
   - **Job 接入测试**（必备）：`test/unit/job-contract.test.ts` 调 `describeJobContract(game, cases)`，用例给参数、输入件、种子与平台子类型替身（照抄 `games/example/test/unit/job-contract.test.ts`，脚手架已带）。SDK 生成的断言：每个 PLAIN / COMPOSITE / PRODUCTION 用例经 `runJob` 跑通且产出件的属性合产品声明（与 items 入库用同一个 `checkAttributes`）；同参数、同输入、同种子再跑一次，产出（件属性、原件与报告字节、结果）逐字节相同；BATCH 类型只跑纯 `plan(params)`，每条参数经条目类型的生产参数解析通过并抽第 1 条经 `runJob` 跑；游戏声明的每个 Job 类型都要有负责的用例。内部子类型可在父用例的 `coversChildren` 列出，运行时逐个核对实际执行记录（平台类型不计）。用例用小参数（最小尺寸、最少候选），守 unit 单例 5 秒上限（ADR-0037 §1，不放宽超时）。
   - **性能门槛**（有耗时目标时必须）：写 perf 层（`games/<游戏>/test/perf`），门槛数值写在游戏 ADR；perf 单列，不进 `verify:full`，用 `pnpm perf` 运行（需 Docker、串行，写 `var/verify/perf-*.json` 证明，ADR-0037 §3）；用例打印实测值（p50、p95），交付说明引用。快层（unit）不许按用例放宽超时（Biome 插件拦截），要跑 vite build 的试玩器体积测试放 `test/integration/`（ADR-0037 §1）。
   - **harness 与 e2e**：完整产件、批量、册与导出写 integration harness（`apps/server/test/integration/<游戏>-*.test.ts`，有产件、册、导出时必须），主链路 e2e 写 `apps/server/test/e2e/<游戏>.test.ts`（可选，[测试规范](testing.md)）。要多色画作时用假供应商的 `fake-multi` 模型（颜色数读提示词里的「N colors」），`fake-flat` 只有三色（ADR-0019 §2）。
10. **工具**（可选，ADR-0027 §8；模板带示例工具 `tally` 与工具接入测试）：要「量一下、算一下」的算法（尺子、读数、校验）声明成工具，不另写离线脚本。划分：同步、纯值、约 1 秒内、要给 CLI 或 agent 调用的做成工具；性能对比、批量实验留作游戏 `package.json` 里的游戏专属脚本；一次性调研脚本只放本地 `docs/research`，不进项目（ADR-0027 §6）。一个工具一个文件 `src/server/tools/<name>.ts`，用 `defineTool({ name, title, description, input, output, run, examples })` 把已有算法函数包一层：`name` 与入参出参字段 snake_case，`input` / `output` 用 `z.strictObject` 且不含引用（工具只收纯值，调用方先取内容），入参写全算法的前置条件（调用方的错误得 422 而不是 500）并设尺寸上限（工具在 api 进程里同步执行、没有超时，最坏约 1 秒内；更慢的写成 Job），`description` 写清读数怎么解读（agent 靠它用对）。`src/server/tools/index.ts` 导出 `TOOLS`，`module.ts` 写 `tools: TOOLS`；`test/unit/tool-contract.test.ts` 只需 `describeToolContract(game)`，用例就是各工具的 `examples`；工具专属的行为测试写在 `test/unit/tools/<工具>.test.ts`。游戏自己的代码调用算法函数、不引用 `tools/`（依赖规则 `game-tools-leaf`），所以删一个工具只删它的文件（与专属测试）和 `TOOLS` 里一行。调用：`pnpm erp4 api callTool --param game_id=<游戏> --param tool_name=<工具> --body '{"input":{...}}'`，agent 经 `erp4 mcp`（仓库 `.mcp.json` 已登记，工具名 `<游戏>_<工具>`）。增删工具后 `./run.sh up`。
11. **登记表**（可选，ADR-0027 §9–§10）：放游戏的**工艺**（可按名选用、互相比较的做法）与**尺子**（读数要带「尺子@版本」的量法）。先过 §10 准入门槛（工艺：默认配置一次运行就执行 ≥ 2 项；尺子：项名决定持久读数能否互比、由规格按名选用；或非默认项都有在期的 roadmap 对比条目），不过的写普通函数或常量，身份照样写进报告。写法：`registryContract({ kind, meta?, input, output, invariants?, context?, examples })` 声明合同（一份合同一张表，`kind` 以 `_craft` 或 `_ruler` 结尾），`合同.define({ key, version, title, meta }, fn)` 定义项（自己写逻辑，调普通函数；`meta` 只放纯数据；返回的项就是带校验的函数），`defineRegistry({ title, contract, entries })` 造表；`module.ts` 写进 `registries`；骨架 `表.get(key)(输入, 上下文)` 直接调用，每次校验交付。Job 参数用 `表.choice()` 点名，默认列表显式写出（新项先点名试用，赢了再进默认）。加 `test/unit/registry-contract.test.ts`，只需 `describeRegistryContract(game)`。工艺里的一小步（工序）与公共方法写普通函数，不登记。
12. **种子**（可选）：`games/<游戏>/seed.ts`（模板已带）改写成本游戏的开发数据，只用 `@erp4/sdk/seed` 的 HTTP 客户端类型与通用步骤，经 HTTP 提交免费 Job 或 `items:import`，防重键固定、重跑只重放；素材放在游戏目录。在 `apps/cli/package.json` 依赖本游戏包、在 `apps/cli/src/seed.ts` 的清单登记它的 `SEED`，单元测试核对清单与 host 的 `GAMES` 一致（[ADR-0038](../adr/0038-local-run-cli-seeds.md) §4）。开发中要用真实付费生图须用户授权并设预算上限，用完把开发库的生图设置切回假供应商（ADR-0039）。
13. **本机工作台**（可选）：游戏在声明里写 `studios: [{ id, title, description, pages: [{ id, title }] }]`（装配校验 id 格式与唯一），构建脚本放 `games/<游戏>/studios/<id>/build.mjs`，输出到 `apps/web/studios/<游戏 id>/<id>/`；`pnpm studios:build` 按声明构建并生成清单，开发服务只读清单（[ADR-0027](../adr/0027-game-sdk.md) §2）。

## 接入演练

改脚手架（`erp4 dev new-game`）、SDK 公开面、host 装配或 `games/example` 模板后，以及里程碑收口时，跑 `pnpm drill:game`（[命令索引](commands.md)）：它在临时 git worktree 里用脚手架建 `drill-demo`，按脚手架打印的接入步骤（`apps/cli/src/new-game.ts` 的 `integrationSteps`，打印与演练同一份数据）接入 host、合同导出，再跑类型检查、依赖规则、新游戏 unit（含 Job 与工具接入测试）、全部游戏工具的 G10/G11 http 测试（`apps/server/test/http/game-tools.test.ts`，真实装配）与合同测试，无论成败清理 worktree 与分支，日志在 `var/drill-<时间>.log`（ADR-0027 §6）。失败说明「复制模板就能接入」被破坏：先修模板或脚手架，不改演练。

## 检查

平台代码不得出现游戏特例（AGENTS §3 #13）；`pnpm verify` 拦下 `src/shared` 越界、`player/` 引用 `src/server`、游戏引用 `@erp4/sdk` 以外的包。

## 为生产方式提供规格与流程

按 [ADR-0048](../adr/0048-production-flow.md) 使用已有 Job 登记和执行记录。游戏只需维护实际的生产方式与 Job 代码。

1. 在 `defineGame` 登记生产入口。需要横向比较规格时提供 `axis`，让取值与参数枚举共用来源。入口也适合从其他目录查找时，用 `related_product_ids` 指向相关产品，跳转后仍由主产品受理。实际产物只登记在 `product_ids`。见 [Pixel Bus 能力登记](../../games/pixel-bus/module.ts)。
2. 按失败后应从哪里重做来选择执行方式。所有生产 Job 都由 DBOS 执行，图只读这些声明和执行记录。
   - 整次重做即可时选 `LEAF`。图上只有一个业务节点，内部计算可用进度与报告解释。
   - 同一任务需要从中途恢复时选 `ORCHESTRATED`，用 `steps` 登记真实的 `ctx.step` 键和标题。没有子任务时可用空的 `child_types`，见[卡组草拟与定稿](../../games/card-lab/module.ts)。
   - 工序需要单独排队、计费、重试或复用产物时，才为它登记子 Job，在父任务 `child_types` 中声明直接调用的类型。见[分层生成](../../games/pixel-bus/src/server/art/chains/pixel-openai/split.ts)。重复生产同一种任务且符合标准批次行为时用 `BATCH`。
3. 要说明典型输入时，在 Job 旁声明 `examples`。每项 `title` 唯一，`params` 为符合输入 schema 的公开 JSON，禁止放入密钥、用户原件或私有数据。需要解释顺序或汇合时附上 `diagram.edges`，只引用 `step:<步骤键>` 与 `child:<直接子类型>`。边表示这个例子中的先后关系，无需重复节点标题。省略图时展示登记调用关系。简单任务可省略整个 `examples`。
4. 在「新建生产」核对「生产能力」和配置页的「查看编排」。检查单件、批量与子任务切换。命令行用 `pnpm erp4 production plan <游戏> [Job类型] --json`。
5. 在隔离环境验证正常、失败和重试路径。对照「生产记录 → 详情 → 查看执行图」和 `pnpm erp4 job trace <游戏> <job_id> --json`，确保只出现实际调用的子任务，完整步骤在「过程」中可查。

修改游戏 Job 后，先等在途任务结束，再运行 `./run.sh restart api worker` 并刷新页面。修改分支、先后或并发时，同步核对受影响的示例。登记校验能发现悬空引用和环，无法证明图与任意业务代码一致。用模拟供应商测试验证示例，查看新记录的执行图和「过程」核实实际调用。历史任务仍按当次执行记录查询。游戏代码指纹改变后，旧任务可能无法直接重试，需按原参数重新生产。

例如已登记检查点 `prepare` 和子类型 `images.generate` 的任务可以在声明里附上以下字段，参数按该任务的真实输入调整。

```ts
examples: [{
  title: "生成单张原图",
  params: { seed: 7 },
  diagram: { edges: [{ source: "step:prepare", target: "child:images.generate" }] },
}],
```

示例校验见 `packages/sdk/test/unit/job-examples.test.ts`。规格测试见 `packages/sdk/test/unit/production-axis.test.ts` 和 `games/pixel-bus/test/unit/production-capabilities.test.ts`。执行顺序、分支和复用由所属 Job 的执行测试验证。
