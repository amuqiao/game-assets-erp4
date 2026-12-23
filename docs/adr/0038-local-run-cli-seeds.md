# ADR-0038：本机运行、入口命令、CLI 与种子

- 状态：已采纳（2026-11-29，用户「按建议」）；2026-12-03 按 M6-1「入口与运行」改写（三层入口与边界、`run.sh` 就绪与退出码、CLI 收口、唯一命令索引）；2026-12-06 加 `erp4 mcp`、游戏算法优先写成工具（用户「按建议」，ADR-0027 §8）
- 日期：2026-11-28

## 背景

ERP3：前后端本机运行（PM2），PostgreSQL 与对象存储用 Docker Compose，仓库根 `./run.sh` 统一管理；开发库可随时清空，需要数据写种子脚本；CLI 供用户与 AI 编码助手调用（「方便我跟 agent 沟通」）。

M6 收口前的实测问题（2026-12-02，P2 收口）：`./run.sh up` 返回时 api 还没监听；`status` 只看端口，`重启 80 次` 分不清是正常重载还是崩溃循环；改 `.env` 后 `./run.sh restart` 读不到新值（要手敲 `pm2 restart … --update-env`）；`logs` 看不到试玩器构建进程；`verify`、`test` 在 `run.sh` 与 `pnpm` 各有一份；CLI 的 `erp4 api` 发不了请求体，提交 Job、批量清除回收站只能手写 curl 与请求头，等 Job 结束只能手写轮询；本 ADR 写的 `erp4 jobs …`、`items …`、`albums …` 命令从未实现。Kiln（fastapi-lite2）的可借鉴之处：入口按「谁调用、做什么」分层，唯一命令索引并由测试核对，退出码约定，`status` 报就绪。

## 决定

### 1. 三层入口（判据：调用方 × 运行时）

| 入口 | 管什么 | 不管什么 |
| --- | --- | --- |
| `./run.sh <动作>` | 本机环境的生命周期：容器、迁移、进程、日志、种子、清库 | 检查与测试（归 `pnpm`）、业务操作（归 CLI） |
| `pnpm <脚本>` | 质量与生成：lint、格式、类型、依赖规则、各层测试、验收、合同导出、试玩器构建、迁移生成 | 起停进程 |
| `pnpm erp4 <命令>`（CLI，`apps/cli`） | 业务与诊断：经 HTTP 调 api、等 Job、看系统状态、开发命令；本地 PNG 工序（`png`） | 起停进程、跑测试 |

- 一个动作只有一个入口；新增命令先判归哪层，再写进命令索引（§5）。
- 游戏的「量一下、算一下」优先声明成**工具**（ADR-0027 §8）：经 `erp4 api callTool` 与 `erp4 mcp` 直接调用，不另写离线脚本。要读写文件、跑很久或组合多步的游戏专属脚本（性能对比、批量实验）仍写在游戏自己的 `package.json`，用 `pnpm --filter @erp4/game-<游戏> <脚本>` 调用；一次性调研脚本只放本地 `docs/research`，不进项目（划分见 ADR-0027 §6）；平台入口不登记游戏特例。
- **退出码**（三层一致）：`0` 完成；`1` 步骤或检查失败（含 Job 以失败结束、等待超时）；`2` 用法错误或被拒绝（未知命令或参数、缺必填项、二次确认不符）。用户可见的提示用中文。

### 2. 本机运行（`./run.sh`）

- Docker Compose：PostgreSQL、MinIO。本机进程由 PM2 管理（`ecosystem.config.cjs`）：`api`、`worker`、`web`（Vite dev server，只监听 localhost）、`players`（各游戏试玩器的 `players:build --watch`，改试玩器代码后产物自动更新，ADR-0029 §1）。
- 试玩器构建：`pnpm players:build` 构建全部游戏的试玩器；`./run.sh up` 与 `pnpm verify:full` 都先执行它；声明了试玩器却缺产物、或产物落后于源码（源码哈希清单不一致）时 api 启动失败并提示该命令。
- worker 停机：worker 先拒绝新的生图发送，再等在途发送清空，等待上限 = 供应商请求超时（ADR-0019 §3）；`ecosystem.config.cjs` 里 worker 的 `kill_timeout` 大于这个上限；在途发送清空后才关引擎。
- 动作：

