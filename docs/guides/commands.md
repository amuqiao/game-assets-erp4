# 命令索引

本文是全部入口命令的**唯一**完整清单（ADR-0038 §5）。新增、改名或删除命令，在同一提交里改本文；`tooling/test/unit/commands-index.test.ts` 逐名比对本文与 `package.json` 的 `scripts`、`run.sh` 的动作、CLI 的命令表（只比名字，不比说明）。其他文档只引用本文，不再各列一份全表。

## 1. 三层分工

| 入口 | 管什么 | 不管什么 |
| --- | --- | --- |
| `./run.sh <动作>` | 本机环境的生命周期：容器、迁移、进程、日志、种子、清库 | 检查与测试（归 `pnpm`）、业务操作（归 CLI） |
| `pnpm <脚本>` | 质量与生成：lint、格式、类型、依赖规则、各层测试、验收、合同导出、试玩器构建、迁移生成 | 起停进程 |
| `pnpm erp4 <命令>`（CLI） | 业务与诊断：经 HTTP 调 api、等 Job、看系统状态、开发命令 | 起停进程、跑测试 |

新增命令先判归哪层（调用方 × 运行时），再登记在下面对应的表里。游戏专属脚本（性能对比、批量实验）写在游戏自己的 `package.json`，用 `pnpm --filter @erp4/game-<游戏> <脚本>` 调用，不登记在这里；同步、纯值、约 1 秒内、要给 CLI 或 agent 调用的算法做成游戏工具（ADR-0027 §8，经 `erp4 api callTool` 与 `erp4 mcp` 调用），一次性调研脚本只放本地 `docs/research`，不进项目。

## 2. `pnpm` 脚本（仓库根 `package.json`）

| 脚本 | 做什么 |
| --- | --- |
| `pnpm local:inventory` | 只读汇总本工作树中 Git 忽略的未跟踪文件，按逻辑大小降序排列。加 `--json` 供工具处理。恢复与清理条件见[维护指南](maintenance.md) |
| `pnpm lint` | Biome 检查 |
| `pnpm format` | Biome 检查并自动修复 |
| `pnpm typecheck` | 根与全部包的类型检查 |
| `pnpm deps` | dependency-cruiser 依赖规则 |
| `pnpm test` | 开发期 watch：unit、http、contract、web |
| `pnpm test:affected` | 只跑受改动影响的测试（unit、http、contract、web），一个改动完成时用 |
| `pnpm verify` | lint + typecheck + deps + contract、unit、http、web 测试 |
| `pnpm verify:full` | 里程碑收口：暂存树上的全量验收（lint、类型、依赖规则、contract、unit、http、web、试玩器构建、integration、e2e、布局检查，需 Docker），不含 perf；先暂存再跑，运行期间不改工作树；写验收证明 `var/verify/full-<树哈希>-<时间>.json` |
| `pnpm perf` | 性能门槛（perf 层，串行、独占机器，需 Docker）；起容器前等 1 分钟负载 ≤ 3（最多 300 秒，超时退出 1）；改动求解器、出关链路、重判时交付前跑；同样写证明 `var/verify/perf-<树哈希>-<时间>.json` |
| `pnpm drill:game` | 游戏接入演练：临时 worktree 里用脚手架建游戏、按接入步骤接入 host、合同导出，再跑类型检查、依赖规则、新游戏 unit（含 Job 与工具接入测试）、工具 G10/G11（http）与合同测试，无论成败清理 worktree 与分支；约一两分钟，不进 `verify:full`；改脚手架、SDK 公开面、host 装配、example 模板时跑；日志 `var/drill-<时间>.log`；基于当前树，有未跟踪文件时先 `git add` |
| `pnpm db:generate` | 由表定义生成迁移 |
| `pnpm db:check` | 检查迁移与表定义一致 |
| `pnpm contract:export` | 导出 OpenAPI 合同与 `@erp4/api-types`，并重生成素材包的 JSON Schema 与示例包（`packages/sdk/schema`、`packages/sdk/examples/asset-pack`） |
| `pnpm players:build` | 构建全部游戏的试玩器（`--watch` 由 PM2 的 `players` 进程使用） |
| `pnpm studios:build` | 按 host 的游戏声明构建各游戏的本机工作台（`games/<游戏>/studios/<id>/build.mjs` → `apps/web/studios/<游戏 id>/<id>/`），生成清单 `apps/web/studios/index.json` 并删除声明之外的目录；额外参数交给每个构建脚本；生成物不入库 |
| `pnpm erp4` | CLI 入口，读 `.env`（见 §4） |

单层或单文件测试没有专门脚本：

```sh
pnpm exec vitest run --project <层> [文件]...   # 层：unit | contract | http | web | integration | perf | e2e
```

