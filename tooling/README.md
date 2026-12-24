# tooling

仓库级工具（ADR-0003 §1）。

| 文件 | 用途 |
| --- | --- |
| `local-inventory.ts` | 调用 Git 取得实际忽略清单，用文件元数据统计大小，不读文件正文、不清理。见[资料维护](../docs/guides/maintenance.md) |
| `verify-full.ts`、`perf.ts` | `pnpm verify:full`：校验暂存树，逐步跑 lint、类型、依赖规则、contract/unit/http/web、`players:build`、integration/e2e、工作台布局检查（不跑 perf），输出写入 `var/verify-full-<时间>.log`，写证明 `var/verify/full-<树哈希>-<时间>.json`；`pnpm perf`：只跑 perf 层，同一证明写法（ADR-0037 §3、§5） |
| `test-layers.ts` | 测试层清单（快层、重层、perf）与软预算的唯一出处；`package.json` 脚本里的 `--project` 与它一致由命令索引测试比对 |
| `verify/` | 验收会话与证明：`session.ts`（逐步执行、日志、SIGINT）、`proof.ts`（合成证明、摘要、保留最近 20 次）、`layer-report.ts` 与 `vitest-reporter.ts`（官方 Reporter API 的最小 reporter，写分层汇总） |
| `game-drill.ts`、`drill/edits.ts` | `pnpm drill:game`：在临时 git worktree 里先按锁文件安装依赖，再用脚手架建演练游戏，按 `integrationSteps` 接入 host 并验证，无论成败都清理（ADR-0027 §6、ADR-0038）；`drill/edits.ts` 是对 host 的两处文本修改，模式对不上就抛错 |
| `idle.ts` | 开跑前等机器负载降下来（`pnpm perf` 与 `pnpm verify:full` 共用）；等满仍忙就失败退出（ADR-0037 §3、§4） |
| `test-workers.ts` | 一次 vitest 运行的 worker 数：默认半数核心，`TEST_WORKERS` 可设整数或百分比调低（并行 worktree 共用机器时） |
| `players-build.ts` | `pnpm players:build [--watch]`：用各游戏自己的 Vite 构建有 `player/vite.config.ts` 的游戏到 `games/<游戏>/dist/player/`（`base: ./`），产物里有符号链接即失败，写源码哈希清单 `.erp4-sources.json`（`src/shared` + `player`，ADR-0029 §1）；`--watch` 每次构建完重写清单（PM2 `erp4-players`）；没有试玩器时报告后退出 0 |
| `biome/deterministic-shared.grit` | Biome 插件：游戏 `src/shared/` 禁用 `Math.random`、`Date.now`、无参 `Date`（ADR-0028） |
| `biome/fast-layer-timeouts.grit` | Biome 插件：unit、http、contract、web 测试目录禁止用例与钩子级放宽超时（`{ timeout }`、数字型末位参数，ADR-0037 §1） |
| `contract.ts`、`export-openapi.ts` | 合同链路：离线构建全部路由（不连库、不连对象存储、不起 DBOS）→ `packages/api-types/openapi.json` → openapi-typescript（`defaultNonNullable: false`）生成 `packages/api-types/src/index.ts`；`pnpm contract:export` 写入两个文件 |
| `contract-milestone.ts` | 合同已写到的里程碑（`CONTRACT_MILESTONE`，当前值以该文件为准）：ADR-0040 中到它为止的接口必须出现在 OpenAPI，之后的不得出现 |
| `inventory.ts` | 把 ADR-0040 解析成数据：端点表（方法、路径、`sort ∈`、能力、准入、里程碑）与 §5 白名单；需求 §3 的能力编号 |
| `openapi-rules.ts` | ADR-0006 §3、ADR-0008 §4、ADR-0041 §5 的规则，纯函数，返回违规列表（集合复数按 `s` 结尾判断，单复数同形的词登记在 `SAME_PLURAL`：`evidence`） |
| `test/unit/` | 上述工具的单元测试（一个工具一个测试文件，文件名与工具对应）；另有游戏依赖规则的反例（在临时目录按工作区布局建游戏，用真实 `.dependency-cruiser.cjs` 跑）、命令索引一致性、快层超时插件、ADR-0032 白名单部件的行数门禁 |
| `test/contract/` | 规则测试（真实文档无违规 + 每条规则一个违规样例）、0040 ↔ OpenAPI 累计双向比对、字段黑名单、漂移测试、生成类型的编译期断言 |