| 动作 | 做什么 |
| --- | --- |
| `up` | 校验 `.env` 存在 → 起容器并等健康 → 迁移 → 构建试玩器 → 启动或重载全部进程（带新环境变量，§2.2）→ **等就绪**（§2.1），超时以 `1` 退出并打印未就绪项对应进程的最近日志 → 打印 `status` |
| `down` | 停止全部进程与容器（数据卷保留） |
| `status` | 容器；进程（PM2 状态、本次运行时长、最近退出码）；端口；就绪（§2.1 的各项）；访问地址 |
| `restart [进程]…` | 重启进程（不传则全部），一律带新环境变量（改 `.env` 后直接用它） |
| `logs [进程]…` | 最近 100 行日志（不传则全部，含 `players`） |
| `migrate` / `seed` | 执行迁移 / 写入种子（§4；`seed` 只转发到 `pnpm erp4 dev seed`，是「一个动作一个入口」的允许例外：环境准备者常用它） |
| `reset` | 清空开发库与对象存储并重建，需输入 `yes` 确认（不符以 `2` 退出） |
| `-h` / `--help` / `help` | 中文帮助；无参数时打印帮助并以 `2` 退出 |

- 进程名取值 `api`、`worker`、`web`、`players`，其他值以 `2` 退出。
- 端口：web 5400、api 5401（试玩网关路由也挂在这里）、局域网试玩 5402（可选，ADR-0029）；与 ERP3 错开，可同时运行。

#### 2.1 就绪

- 就绪 = `GET /api/system-status`（Y1）返回 200、`database.status = UP`、`object_storage.status = UP`、`worker.status = UP`。不新增接口。
- 口径只实现一份：`erp4 status --json`（§3）。`run.sh up` 的轮询与 `run.sh status` 都调用它，不在 shell 里再解析一遍。连接被拒、非 200、响应不是 JSON 都算「api 未响应」（未就绪），不中止轮询。
- `up` 每秒探测一次，上限 90 秒（首次启动要编译与迁移）；任一项不 `UP` 即视为未就绪；此外 worker 的 `last_heartbeat_at` 必须不早于本次 `up` 开始的时间（Y1 认 3 分钟内的心跳为 UP，重载后旧心跳会让启动失败的新 worker 被误判为就绪；worker 启动即写一次心跳）。`erp4 status` 为此接受 `--since <ISO 时间>`。超时时列出未就绪的项。
- `status` 只探测一次，逐项列出（数据库含迁移版本、对象存储、worker 最近心跳、局域网试玩网关）。`run.sh status` 本身总以 `0` 退出（它是查看，不是检查）。
- 崩溃循环：`ecosystem.config.cjs` 设 `min_uptime: 10s`、`max_restarts: 5`，运行不满 10 秒就退出的进程重启 5 次后转为 `errored` 并停下；`status` 显示 PM2 状态、本次运行时长、最近退出码。不显示 `restart_time`（累计值，含 `up` 的正常重载）与 `unstable_restarts`（PM2 7 在重载与转为 `errored` 时清零，看不出崩溃循环）。

#### 2.2 环境变量

- `.env` 是 api、worker、web 配置的唯一来源：`.env` 里的键以文件为准，不被调用者 shell 里导出的同名变量盖掉。`up` 与 `restart` 一律让进程读到当前 `.env`（不再需要手敲 `pm2 restart … --update-env`）。
- 根因（M6-1 实测，PM2 7.1.2）：PM2 把执行 `pm2 start` 的 shell 环境存为进程快照，`restart`（含按 ecosystem 重启）沿用并合并它；`node --env-file` 不覆盖已存在的变量。所以 shell 导出的或旧 `.env` 留在快照里的值盖过文件。
- 机制：`ecosystem.config.cjs` 每次加载时用 Node 官方 `util.parseEnv` 读 `.env`（与 `--env-file` 同一解析器），作为 api、worker、web 的 PM2 app `env`（叠在快照之上，文件为准），`.env` 缺失即加载失败；`run.sh` 的 `up` 与 `restart` 对每个进程先 `pm2 delete` 再 `pm2 start --only`，`.env` 里删掉的键也随之消失。CLI（`pnpm erp4`）仍用 `node --env-file=.env`，shell 导出的 `ERP4_API_URL` 可覆盖它（指向别的 api 是合理用法）。
- `players`（试玩器 watch）不做首次全量构建：`up` 已构建；watch 首次构建会清空产物目录，与 api 启动时的产物校验竞态。watch 用 `fs.watch` 只盯摘要覆盖的源码目录，去抖后串行重建。PM2 以 `node tooling/players-build.ts --watch` 启动它（PM2 用 `import()` 加载 ESM 脚本时 `import.meta.main` 为 false，M6-1 前 watch 从未真正运行）。