`integration`、`perf`、`e2e` 需要 Docker（Testcontainers），其余不需要；`perf` 层应当用 `pnpm perf` 跑（带证明，ADR-0037 §3、§4）。

## 3. `./run.sh`（本机环境）

| 动作 | 做什么 |
| --- | --- |
| `./run.sh up` | 校验 `.env` → 起容器并等健康 → 迁移 → 构建试玩器 → 重启全部进程 → 等就绪（最长 90 秒，超时退出 1 并打印未就绪项的进程日志）→ 打印 status |
| `./run.sh down` | 停止全部进程与容器（数据卷保留） |
| `./run.sh status` | 容器、进程（PM2 状态、本次运行时长、最近退出码）、端口、就绪、访问地址；只查看，总是退出 0 |
| `./run.sh restart` | 重启进程（`api`、`worker`、`web`、`players`，不传则全部）；一律读当前 `.env` |
| `./run.sh logs` | 最近 100 行日志（进程同上，不传则全部） |
| `./run.sh migrate` | 执行数据库迁移 |
| `./run.sh seed` | 写入种子数据（转发到 `pnpm erp4 dev seed`，是「一个动作一个入口」的允许例外） |
| `./run.sh models` | 下载图文匹配模型（`images.match`，约 160 MB）到 `var/models/`；已齐全则跳过，失败可重跑；可传一个 Hugging Face 镜像地址；`up` 不下载（ADR-0019 §16） |
| `./run.sh reset` | 清空开发库与对象存储并重建，需输入 `yes` 确认 |
| `./run.sh help` | 帮助（也可 `-h`、`--help`）；无参数时打印帮助并退出 2 |

## 4. CLI（`pnpm erp4 <命令>`，`apps/cli`）

业务命令经 HTTP 调 api，本地 PNG、音频工序直接处理文件，游戏脚手架处理仓库文件；api 地址取 `ERP4_API_URL`。默认人读输出，`--json` 机读（成功时只把结果 JSON 写到标准输出，失败写标准错误）。`-h` / `--help` 在任何位置都显示该命令的帮助。

