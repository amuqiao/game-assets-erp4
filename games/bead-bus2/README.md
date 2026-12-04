# bead-bus2（珠车 2）

正式游戏，用来验证 ERP4 能承接一款真实游戏的开发：主题 → 画作（真实生图，默认买 2 挑 1，五个预设尺寸）→ 关卡（按规格 + 种子出关：编排根 + 每候选一个构造子 Job，跑在 `jobs.compute`）→ 档位由阶梯按属性判定 → 按曲线分配进册 → 导出 → 试玩。规则沿用旧珠车设计包 D2（v2 删等待上限，改为指标「车位压力」）；座位只受单车上限 Smax 约束。设计与理由都在游戏内 ADR：[docs/](docs/README.md)。测试算法版 [`games/bead-bus`](../bead-bus/README.md) 保留不动。

## 目录

| 位置 | 内容 |
| --- | --- |
| `module.ts` | `defineGame`：产品、Job（`bead_bus2.*`）、错误码、预设、档位阶梯、曲线分配算子、导出器、试玩器声明 |
| `src/shared/` | 两端共用的纯函数：结算核心 `rules/`（几何出豆、A1 寻路、A3 锁定与可发判定，规则只有一份）、会话层 `play/`（道具、tick 循环与呈现时间线）、关卡格式与属性 `level/`（`bead-bus2-level@2`，严格读取并重放见证）、求解器 `solver/`（精确 DFS + 精确转置表、三态、快测与精测读数）、车队 `fleet.ts`（Smax 平均拆车）、画作特征 `features/`、规格 `spec/`（校验、解析、N 与目标点抽取、损失）、排布策略 `layouts/`、受控加难 `harden/`、默认阶梯与曲线 `tiers.ts` / `curve.ts`、预设尺寸 `sizes.ts`、调色板 |
| `src/server/` | 画作管线 `art/`（提示词策略 `art/prompt/`：默认美术指导两步 `llm_art_director` 与一步扩写 `llm_layered_contrast`、多切法切格、「色差 × 边界惩罚」合并 `mergeToN`、准入）、出关编排 `make/`（准入、不可达策略、分波构造与精测、挑选、报告）、线程池任务 `search/`（构造 + 加难、精测）、规格合同 `spec.ts`、导出器 `export/`、主题预设、Job 合同 |
| `player/` | 三个试玩器（Vite 多入口，Phaser 单独成块）：关卡试玩、预览（沿见证循环演示）、画作查看 |
| `test/unit/` | 单元测试：D2 例表、ERP3 黄金向量、与朴素穷举对拍、确定性、编排夹具、画作夹具；`test/unit/player/` 为试玩器测试（自带 tsconfig） |
| `test/perf/` | 求解与出关性能门槛 |
| `docs/` | 游戏内 ADR（B2-0001–0015）与裁定记录 |

集成与端到端测试在平台目录：`apps/server/test/integration/bead-bus2-{art,levels}.test.ts`、`apps/server/test/e2e/bead-bus2.test.ts`；种子在 `apps/cli/src/seed.ts`。

## 产品与 Job

| 产品 | 原件 | 来源 |
| --- | --- | --- |
| `theme` 主题 | JSON | — |
| `artwork` 画作 | PNG（调色板像素，一像素一珠，透明为空格） | `theme` |
| `level` 关卡 | JSON `bead-bus2-level@2`（含获胜见证） | `artwork` |

关卡属性用于比较、定档、导出与原件校验。关卡报告先给结论与「规格要求、成品精测、判定」，再按出关链路逐步写准入、底稿、摆机制、加难、精测、挑选与出件，关键步配图。目标点、搜索损失、压力估计和随机胜率在报告中查看。[关卡属性](docs/adr/0003-level-format-and-witness.md#4-关卡属性件上阶梯与分配只读这些) · [出关报告](docs/adr/0010-production-orchestration.md#5-报告reportdocument)

| Job | 说明 |
| --- | --- |
| `bead_bus2.theme_record` | 手填登记一个主题（免费） |
| `bead_bus2.themes_generate` | 编排：按种子抽 1–10 张角色卡（角色池 → 角色 → 搭配池 → 搭配，池由数据文件定义），`texts.generate` 子 Job 写名称、小故事与英文描述，程序逐条校验，不合格的丢掉（B2-0005 §1.3） |
| `bead_bus2.art_generate` | 编排：先按 `prompt_strategy` 准备提示词（默认 `llm_art_director`：`texts.generate` 子 Job `brief` 写美术指导构思，`expand_1` 按构思扩写成带画法与点缀的场景计划，V1–V7 不合格再 `expand_2` 修正一次，由代码拼提示词；`llm_layered_contrast` 不构思、system prompt 附正反例），再每张候选图一个 `images.generate` 子 Job（`candidates` 1–4，默认 1，共用同一提示词），按预设尺寸规整与准入，按「颜色数 → 保真分 → 序号」挑一张；1 张时不挑（B2-0005 §3） |
| `bead_bus2.art_select` | 凭证据重选，不新增生图 |
| `bead_bus2.level_make` | 编排根：准入（取 N、合并、目标点）→ 每波至多 8 个 `level_build` → `level_measure` 精测 → 挑选 → 落件与报告。常用参数为画作、规格、种子、候选数、产出数；规格接受 `easy`、`regular`、`hard` 或内联规格，未命中保留最近候选。可选的出关配置 `config` 按名选用排布、加难选择、停止规则等组件并覆盖参数，规格里的难度模型同时决定搜索与验收，见 [B2-0010](docs/adr/0010-production-orchestration.md) §2–§4 |
| `bead_bus2.level_build` / `level_measure` | INTERNAL 叶子，队列 `jobs.compute`；一候选一个 |
| `bead_bus2.levels_make` | 批量出关（`select: ALL`，plan 显式写种子，可混合画作与规格） |

## 状态

v2 的 P1 主线已实现（共享核心、画作管线、出关编排与接通，见 `docs/README.md`「v2 改动清单」）；P2 机制、P3 导出与基准未做。规格区间、阶梯阈值与 Smax 待对比报告与试玩校准。