### 3. CLI（`apps/cli`）

- 业务命令只经 HTTP 调用 api，类型来自 `@erp4/api-types`（与工作台共用）。例外两个，都不碰 api 与数据库：`dev new-game`（改仓库文件，见下）与 `png`（处理本地 PNG，见下；用户 2026-12-13「按建议」）。HTTP 命令每个请求带 `X-Request-Id`，写请求带 `X-Client: CLI`；api 地址取环境变量 `ERP4_API_URL`。本机用 `pnpm erp4 …`（读 `.env`）。
- 命令：

| 命令 | 做什么 |
| --- | --- |
| `erp4 openapi` | 打印 api 的 OpenAPI 合同（AI 助手借此发现接口） |
| `erp4 api <operationId> [--param 名=值]... [--body <JSON 文本 \| @文件 \| ->] [--json]` | 按合同调任意接口；参数按合同校验（路径、查询、头；头参数名大小写不敏感，`--param If-Match=…` 与合同的 `if-match` 等同）；`--body` 作请求体，先解析为 JSON（解析失败以 `2` 退出）；`-` 读标准输入，标准输入是终端时以 `2` 退出；`Content-Type` 取合同里该操作 `requestBody.content` 声明的媒体类型（如 `application/merge-patch+json`），声明了多个时以 `2` 退出；合同声明了必填请求体而没给、或没声明请求体却给了，都以 `2` 退出；`--out <文件>` 只用于 GET，把响应字节原样写进文件（件原件、证据原图；`png` 取件的方式，2026-12-13 随 `png` 加入） |
| `erp4 job wait <游戏> <job_id> [--timeout <秒>] [--json]` | 轮询 J4 的 `state` 直到终态（取合同的终态集合 `SUCCEEDED`、`FAILED`、`CANCELED`，代码里引用合同类型，不手写字符串）；`SUCCEEDED` 退出 `0`，其余与超时（默认 600 秒）退出 `1`；人读输出写状态、耗时、产出与失败原因 |
| `erp4 image generate <游戏> --prompt <文本 \| @文件> --size <尺寸> --out <目录> [--quality …] [--background …] [--count 1–4] [--timeout <秒>] [--json]` | 提交平台的「自定义生图」`images.custom`（ADR-0019 §1），等到终态，按根 Job 列出证据并把每张原图下载到 `--out`（`<job_id>-<序号>.<扩展名>`，按购买先后编号）；失败时也下载已买到的图。是「提交 → 等待 → 取回」的组合流程，不是某个接口的薄包装：原图是二进制，`erp4 api` 按文本输出会写坏。成功退出 `0`，Job 失败、取消、超时退出 `1`；参数在服务端按合同校验。只做 CLI，工作台不另做页面（用户 2026-12-05） |
| `erp4 mcp` | stdio MCP 服务器（官方 `@modelcontextprotocol/sdk` 低层 `Server`，ADR-0004）：把各游戏声明的工具交给 agent。只经 HTTP：每次 `tools/list` 现取 G1 + G10，`tools/call` 转发 G11，所以增删工具不改 CLI；工具名 `<游戏 id>_<工具名>`，映射与错误规则见 ADR-0027 §8。标准输出只写协议消息，日志写标准错误；标准输入关闭（或 SIGINT / SIGTERM）时退出 `0`；api 不可达时该次请求返回 MCP 错误 `-32603`，进程不退出。工具注册在 api 启动时冻结：增删工具后 `./run.sh up`，客户端重新连接（多数客户端只在连接时列出一次）。仓库根的 `.mcp.json` 登记 `pnpm --silent erp4 mcp` |
| `erp4 status [--since <ISO 时间>] [--json]` | 读 Y1，逐项打印就绪（§2.1 的唯一实现）；全部 `UP`（局域网试玩网关可为 `DISABLED`）且满足 `--since` 的心跳条件时退出 `0`，否则 `1`；api 未响应也以 `1` 退出并写「api 未响应」，不打印堆栈 |
| `erp4 dev seed [游戏]...` | 种子（§4） |
| `erp4 dev clear-items --game <游戏> --product <产品> --confirm <产品>` | 原型期清空某产品的全部件（见下） |
| `erp4 dev new-game <id>` | 游戏脚手架（见下） |
| `erp4 audio matrix/reference/import/collect/batch/star/mix/apply` | 通过 HTTP 操作音频工作台，沿用工作台版本、Job 和素材册预检 |
| `erp4 audio <子命令> …` | 本地音频工序（第三个例外，只处理本地文件、不调 api，同 `png`）：`normalize`、`trim`、`loop`、`measure`、`synth` |
| `erp4 png <子命令> …` | 本地 PNG 工序（见下）：`clean`、`slice`、`layers`、`tint`、`sheet`、`strip`、`nine`、`resize`、`measure` |
| `erp4 help` / `-h` / `--help` | 中文帮助 |