| 命令 | 做什么 |
| --- | --- |
| `erp4 openapi` | 打印 api 的 OpenAPI 合同 |
| `erp4 api` | `api <operationId> [--param 名=值]... [--body <JSON 文本\|@文件\|->] [--file 字段=路径[;type=媒体类型]]... [--out <文件>] [--timeout 秒] [--json]`：按合同调任意接口，参数与请求体按合同校验；`--file` 用于 multipart 接口（如导入件 `importItem`）：`--body` 的各字段按顺序成文本部分（导入的 `metadata` 须在文件之前，写成 `{"metadata":{…}}`），`--file` 是文件部分，字段名与必填对照合同，媒体类型按扩展名（png、wav、mp3、ogg、glb、json、txt）或 `;type=` 指明；`--out` 只用于 GET，把响应字节原样写进文件（取件原件：`erp4 api getItemContent --param game_id=<游戏> --param item_id=<件 id> --out <文件>`） |
| `erp4 production plan` | `production plan <游戏> [Job类型] [--json]`  列出生产能力或指定方式的示例参数与连线、原料、检查点和可调用子任务 |
| `erp4 job trace` | `job trace <游戏> <job_id> [--json]`  读取各次尝试的执行关系、完整步骤和直接子任务当前状态。根费用已包含子任务 |
| `erp4 job wait` | `job wait <游戏> <job_id> [--timeout 秒] [--json]`：等 Job 到终态，成功退出 0，失败、取消、超时退出 1 |
| `erp4 image source` | `image source <游戏> <原件ID> --out <文件.png>` 下载带来源的副本。原件、审核状态保持不变 |
| `erp4 image derive` | `image derive <游戏> <成品.png> --type <任务类型> [--title 名称] [--json] [--timeout 秒]` 通过公开交接任务验收成品，输出终态 |
| `erp4 image generate` | `image generate <游戏> --prompt <文本\|@文件> --size <1024x1024\|1536x1024\|1024x1536\|1536x1536> --out <目录> [--quality low\|medium\|high] [--background auto\|opaque\|transparent] [--count 1–4] [--timeout 秒] [--json]`：按自定义提示词生图（平台 `images.custom`，真实供应商会花钱），等到终态并把原图下载到 `--out`；失败时也下载已买到的图 |
| `erp4 audio generate` | `audio generate <游戏> --type <SFX\|MUSIC\|VOICE> --prompt <文本\|@文件> --out <目录> [--duration <毫秒>] [--lyrics <文本\|@文件>] [--instrumental] [--sections <JSON\|@文件>] [--bpm <整数>] [--key <调性>] [--vocals <文本>] [--speakers <JSON\|@文件>] [--style <文本>] [--format MP3\|WAV] [--model <模型>] [--count 1–4] [--timeout 秒] [--json]`：按自定义参数生成音频（平台 `audio.custom`，真实供应商会花钱；模型不支持的参数受理即拒），等到终态并把音频下载到 `--out`；失败时也下载已买到的音频 |
| `erp4 mcp` | `mcp`：stdio MCP 服务器，把各游戏声明的工具（G10）交给 agent，调用转发 G11；配置 `claude mcp add erp4 -- pnpm --silent erp4 mcp`（仓库已带 `.mcp.json`）；标准输入关闭时退出 0 |
| `erp4 status` | `status [--since <ISO 时间>] [--json]`：就绪口径的唯一实现，全部就绪退出 0，否则（含 api 未响应）退出 1 |
| `erp4 dev seed` | `dev seed [游戏]...`：经 api 写入种子（固定幂等键，可重复运行） |
| `erp4 dev clear-items` | `dev clear-items --game 游戏 --product 产品 --confirm 产品`：清空某产品的全部件（有持有者整体拒绝） |
| `erp4 dev new-game` | `dev new-game <id>`：复制 `games/example` 为新游戏并改名，打印接入步骤 |
| `erp4 products plan` | `products plan [--game 游戏] [--json]`：产品变更计划（G12）：待确认的影响旧件、改名、删除，含差异与不合规件样例；不传游戏列全部游戏 |
| `erp4 products apply` | `products apply --game 游戏 --product 产品 --confirm 产品 [--backfill 属性=值]... [--backfill-file 属性=@映射.json]... [--timeout 秒] [--json]`：确认计划里该产品的一条变更并等 `products.apply` 执行完（G13）；`--confirm` 再输入一遍产品 id（改名时是旧 id），缺它退出 2；`--backfill` 给新增必填 GIVEN 属性回填一个值（值先按 JSON 读，全部缺值件同一值），`--backfill-file` 按件回填（`{ "<件 id>": 值 }`，须覆盖全部缺值件）；有持有者时 api 回 409 并列出，退出 1 |
| `erp4 products recheck` | `products recheck --game 游戏 --product 产品 [--json]`：声明里的函数改了，把产品作为「影响旧件」条目加入计划并冻结（G14），之后用 apply 确认 |
| `erp4 games retire plan` | `games retire plan [--json]`：待下线的游戏（已登记而代码里不再声明）与清除计划（G16）：逐模块的行数、对象数、字节数与将删除的生成费用 |
| `erp4 games retire apply` | `games retire apply --game 游戏 --confirm 游戏 [--timeout 秒] [--json]`：带计划摘要确认下线并等 `games.retire` 执行完（G17）；`--confirm` 再输入一遍游戏 id，缺它退出 2；清除不可撤销，游戏重新出现在代码里或计划已变时 api 回 409 |
| `erp4 png clean` | `png clean <in.png> --out <out.png> [--json]`：清 alpha 雾（零散的淡像素），近不透明的抬成不透明 |
| `erp4 png slice` | `png slice <组图.png> --grid <行>x<列> --out <目录> [--expected n\|n,n,…] [--padding px] [--scale s] [--json]`：按网格切组图，逐块写 `cell-<i>.png` 与 `slice.json`；有问题（空格、件数不符）写进 `slice.json` 并退出 1 |
| `erp4 png layers` | `png layers <in.png> --out <out.png> [--key #FF00FF] [--json]`：键色拆成明暗、细节、高光三层，按行叠放（分层皮肤的格式） |
| `erp4 png tint` | `png tint <in.png> --colors <#RRGGBB,…> --out <out.png> [--layered] [--key #FF00FF]`：每个颜色上色一份并排；`--layered` 表示输入已是分层图 |
| `erp4 png sheet` | `png sheet <a.png> <b.png>… --out <out.png> [--columns n] [--background checker\|#RRGGBB] [--title 文字] [--labels a,b,…]`：带标签的对照图（标签默认取文件名） |
| `erp4 png strip` | `png strip <网格.png> --grid <行>x<列> --frames n --frame <宽>x<高> --out <out.png> [--opaque] [--padding 0–0.4] [--anchor bottom\|center] [--json]`：网格转等帧横条（默认底边居中，`center` 水平垂直居中） |
| `erp4 png nine` | `png nine <in.png> --size <宽>x<高> --slice <上,右,下,左> --out <out.png> [--trim] [--json]`：九宫格规整，报边带残差 |
| `erp4 png resize` | `png resize <in.png> --size <宽>x<高> --out <out.png> [--fit stretch\|contain] [--anchor bottom\|center]`：面积平均缩放；`contain` 等比放进透明画布、不放大，默认底边居中，`--anchor center` 水平垂直居中 |
| `erp4 png measure` | `png measure <in.png>… [--key #FF00FF]`：打印 JSON 读数：尺寸、内容框、alpha 分布、键色占比、左右对称度、去溢色残留 |
| `erp4 audio normalize` | `audio normalize <in> --out <out.wav> --channels 1\|2 --lufs <n> [--true-peak <dBTP>] [--max-limiter-gain <dB>] [--max-head-silence <ms>] [--max-tail-silence <ms>] [--max-duration <ms>] [--json]`：解码 WAV、MP3、OGG，规整成规范 WAV（48 kHz 16 位）并按目标响度归一；负数要写成 `--lufs=-14` |
| `erp4 audio trim` | `audio trim <in> --start <ms> --length <ms> [--fade <ms>] --out <out.wav> [--json]`：按乐句截取（目标长度 0.7–1.0 倍间能量最低处截断，尾部淡出） |
| `erp4 audio loop` | `audio loop <in> --crossfade <ms> --out <out.wav> [--json]`：把尾部与开头等功率交叉淡化，首尾可接 |
| `erp4 audio measure` | `audio measure <in.wav>…`：打印规范 WAV 的 JSON 读数：时长、声道、积分响度、真峰值、首尾静音、循环接缝、波形 |
| `erp4 audio synth` | `audio synth <recipe.json> --out <out.wav> [--json]`：按分层配方本地合成 48 kHz 双声道 WAV（确定性，不规整） |
| `erp4 audio reference` | 将已发布素材册中的声音作为参考候选，参数见 `--help` |
| `erp4 audio matrix` | 读取音频矩阵，参数见 `--help` |
| `erp4 audio import` | 外部音频导入与规整，参数见 `--help` |
| `erp4 audio collect` | 关联已有候选，参数见 `--help` |
| `erp4 audio batch` | 分轮本地试制，参数见 `--help` |
| `erp4 audio star` | 收藏与取消收藏，参数见 `--help` |
| `erp4 audio mix` | 冻结混搭选件，参数见 `--help` |
| `erp4 audio apply` | 预检与确认写入草稿，参数见 `--help` |
| `erp4 help` | 帮助（也可 `-h`、`--help`） |

