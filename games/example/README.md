# example（示例游戏）

平台的测试游戏，也是新游戏的模板（ADR-0030）：每种平台机制至少有一处声明，内容免费、确定，不调用真实供应商（画作走假生图供应商）。`pnpm erp4 dev new-game <游戏>` 复制本目录并改名，接入步骤见 [新增游戏](../../docs/guides/new-game.md)；写真实声明时把便签、合集、画作与工具的示例整体换掉，本文件按实际内容改写。

## 目录

| 位置 | 内容 |
| --- | --- |
| `module.ts` | `defineGame`：产品、Job、预设、偏好、错误码、导出器、试玩器、工具 |
| `src/shared/` | 两端共用的纯规则（分数合计） |
| `src/server/` | 只在服务端跑的算法：便签文本、画作亮度与挑选 `art.ts`、导出器 `exporter.ts` |
| `src/server/tools/` | 工具，一个工具一个文件，`index.ts` 的 `TOOLS` 列出 |
| `player/` | 便签查看器（试玩与预览） |
| `test/unit/` | 单元测试：Job 经 `runJob` 跑、Job 接入测试 `job-contract.test.ts`、工具接入测试 `tool-contract.test.ts` |

## 产品与 Job

| 产品 | 原件 | 来源 |
| --- | --- | --- |
| `note` 便签 | 纯文本 | `previous` 上一张（可选，单件） |
| `collection` 合集 | 纯文本 | `notes` 便签（2–3 张） |
| `art` 画作 | PNG，按亮度量 | — |

| Job | 说明 |
| --- | --- |
| `example.notes_write` | 叶子产件：写 1–3 张便签，给了上一张就接着写；偏好最长 / 最短优先 |
| `example.notes_compose` | 编排产件：先拟提纲（一个检查点），再写成一张便签 |
| `example.notes_collect` | 叶子产件：读 2–3 张便签合成一份合集 |
| `example.notes_make` | 组合：同时写一张平静、一张明快的便签（两个必需子任务） |
| `example.notes_batch` | 批量：每个标题一张便签，只选交达到目标档位的 |
| `example.notes_tally` | 普通叶子：合计分数，超过上限以 `EXAMPLE_SCORES_TOO_HIGH` 失败 |
| `example.art_draw` | 编排产件（付费）：同时买两张候选图（两个可选的 `images.generate`），挑亮的一张 |
| `example.art_pick` | 叶子产件：凭已买的证据重新入库，不再买图 |
| `example.arts_draw` | 批量：每个标题画一幅（批量 → 产件 → 生图三层） |

## 工具

平台工具机制见 ADR-0027 §8。

| 工具 | 做什么 |
| --- | --- |
| `tally` 合计分数 | 一组分数（1–50 个，每个 0–1000）的合计与一句话摘要；与 `example.notes_tally` 调同一个算法函数 |

调用：`pnpm erp4 api callTool --param game_id=example --param tool_name=tally --body '{"input":{"scores":[3,4,5]}}'`；agent 经 `erp4 mcp`，名为 `example_tally`。

## 测试

`pnpm vitest run --project unit games/example`；类型检查 `pnpm --filter @erp4/game-example typecheck`。
