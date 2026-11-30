# bead-bus2（珠车 2）

正式游戏，用来验证 ERP4 能承接一款真实游戏的开发：主题 → 画作（真实生图，买 2 挑 1）→ 关卡（编排 Job：分波搜索与精测子 Job 跑在 `jobs.compute`）→ 按曲线分配进册 → 导出 → 试玩。规则沿用旧珠车设计包 D2，等待上限按档 4/3/2 且试玩器同口径执行；单车座位硬上限 12。设计与理由都在游戏内 ADR：[docs/](docs/README.md)。测试算法版 [`games/bead-bus`](../bead-bus/README.md) 保留不动。

## 目录

| 位置 | 内容 |
| --- | --- |
| `module.ts` | `defineGame`：产品、Job（`bead_bus2.*`）、错误码、预设、档位阶梯、曲线分配算子、导出器、试玩器声明 |
| `src/shared/` | 两端共用的纯函数：结算核心 `rules/`（几何出豆、A1 寻路、A3 锁定、等待上限与可发判定，规则只有一份）、会话层 `play/`（车位锁定、道具、tick 循环与呈现时间线）、关卡格式 `level/`（`bead-bus2-level@1`，严格读取并重放见证）、求解器 `solver/`（精确 DFS + 精确转置表、三态、两档读数）、车队派生 `fleet.ts`、遮挡度 `exposure.ts`、档位与曲线 `tiers.ts` / `curve.ts`、调色板 |
| `src/server/` | 画作管线 `art/`（预设尺寸与颜色区间、两套构图与提示词、多切法切格、「色差 × 边界惩罚」合并 `mergeToN`、准入）、出关编排 `make/`（准入派生、分波、挑选、报告）、线程池任务 `search/`（定向生成、精测）、导出器 `export/`、主题预设、Job 合同 |
| `player/` | 三个试玩器（Vite 多入口，Phaser 单独成块）：关卡试玩、预览（沿见证循环演示）、画作查看 |
| `test/unit/` | 单元测试：D2 例表、ERP3 黄金向量、与朴素穷举对拍、确定性、编排夹具、画作夹具；`test/unit/player/` 为试玩器测试（自带 tsconfig） |
| `test/perf/` | 求解与出关性能门槛 |
| `docs/` | 游戏内 ADR（B2-0001–0012）与裁决记录 |

集成与端到端测试在平台目录：`apps/server/test/integration/bead-bus2-{art,levels}.test.ts`、`apps/server/test/e2e/bead-bus2.test.ts`；种子在 `apps/cli/src/seed.ts`。

## 产品与 Job

| 产品 | 原件 | 来源 |
| --- | --- | --- |
| `theme` 主题 | JSON | — |
| `artwork` 画作 | PNG（调色板像素，一像素一珠，透明为空格） | `theme` |
| `level` 关卡 | JSON `bead-bus2-level@1`（含获胜见证） | `artwork` |

| Job | 说明 |
| --- | --- |
| `bead_bus2.theme_record` | 登记主题（免费） |
| `bead_bus2.art_generate` | 编排：两个 `images.generate` 子 Job，按预设尺寸规整与准入，按「颜色数 → 保真分 → 序号」挑一张 |
| `bead_bus2.art_select` | 凭证据重选，不新增生图 |
| `bead_bus2.level_make` | 编排根：准入派生 → 分波 `level_search` → `level_measure` 精测 → 挑选 → 落件与报告 |
| `bead_bus2.level_search` / `level_measure` | INTERNAL 叶子，队列 `jobs.compute` |
| `bead_bus2.levels_make` | 批量出关（一批同档，plan 显式写种子） |

## 状态

首版已接入（2026-11-30，见 `docs/roadmap.md`「B2 珠车 2 接入」）。档位区间、小网格辨识度、试玩手感与美术待用户试玩校准。