`png` 与 `audio normalize/trim/loop/measure/synth` 只处理本地文件，不调 api、不认件 id（ADR-0038 §3）；示例见 `apps/cli/README.md`。

交付包的同步用两个调用：`erp4 api applyManifest --param game_id=<游戏> --body @清单.json`（请求体 `{ exporter, base_digest?, manifest }`，加 `--param validate_only=true` 只看差异；已存在的册必须带上次的 `base_digest`），发布后 `erp4 api exportAlbum --param game_id=<游戏> --param album_id=<册> --body '{}'` 受理导出 Job，文件按 J12 下载，册的交付导出器是 `asset-pack` 时，包里的 `asset-pack.json` 是 `erp4.asset-pack` 1.0，用 `@erp4/sdk/asset-pack` 的 `readAssetPack` 读（ADR-0044）。

查询画作可用 `erp4 api searchItems --param game_id=pixel-bus --body '{"product_id":"artwork","review_status":"ALL"}'`。可按 PENDING、REJECTED、APPROVED、REFERENCE 筛选。人工只可提交 APPROVED 或 REJECTED。可选标签来自产品的 review_tags，按决定分别列出。人工确认后用 `erp4 api reviewItem --param game_id=pixel-bus --param item_id=<件ID> --body '{"revision":0,"status":"REJECTED","tags":["轮廓断裂"],"note":"主体边缘需要补色"}'` 提交，revision 取当前件的 review.revision。版本冲突先重读，已采用和仅供参考均为终态。导入竞品画作用 `pixel_bus.art_import` 的 `usage: "reference"`，默认 `candidate` 用于普通候选。Pixel Bus 的开发种子首次导入后等待人工采用，重跑同一命令继续。

不设 `jobs`、`items`、`albums` 一类按资源的命令：它们都是 `erp4 api <operationId>` 的薄包装。游戏工具也不设逐工具命令：列出 `erp4 api listTools --param game_id=<游戏>`，调用 `erp4 api callTool --param game_id=<游戏> --param tool_name=<工具> --body @入参.json`（请求体 `{ "input": {...} }`，ADR-0027 §8）。

## 5. 退出码（三层一致）

| 码 | 含义 |
| --- | --- |
| `0` | 完成 |
| `1` | 步骤或检查失败（含 Job 以失败或取消结束、等待超时、api 不可达、`up` 等不到就绪） |
| `2` | 用法错误或被拒绝（未知命令或参数、缺必填项、请求体与合同不符、二次确认不符） |

`./run.sh status` 与 `erp4 status` 的区别：前者是查看，恒退出 0；后者是检查，未就绪退出 1。