- 不另设 `jobs submit|get|retry|cancel`、`items …`、`albums …`、`tool …` 一类按资源的命令：这些都是 `erp4 api <operationId>` 的薄包装，合同一变就要跟着改；只为通用调用做不到的事加命令——等待（轮询到终态）、体检（就绪口径）、开发命令。
- `clear-items` 经 D1 `POST /items:clear`（ADR-0040），`--confirm` 的值作请求体 `confirm` 发出，与产品 id 不等时 api 回 422 `DEV_CONFIRMATION_MISMATCH`：清空前同样过引用检查，产品下任何件被册、产物或未完成 Job 持有即整体拒绝（409 `ITEM_HAS_HOLDERS` + `holders[]`），由用户先处理持有者；不提供强制清空。缺 `--confirm` 时 CLI 直接以 `2` 退出，不发请求。D1 在离线导出 OpenAPI 时一律包含，运行时只在 `ERP4_DEV_ENDPOINTS=true` 时注册。
- `new-game <id>` 改仓库文件（复制 `games/example` 并改名，ADR-0027 §6），不调用 api，是「CLI 只经 HTTP」的例外之一（另有 `png`、`audio`）；不涉及数据库。它只引用 `@erp4/sdk/naming`，错误前缀和 Job 命名空间与平台装配用同一份推导（依赖规则只放行 `new-game.ts`）。Job 类型改名：脚手架从模板 `module.ts` 找出声明的 Job 类型（`defineJob({ type: "…" })`），在所有复制的文件里按整词只换命名空间（`example.notes_write` → `space_cats.notes_write`）；只认声明，模板引用的平台类型（`images.generate`）与 `notes.txt` 这类非类型词不动。一个游戏一个命名空间，等于游戏 id 的 snake 写法（2026-12-23 起装配强制）。
- `png <子命令>` 处理本地 PNG 文件，只调 `@erp4/sdk/png`（与 Job 同一套工序，CLI 不另写图像算法），不调 api、不读 `.env`、不写数据库、不产件；产物不追溯，要进素材库仍走 Job。理由：agent 与人在本地试样、复查真实出图时要用同一套工序（M11 阶段 2a++ 打磨时靠一次性脚本做拆层预览、九宫格拉伸、像素采样），放进 CLI 后结果与 Job 一致。取件原件到本地用 `erp4 api` 下载，`png` 不认件 id。子命令：`clean`（清 alpha 雾）、`slice --grid 行x列`（逐块 PNG 与 `slice.json`）、`layers [--key]`（键色拆层，默认 `#FF00FF`）、`tint --colors`（原图或分层图上色）、`sheet`（带标签的对照图：棋盘格或纯色底、列数、标题）、`strip`（网格转横条）、`nine`（九宫格规整）、`resize`、`measure`（JSON：尺寸、内容框、键色占比、左右对称度、去溢色残留、alpha 分布）。错误消息为英文一行，用法错误退出 `2`，读写或工序失败退出 `1`（用户 2026-12-13「按建议」）。
- 输出默认人读，`--json` 机读（成功时只把结果 JSON 写到标准输出；失败的 problem 写到标准错误）。
- 选项按子命令各自声明（一张命令表同时用于分发、生成帮助与索引测试，§5）；`-h` / `--help` 在任何位置都打印帮助并以 `0` 退出。网络错误（api 不可达）以 `1` 退出并给中文提示，不打印堆栈。
- 「全部能力可用」由单元测试守住（msw）：带 `idempotency-key` 头与请求体提交 J3、带 `if-match` 头的写操作、`merge-patch+json` 请求体各一例。

