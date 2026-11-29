# tooling

仓库级工具（ADR-0003 §1）。当前内容：

| 文件 | 用途 |
| --- | --- |
| `verify-full.ts` | `pnpm verify:full`：校验暂存树，跑 `pnpm verify` + `pnpm players:build` + integration + e2e + perf + 工作台布局检查，输出写入 `var/verify-full-<时间>.log` |
| `players-build.ts` | `pnpm players:build [--watch]`：用各游戏自己的 Vite 构建有 `player/vite.config.ts` 的游戏到 `games/<游戏>/dist/player/`（`base: ./`），产物里有符号链接即失败，写源码哈希清单 `.erp4-sources.json`（`src/shared` + `player`，ADR-0029 §1）；`--watch` 每次构建完重写清单（PM2 `erp4-players`）；没有试玩器时报告后退出 0 |
| `biome/deterministic-shared.grit` | Biome 插件：游戏 `src/shared/` 禁用 `Math.random`、`Date.now`、无参 `Date`（ADR-0028） |
| `contract.ts`、`export-openapi.ts` | 合同链路：离线构建全部路由（不连库、不连对象存储、不起 DBOS）→ `packages/api-types/openapi.json` → openapi-typescript（`defaultNonNullable: false`）生成 `packages/api-types/src/index.ts`；`pnpm contract:export` 写入两个文件 |
| `contract-milestone.ts` | 合同已写到的里程碑（当前 `M4`：在 `m4` 分支上合同先行，处理函数随后补齐） |
| `inventory.ts` | 把 ADR-0040 解析成数据：端点表（方法、路径、`sort ∈`、能力、准入、里程碑）与 §5 白名单；需求 §3 的能力编号 |
| `openapi-rules.ts` | ADR-0006 §3、ADR-0008 §4、ADR-0041 §5 的规则，纯函数，返回违规列表（集合复数按 `s` 结尾判断，单复数同形的词登记在 `SAME_PLURAL`：`evidence`） |
| `test/unit/` | 游戏依赖规则的反例（在临时目录按工作区布局建游戏，用真实 `.dependency-cruiser.cjs` 跑）、`players:build` 的发现、清单与符号链接检查 |
| `test/contract/` | 规则测试（真实文档无违规 + 每条规则一个违规样例）、0040 ↔ OpenAPI 累计双向比对、字段黑名单、漂移测试、生成类型的编译期断言 |
