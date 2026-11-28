# tooling

仓库级工具（ADR-0003 §1）。当前内容：

| 文件 | 用途 |
| --- | --- |
| `verify-full.ts` | `pnpm verify:full`：校验暂存树，跑 `pnpm verify` + integration + e2e，输出写入 `var/verify-full-<时间>.log` |
| `biome/deterministic-shared.grit` | Biome 插件：游戏 `src/shared/` 禁用 `Math.random`、`Date.now`、无参 `Date`（ADR-0028） |
| `test/contract/` | contract 层测试；M1 第 5 步加入 OpenAPI 导出、规则测试与漂移测试 |
