# RS-14 复杂报告的展示范式（件详情与出关报告）

- 日期：2026-12-04
- 执行：主 agent（桌面调研 + 对开发库一关的抽屉逐屏截图盘点）
- 代码：main 019eaef（报告三层手风琴、CHART 块、图下可展开数据表）
- 附件：[assets/report-paradigm/](assets/report-paradigm/)（`before/` 改前截图 6 张、`shoot.mjs` 截图脚本）
- 触发：用户 2026-12-03「准入上方的数据表和上面那个图是否重复表达了，hover 才显示，应该直接显示在图上……精测有图有数据表还有全部读数，感觉很乱分不清，你需要站在第一次使用的人的角度」；「有没有复杂报告表单的参考范式，美观的、图文并茂的，借鉴着来做，避免闭门造车」

## 结论

1. **第一次用的人看不懂现在的件抽屉**（实测，「热气球 · regular · 中机制 · #0」一关）：首屏是 45 行属性表，比例显示为 `0.582`；回答「这关好不好」的结论在两屏之后，中间隔着约 700 px 高的试玩预览；全部展开 21 862 px 高。
2. **同一个数反复出现**：精测胜率 58.2% 在属性、结论表、结论图、⑤ 精测图、⑤ 数据表、⑤ 全部读数、⑥ 候选表里出现 7 次，还有 `58.203%` 和 `0.582` 两种写法；③ 摆机制的同一批机制在图、数据表、「逐个机制」表、「分到 / 摆上」表四处；④ 加难图下的数据表 113 行分 3 页，和收起的「逐步明细」重复。
3. **图上的数只在悬停时出现**：柱、点、线都不标值，机制位置图只靠颜色 + 图例区分种类。
4. **业界做法一致**：先判定、再流程、后明细（Lighthouse、GitHub Actions 运行摘要）；第一层只放少数关键指标，次要内容放到下一层独立视图（渐进披露）；图上直接标注、少用图例与悬停（数据可视化指南）；内容多时用步骤条与锚点导航按相关性分区（Ant Design 详情页规范）；叙述与图交替（W&B Reports）。
5. **据此定的规则**（写入 ADR-0023 §2、ADR-0032、ADR-0034 §8 与 B2-0010 §5）：
   - 报告**结论常显、各步一行**：件详情里是结论块加「出关链路」各步（每步一句结果，右侧角标原地展开）；报告整页各步全部展开、锚点跳步。
     （初版是「点一步在抽屉里推入报告详情层」，用户 2026-12-04 试用后：「跳转很突兀，会丢失焦点，还不如放在一屏，可以用角标展开」，改为原地展开——GitHub Actions 步骤、Lighthouse 审计项也是原地展开。）
   - 同一组数据尽量不重复：结论说结论，步骤给依据（用户 2026-12-04：不做硬性要求，不加自动检查）。
   - **图表二选一**：看趋势与对比用图，查具体值用表；图下不再附同数据的数据表。
   - **直接标注**：柱顶标值、点旁标名、折线末端标名与值；点多时只标关键点（区间带、标注线、末点）。
   - **每一步三段**：一句结论（标题后的 summary）→ 一张直接标注的图（有图时）→ 查值用的表（收起）。
   - 术语首次出现附读法；内部 id 不上屏。

## 方法

1. **盘点现状**：开发库关卡「热气球 · regular · 中机制 · #0」，Playwright 1440×900 打开抽屉，默认态逐屏截图，再把全部折叠展开逐屏截图（`shoot.mjs`），逐节记录每个数出现的位置与形式。
2. **桌面调研**：检索 Lighthouse 报告结构、Ant Design 详情页规范与 Pro 模板、数据可视化直接标注、NN/g 渐进披露、GitHub Actions job summaries、W&B Reports，提炼与本报告问题对应的做法（下表）。只读公开文档与介绍，没有读 Lighthouse 渲染器源码、没有做用户测试。
3. **组件选型**（组装优先）：各步用 antd `Collapse`（初版用 `Steps`），锚点导航用 antd `Anchor`，图上标注用 ECharts 自带 `label` / `endLabel` / `markLine` / `markArea`；不自写布局引擎、不引新依赖。

## 参考与对应