### 4. 种子

- 每个游戏可在 `games/<游戏>/seed.ts` 提供种子（经 HTTP 提交免费 Job 生成件、建册），用假供应商，只依赖 `@erp4/sdk/seed`；种子素材放在游戏目录。CLI 的 `dev seed` 只编排：清单列出各游戏的种子，单元测试核对清单与 host 的 `GAMES` 一致；依赖规则只放行这份清单引用游戏的 `seed.ts`（`cli-only-contract` 加一条窄例外）；`@erp4/sdk` 新增子路径导出 `./seed`。`./run.sh seed` 依次执行。
- 种子只经 HTTP（J3 提交、I2 读回），每次提交带固定的 `Idempotency-Key`：`seed-v<版本>:<游戏>:<步骤>`，重复运行不重复产件；改种子内容时升版本号（`erp4 dev seed [游戏]`）。
- 开发库数据不备份，可随时 `reset`。

### 5. 唯一命令索引

- `docs/guides/commands.md` 是全部入口命令的唯一完整清单：三层入口的分工、每条命令一行说明、退出码约定；新增、改名或删除命令在同一提交里改它。
- 一致性测试（`tooling/test/unit/`，unit 层）比对索引与实际行为的来源，不比对两份文档：索引列出的 `pnpm` 脚本与根 `package.json` 的 `scripts` 相同（只豁免 `prepare`）；`run.sh` 的动作与脚本里的 `ACTIONS` 数组及 `case` 分支相同（帮助由 `ACTIONS` 生成）；CLI 命令与 `apps/cli` 导出的命令表相同。只比对名字，不比对说明文字。
- `pnpm drill:game`：游戏接入演练（ADR-0027 §6），质量类，归 `pnpm`。
- 单层或单文件测试不设专门脚本：索引写 `pnpm exec vitest run --project <层> [文件]...`（ADR-0037 §4）。
- 其他文档（ARCHITECTURE、testing 指南、CLAUDE.md）只引用索引或写当时需要的那一两条命令，不再各列一份全表。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 全部进程跑 Docker（Kiln 的 `docker` 模式） | 本机单人开发，调试慢，用不上第二种运行方式 |
| CLI 直连数据库 | 绕过合同与校验 |
| 引入任务运行器（poe、just、make）统一入口 | pnpm 脚本已够用，缺的只是索引；不为此加依赖 |
| 按资源包一层 CLI（`jobs submit`、`items search`…） | 与 `erp4 api` 重复，合同变化时要跟改；ADR 写了但从未实现，说明没有真实需求 |
| `run.sh` 保留 `verify`、`test` | 与 `pnpm` 重复，两处文档各说各的 |
| 给 `run.sh` 写行为测试（Kiln `test_run_script.py`） | 目前没有因 `run.sh` 写错返工的记录（规则别过严）；出现后再加 |

## 后果

- AI 编码助手通过 `erp4 openapi`、`erp4 api`（含请求体）与 `erp4 job wait` 即可使用并等待全部能力，不再手写 curl。
- `./run.sh up` 返回即可用；`status` 能分辨崩溃循环。
- 命令只在索引登记一次，漂移由测试拦住。

## 依据

- ERP3 `run.sh`、ARCHITECTURE §1.1（CLI 与 AI 助手）、项目 CLAUDE.md §10。
- Kiln：`docs/runbooks/commands.md`（唯一命令索引与索引测试）、ADR-FA-0008（入口分工与退出码）、`run.sh status`（就绪）。

## 素材交付的机器调用

2026-12-23 采纳。复用 api 与 job wait。JSON 模式成功只输出一个结果，失败将可判别的错误写入标准错误，包括请求标识、重试建议、问题和下一步。网络总期限覆盖接口发现、传输、响应体及等待。写请求丢失响应应报告结果未知，禁止自动重复写入。已取得任务标识优先恢复等待。
