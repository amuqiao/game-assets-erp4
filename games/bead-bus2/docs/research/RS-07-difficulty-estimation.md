# RS-07 关卡难度估计：文献、业界做法与对珠车的映射

- 日期：2026-12-01
- 执行：主 agent 委派的调研子 agent 两轮（WebSearch / WebFetch），主 agent 整理
- 状态：完成；Jarušek & Pelánek、Gudmundsson 两篇的结果表因 PDF 无法解析未读到（标「未找到」）
- 起因：盲玩网格（[RS-06](RS-06-prompt-tuning.md) 测试集出的 21 关）用户只打了 6 关就停：难度感受几乎全由规模决定，车位压力、关键步数、可见贪心胜率都对不上（§1）。用户：「这种都有公开的算法或者范式吧……没必要我自己测吧……你自己调研吧」。

## 1. 用户打分（6 关）

| # | 分 | 尺寸 | 车 | 颜色 | 车位压力 | 关键步数 | 可见贪心胜率 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 1 | 30×32 | 35 | 14 | 4 | 2 | 0.13 |
| 2 | 1 | 24×28 | 35 | 12 | 3 | 9 | 0.53 |
| 3 | 1 | 24×28 | 35 | 14 | 3 | 6 | 0.72 |
| 6 | 2 | 24×28 | 35 | 14 | 5 | 5 | 0.11 |
| 4 | 4 | 38×52 | 54 | 18 | 3 | 3 | 0.20 |
| 5 | 5 | 38×52 | 55 | 19 | 4 | 2 | 0.24 |

样本小且规模与指标混在一起，只能作早期信号：全知结构指标没有被玩家感受到，规模（车数、颜色数）主导感受。

## 2. 文献与业界

| 方法 | 要点 | 验证 | 出处 | 可信度 |
| --- | --- | --- | --- | --- |
| 人类解题计算模型 | 模拟人用的推理技巧，难度 = 单步复杂度 + 步间依赖 | Sudoku 2000+ 题真人解题时间，Pearson 0.95（简化版 0.88） | Pelánek 2011、2014 | 全文（Sudoku，非本类游戏） |
| 运输类谜题难度 | Sokoban、Rush Hour 等：最短解长度是基础，各谜题主导因子不同，没有通吃指标 | 数百小时、100+ 关 | Jarušek & Pelánek 2011；Bockholt；Van Assema | 仅摘要，数值未读到 |
| 模拟 agent 估通关率 | MCTS / DRL agent 的通关率预测真人通关率；DRL + MCTS 在难关上最好 | Angry Birds Dream Blast、Candy Crush、Lily's Garden | Roohi 等 2021（Rovio × Aalto）；Poromaa 2017（King）；Tactile | 仅摘要 |
| 模拟 + 少量真人 | 群体统计与模拟数据合训最准 | 移动解谜 | Kristensen & Burelli 2024 | 仅摘要 |
| 类人自动试玩 | CNN 学真人走法，模拟游玩预测难度，比 MCTS 准且快 | Candy Crush | Gudmundsson 等 2018（King） | 仅摘要；需要大量真人日志 |

业界共性：以「模拟 agent 的通关率或步数」为估计量，再用线上真人通关率校准；模拟结果是特征，不是最终答案。Playrix、Peak、Dream Games 未找到公开材料。

## 3. 对珠车的映射（除标明处外均为推断）