| 参考 | 它怎么组织 | 借鉴到哪里 |
| --- | --- | --- |
| Google Lighthouse 报告 | 类别分数 → 核心指标 → 一条条审计（标题 + 一句结论，展开才是明细表）→ 已通过的收起；展示分组在报告数据里声明（`categoryGroups`），渲染器统一画 | 结论块 + 每步一句结果；明细表只在展开后出现；报告只声明分组，前端统一渲染 |
| Ant Design 详情页规范 / Pro 高级详情页 | 「直截了当、层次分明、化繁为简」；内容多时用页签、步骤条、卡片分区与辅助导航 | 出关链路各步原地展开；报告整页顶部用 `Anchor` 跳到某一步 |
| 直接标注（EU 数据可视化指南、amCharts） | 标签直接放在图元旁、颜色同序列；折线标在末端；点密时标签会重叠，只标关键点 | ChartView 的标注规则（见结论 5） |
| NN/g 渐进披露 | 次要内容推迟到下一层视图；第一层只放少数关键指标，点击才下钻 | 各步默认收起只露一句结果，点开才看明细 |
| GitHub Actions 运行摘要 | 运行图 → 每个 job 的摘要 → 逐步日志折叠 | 「排查出关过程」：先看哪一步有问题，再点进那一步 |
| W&B Reports | 叙述段与图组交替 | 每一步「一句结论 → 一张图 → 收起的表」 |

## 改前问题清单（逐节）

| 位置 | 问题 | 改法 |
| --- | --- | --- |
| 抽屉顺序 | 属性墙在最前，预览 ~700 px | 关键属性 → 原件（限高屏高 70%）→ 报告（结论 + 各步原地展开）→ 全部属性（收起）→ 关系 → 记录 |
| 属性 | 比例显示 `0.582` | 声明 `unit: "%"` 的比例按 ×100 显示（ADR-0023 比例约定） |
| 全部图 | 图下数据表与图重复；数值只在悬停时出现 | 去掉图下数据表；直接标注 |
| 结论 | 只有一个点的子弹图与验收表重复；`58.203%` | 删图；表里统一一位小数，加一行读法 |
| ① 准入 | 「被遮挡的颜色」12 行、颜色名 a/d/e、遮挡度全 100% | 一行汇总常显；逐色表留在收起的明细（对抗审查：排查遮挡要用） |
| ③ 摆机制 | 图 + 数据表 + 两张表讲同一批机制 | 图点旁标机制名；两张表合成一张 |
| ④ 加难 | 113 行数据表；评估统计重复目标点 | 删数据表；起点分界标在图上；统计删重复行 |
| ⑤ 精测 | 柱图 + 数据表 + 全部读数三处写 L1/L2/贪心/随机；读数里重复车位余量、规模 | 柱顶标值、高亮 L2；「其他读数」只留图与结论里没有的 |
| ⑥ 挑选 | 3 个点的散点图 + 数据表 + 排序表 | 删图；排序表加快档胜率列 |
| ⑦ 出件 | 「成品」表与属性、步骤摘要重复 | 删掉，只留工作量与生效配置 |
| 全文 | 快测 / 加测 / 精测、`l2 v1`、`peel_round_robin` 无解释 | 结论里一行读法；内部 id 不上屏 |

## 局限

- 桌面调研：读的是公开文档与介绍文章，部分是二手资料（Lighthouse 结构来自官方 scoring 文档与第三方解读，未读渲染器源码）；NN/g 的「第一层 4–6 个指标」是二手教材的建议，只取其方向，不取数字。
- 只盘点了一关（regular · 中机制）；出图报告按同一规则改，未单独盘点。
- 没有用户可用性测试；改后以截图请用户确认。

## 来源

- [Lighthouse scoring](https://github.com/GoogleChrome/lighthouse/blob/d2ec9ffbb21de9ad1a0f86ed24575eda32c796f0/docs/scoring.md)、[Understanding results](https://ethcar.github.io/lighthouse/docs/understanding-results.html)、[Lighthouse 6.0](https://developer.chrome.com/blog/lighthouse-6-0.md.txt)
- [Ant Design 详情页规范](https://ant.design/docs/spec/detail-page-cn)、[Ant Design Pro](https://pro.ant.design/zh-CN/docs/overview)
- [EU Data Visualisation Guide：Direct labelling](https://data.europa.eu/apps/data-visualisation-guide/direct-labelling)、[Axes, grids and legends](https://data.europa.eu/apps/data-visualisation-guide/axes-grids-and-legends)、[amCharts：Labels vs. Legends](https://www.amcharts.com/dataviz-tip-31-labels-vs-legends/)
- [NN/g：Progressive Disclosure](https://nngroup.com/articles/progressive-disclosure/)、[Dashboard Design Principles](https://ljkelly3141.github.io/bi-book/15.4-dashboard-design-principles.html)
- [GitHub：Supercharging GitHub Actions with Job Summaries](https://github.blog/news-insights/product-news/supercharging-github-actions-with-job-summaries/)
- [W&B：Edit a report](https://docs.wandb.ai/guides/reports/edit-a-report)、[Reports gallery](https://docs.wandb.ai/guides/reports/reports-gallery)
