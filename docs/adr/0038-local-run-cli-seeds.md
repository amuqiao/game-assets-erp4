# ADR-0038：本机运行、CLI 与种子

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

ERP3：前后端本机运行（PM2），PostgreSQL 与对象存储用 Docker Compose，仓库根 `./run.sh` 统一管理；开发库可随时清空，需要数据写种子脚本；CLI 供用户与 AI 编码助手调用（「方便我跟 agent 沟通」）。

## 决定

### 1. 本机运行

- Docker Compose：PostgreSQL、MinIO。
- 本机进程：api、worker、web（Vite dev server，只监听 localhost），由 PM2 管理（配置 `ecosystem.config.cjs`）；另有每个游戏试玩器的 `vite build --watch`，改试玩器代码后构建产物自动更新（ADR-0029 §1，agent 裁决，M4）。
- 试玩器构建（agent 裁决，M4）：`pnpm players:build` 构建全部游戏的试玩器；`./run.sh up` 与 `pnpm verify:full` 都先执行它；声明了试玩器却缺构建产物、或构建产物落后于源码（源码哈希清单不一致，ADR-0029 §1）时 api 启动失败并提示该命令（后者 agent 裁决，M4 审查）。
- worker 停机（agent 裁决，M4 审查）：worker 先拒绝新的生图发送，再等在途发送清空，等待上限 = 供应商请求超时（ADR-0019 §3）；`ecosystem.config.cjs` 里 worker 的 `kill_timeout` 大于这个上限，不让 PM2 在等待期间强杀；在途发送清空后才关引擎（不再传 `workflowCompletionTimeoutMS`）。
- `./run.sh`：`up`（起容器、迁移、起进程）、`down`、`status`（进程、端口、就绪状态、地址）、`restart [进程]`、`logs [进程]`、`migrate`、`seed`、`reset`（清空开发库并重建，需确认）、`verify`、`test`；`-h` 看全部。
- 端口：web 5400、api 5401（试玩网关路由也挂在这里）、局域网试玩监听 5402（可选，ADR-0029）；与 ERP3 错开，可同时运行。

### 2. CLI（`apps/cli`）

- 只经 HTTP 调用 api，类型来自 `@erp4/api-types`（与工作台共用）；写请求带 `X-Client: CLI`。
- 命令：`erp4 api <operation_id> [--json]`（按 OpenAPI 调任意接口）、`erp4 jobs submit|get|wait|retry|cancel`、`erp4 items search|get|download`、`erp4 albums export`、`erp4 openapi`（打印合同，供 AI 助手发现接口）。
- 开发命令 `erp4 dev …`：`seed`（种子数据）、`clear-items --game <游戏> --product <产品> --confirm <产品>`（原型期清空；`--confirm` 再输入一遍产品 id 作二次确认，缺了 CLI 直接报用法错误，不发请求）、`new-game <id>`（脚手架）。
- `clear-items` 经 D1 `POST /items:clear`（ADR-0040），`--confirm` 的值作请求体 `confirm` 发出，与产品 id 不等时 api 回 422 `DEV_CONFIRMATION_MISMATCH`：清空前同样过引用检查，产品下任何件被册、产物或未完成 Job 持有即整体拒绝（409 `ITEM_HAS_HOLDERS` + `holders[]`），由用户先处理持有者；不提供强制清空（agent 裁决，M5）。D1 在离线导出 OpenAPI 时一律包含（合同稳定、累计比对可查），运行时只在 `ERP4_DEV_ENDPOINTS=true` 时注册。
- `new-game <id>` 在 M5 实现（agent 裁决，M5）：它改的是仓库文件（复制 `games/example` 并改名，见 ADR-0027 §6），不调用 api，是「CLI 只经 HTTP」的唯一例外；不涉及数据库。
  - Job 类型改名（agent 裁决，B2）：Job 类型名全 host 唯一（引擎与装配都会拒绝重名），只替换 `example` 拼写时新游戏的骨架带着 `notes.write`、`art.draw` 等原名，原样登记会与 example 撞名、装配失败。因此脚手架从模板 `module.ts` 找出声明的 Job 类型（`defineJob({ type: "…" })`），在所有复制的文件里按整词改成 `<游戏 id 的 snake>.<原命名空间>_<原名>`（`space-cats` → `space_cats.notes_write`、`space_cats.arts_draw`）；只认声明，模板引用的平台类型（`images.generate`）与 `notes.txt` 这类非类型词不动。命名空间取游戏 id 而不是保留模板的多个命名空间：一个游戏一个命名空间，`art.draw` 与 `arts.draw` 也不会合并撞名。打印的接入步骤写明新命名空间，提示按游戏自己的命名改写。
- 输出默认人读，`--json` 机读。

### 3. 种子

- 每个游戏可提供种子脚本（经 CLI 提交免费 Job 生成件、建册），用假供应商；`./run.sh seed` 依次执行。
- 种子只经 HTTP（J3 提交、I2 读回），每次提交带固定的 `Idempotency-Key`：`seed-v<版本>:<游戏>:<步骤>`，重复运行不重复产件；改种子内容时升版本号（M2 实施：`erp4 dev seed [游戏]`）。
- 开发库数据不备份，可随时 `reset`。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 全部进程跑 Docker | 本机开发调试慢 |
| CLI 直连数据库 | 绕过合同与校验 |

## 后果

- AI 编码助手通过 `erp4 openapi` 与 `erp4 api` 即可使用全部能力。

## 依据

- ERP3 `run.sh`、ARCHITECTURE §1.1（CLI 与 AI 助手）、项目 CLAUDE.md §8。