1. **主指标改为「agent 梯队胜率」**：L0 随机、L1 可见贪心（已有）、L2 只看前两排的有限前瞻（k = 1–2，softmax 噪声）、L3 预算受限的 MCTS（只用可见信息）、L4 精确求解器（上界）。难度 ≈ 需要多高的档才能稳定赢，或 `1 − L2 胜率`。（方向有实证：模拟 agent 估难度）
2. **错误成本**：每个决策点走错后是否仍可解、离死局几步（陷阱深度），对应文献的 deceptiveness；用现有精确求解器计算，成本低。
3. **信息代价**：全知 agent 与只看前两排的 agent 胜率之差，量化「看不见」带来的难度，是珠车特有的。
4. **「难」与「累」分两维**：难 = agent 胜率、错误成本、信息代价；累 = 车数、总步数、颜色数、盘面大小。用户实测「规模决定感受」大概率说的是累。思路与 Pelánek「单步复杂度 vs 步数」的分解相近。（推断）
5. **不合成单一分**，不对共线的结构指标加权求和。
6. **冷启动**：用 6 关做排除式校准（只保留方向一致的指标），以后有真人数据再按 Kristensen & Burelli 混合。


## 5. 全文数值与建模细节

| 来源 | 关键数值与做法 | 可信度 |
| --- | --- | --- |
| Roohi 等 2021（Rovio，Angry Birds Dream Blast） | 168 关、95266 名玩家；DRL 策略做 MCTS 的 rollout（每步 200 次迭代、树深约 4、rollout ≤ 10 步）；AI 通关率与真人通关率 Spearman **ρ = 0.80**（清目标比例 0.60、剩余步数比 0.74）；用全部 AI 运行算出的通关率预测最好；最难关纯 DRL 通关率约 0，组合后 0.15–0.6 | 全文 |
| Kristensen & Burelli 2024 | 冷启动（新关、无真人数据）时 agent 数据必不可少，没有它连常数均值都打不过；有历史数据后 agent 数据无显著提升；通关率 MAE 8.1%；摘要「所有场景最准」与正文不符 | 全文 |
| Statistical Modelling of Level Difficulty（Lily's Garden） | 模拟估计与真人通关率相关 0.83，但系统性偏低：中位绝对百分比误差约 49%，线性校准后约 23% → **模拟胜率必须校准，不能直接当真人通关率** | 全文 |
| Gudmundsson 等 2018（King） | 类人 CNN 预测难度优于 MCTS；MAE 4.0–6.6%（二手转述）；需大量真人走法日志 | 仅摘要 + 二手 |
| Jarušek & Pelánek 2011 | 状态空间、最短解长度等静态指标解释力有限，各谜题主导因子不同；二手数值：Sokoban 最短 push 解长与人类时间 r ≈ 0.30、Spearman 0.47 | 仅摘要 + 二手 |

**有限理性玩家的建模**

- softmax 温度、前瞻深度没有现成的谜题难度标定法；通用做法是 quantal response：用真人走法日志极大似然估温度（我们暂无日志）。可行替代：在 L2 参数网格（k、温度）上选与少量真人通关数据秩相关最高的组合（推断）。
- 用「降预算」调 agent 能力有先例（Pac-Man，调 MCTS 模拟时间）。
- 不完全信息：ISMCTS（Cowling 等 2012）在信息集上建树；珠车看不见的只是列里后面的车序，**先用 determinization**（抽样补全后求解、多次投票），必要时再上 ISMCTS（推断）。预算建议的原文数值未找到。
- 方差控制：**公共随机数（CRN）**——比较不同 agent 或同一关的不同加难变体时用同一批种子，差值方差更小；收益取决于两边结果在同一种子上的相关性。
- 局数：胜率标准误 √(p(1−p)/n)，n = 100、p = 0.5 时约 ±5%；要分辨 5% 的档距需要更多局数。

**以模拟胜率为生成目标**

- Search-based PCG 以 agent 模拟结果为适应度是成熟范式（如 Goldspinner）；「带噪声的胜率作目标」的专门文献未找到。推断做法：适应度 = |估计胜率 − 目标|；候选先用少局数筛选，接近目标的再加局数复核；同一批比较用 CRN。
- 目标分档：业界用真人通关率或通关所需尝试次数；「按模拟胜率分布的分位数切档、再用少量真人数据校准」没有专门出处，作为我们自己的设计。

**开源**

| 项目 | 语言 / 许可 | 可借鉴 |
| --- | --- | --- |
| fogleman/rush | Go、C++、JS；MIT | Rush Hour 生成、求解、150 万题库，难度按最短解步数筛选 |
| sfranzen/ismcsolver | C++14 header-only；MIT | SO / MO 两种 ISMCTS，可多线程 |
| Cowling 的 ISMCTS 参考实现 | Python 2.7；保留注释即可使用 | 算法参考 |

TypeScript 的成熟 ISMCTS、Sokoban 难度估计器、SudokuExplainer 可用版本均未找到：能借鉴的是算法，代码需要自写，规模不大。

**业界（二手，最低优先级）**：King 设计师用 bot 预测通关率，但 bot 抓不到手感；Playrix 先定难度曲线再改关卡；Royal Match 的循环与休息关来自非官方案例。Peak、Rollic、Voodoo 未找到公开材料。

## 6. 局限

- Jarušek & Pelánek、Gudmundsson 两篇的结果表未读到（PDF 无法解析）；部分结论仅摘要或二手。
- agent 梯队的具体设计与计算预算是推断，需在测试集上实测。

## 引用

- Statistical Modelling of Level Difficulty in Puzzle Games: https://arxiv.org/html/2107.03305v2
- Cowling, Powley, Whitehouse, Information Set MCTS, 2012: https://eprints.whiterose.ac.uk/75048/1/CowlingPowleyWhitehouse2012.pdf
- Seeding for Success: https://arxiv.org/html/2503.02686
- Klein et al., CRN in agent-based simulation: https://ar5iv.labs.arxiv.org/html/2409.02086
- fogleman/rush: https://github.com/fogleman/rush
- sfranzen/ismcsolver: https://github.com/sfranzen/ismcsolver
- Goldspinner: https://ojs.aaai.org/index.php/AIIDE/article/view/12529

- Pelánek, Difficulty Rating of Sudoku Puzzles by a Computational Model, FLAIRS 2011: https://www.fi.muni.cz/~xpelanek/publications/flairs-sudoku.pdf
- Pelánek, Difficulty Rating of Sudoku Puzzles: An Overview and Evaluation, 2014: https://arxiv.org/abs/1403.7373
- Jarušek & Pelánek, What Determines Difficulty of Transport Puzzles?, FLAIRS 2011: https://cdn.aaai.org/ocs/2518/2518-11200-1-PB.pdf
- Gudmundsson et al., Human-Like Playtesting with Deep Learning, IEEE CIG 2018: https://www.Gwern.net/doc/reinforcement-learning/imitation-learning/2018-gudmundsson.pdf
- Poromaa, Crushing Candy Crush, KTH 2017: https://openaccess.library.uitm.edu.my/Record/ndltd-UPSALLA1-oai-DiVA.org-kth-206595
- Roohi et al., Predicting Game Engagement and Difficulty Using AI Players, 2021: https://arxiv.org/abs/2107.12061v1
- Kristensen & Burelli, Difficulty Modelling in Mobile Puzzle Games, 2024: https://arxiv.org/pdf/2401.17436
- Automated Playtesting of Matching Tile Games: https://ar5iv.arxiv.org/html/1907.06570
- Testing match-3 video games with Deep Reinforcement Learning: https://arxiv.org/pdf/2007.01137
- Andelkovic, Using AI to Test the Candy Crush Saga Game（二手）: https://www.stickyminds.com/presentation/using-artificial-intelligence-test-candy-crush-saga-game
- Bockholt, Why is this so hard?（Rush Hour）: https://aalab.cs.rptu.de/gruppe/Former%20Members/bockholt/PDFs/Bockholt_WhyIsThisSoHard.pdf
- Van Assema, 6×6 Rush Hour: https://staff.fnwi.uva.nl/b.bredeweg/pdf/BSc/20132014/VanAssema.pdf
