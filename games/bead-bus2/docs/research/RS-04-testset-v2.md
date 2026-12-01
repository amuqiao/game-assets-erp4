# RS-04 测试集 v2：15 张真实生图

- 日期：2026-11-30
- 执行：主 agent 经开发库正式 Job 生产（`theme_record` → `art_generate`，`candidates = 1`，R36）
- 状态：已入库；原图与属性归档在 [assets/testset-v2/](assets/testset-v2/)，后续复测直接用这批原图，不再付费生图

## 1. 目的

给 v2 出关（排布策略对比、性能、规格校准）一套固定的真实画作。每个预设尺寸 3 张，只看生图能否通过准入（用户：「买 2 挑 1 是设置项，这里设置出一张，所以你不需要对比，只需要看是否达标」）。

## 2. 方法

- 主题：主 agent 撰写，17×18 为单物体（留空），其余为场景（铺满）；避开人与动物的脸、成堆小物件、文字与品牌；避开 LLM-SVG 试验（[RS-02](RS-02-llm-svg-trial.md)）画坏的题材（鱼、海岛），保留铁路桥对照。
- 生图：`gpt-image-2.5-flare`，每个主题 1 张；跑完立即切回假供应商。
- 管线：B2-0005 v2（两套构图、颜色超上限才合并到上限、准入）。

| 尺寸 | 标题 | subject_en | style_hint |
| --- | --- | --- | --- |
| 17×18 | 红苹果 | a single red apple with one green leaf on a short stem | bold flat shapes, thick outline |
| 17×18 | 蓝色马克杯 | a blue coffee mug with a white stripe and a round handle | bold flat shapes, thick outline |
| 17×18 | 黄色雨伞 | an open yellow umbrella with a curved brown handle | bold flat shapes, thick outline |
| 24×28 | 红色谷仓 | a red barn with a white door under blue sky on green grass | flat poster style, big simple blocks |
| 24×28 | 热气球 | a striped hot air balloon over rolling green hills, blue sky | flat poster style, big simple blocks |
| 24×28 | 沙漠仙人掌 | a tall green cactus in orange desert sand with a yellow sun | flat poster style, big simple blocks |
| 30×32 | 海上帆船 | a white sailboat on blue sea, sandy beach in front, sunny sky | flat poster style, layered bands |
| 30×32 | 乡间风车 | a brown windmill on a green field with red tulip rows, sky | flat poster style, layered bands |
| 30×32 | 夜晚篝火 | a campfire with logs, purple mountains and pine trees at night | flat poster style, layered bands |
| 38×42 | 雪山小屋 | a wooden cabin with lit windows below snowy mountains, pines | flat illustration, clear foreground and background |
| 38×42 | 森林小溪 | a blue stream winding through a green forest, round trees, sun | flat illustration, clear foreground and background |
| 38×42 | 铁路桥 | a red train crossing a stone bridge over a river, sky, hills | flat illustration, clear foreground and background |
| 38×52 | 城市夜景 | tall city buildings with lit windows by a river under a moon | flat illustration, tall vertical composition |
| 38×52 | 火箭升空 | a white rocket launching into a starry sky, planet, flame | flat illustration, tall vertical composition |
| 38×52 | 灯塔海岸 | a red and white lighthouse on rocks by the sea, sunset sky | flat illustration, tall vertical composition |

## 3. 结果

**准入 15/15，花费 0.0958 USD**（17×18–38×42 每张约 0.0066 USD，38×52 每张约 0.0055 USD）。

| 尺寸（上限） | 画作：颜色数 | 保真分 | 点缀色 |
| --- | --- | --- | --- |
| 17×18（4） | 红苹果 4、蓝色马克杯 3、黄色雨伞 4 | 0.85–0.91 | 0–2 |
| 24×28（8） | 红色谷仓 7、热气球 8、沙漠仙人掌 8 | 0.87–0.89 | 2 |
| 30×32（12） | 海上帆船 8、乡间风车 11、夜晚篝火 9 | 0.80–0.86 | 2–3 |
| 38×42（16） | 雪山小屋 9、森林小溪 9、铁路桥 12 | 0.84–0.87 | 2–3 |
| 38×52（20） | 城市夜景 11、火箭升空 13、灯塔海岸 15 | 0.80–0.89 | 3–6 |

![总览](assets/testset-v2/overview.png)

观察（主 agent 目视，用户未盲评）：

- 15 张都一眼可认，明显好于 RS-02 的 LLM-SVG；铁路桥未出现「河道像路」。
- 细节偏碎：海上帆船的遮阳伞、红色谷仓的门板叉形，在小网格上略乱。
- 大尺寸只用到上限的一半多（38×52 用 11–15 色），通用生图不按要求的颜色数画。
- 画作属性 `ceiling_dock`（车位压力估计）几乎都封顶为 5，对铺满画作没有区分度。

## 4. 首次出关（开发库正式 Job，P1 接通后）

`level_make`：种子 1、8 个候选、出 1 关；17×18 用规格 `easy`，24×28、30×32 用 `dock3`；`ERP4_JOBS_COMPUTE_THREADS = 6`。9 个 Job 都成功，耗时 2–6 分钟。

| 尺寸 | 画作 | 颜色 原件 → N | 车 | 最大座位 | 命中 | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| 17×18 | 红苹果 | 4 → 2 | 14 | 14 | 否 | 目标车位压力 2、关键步数 1，实际 1、0（2 色太易） |
| 17×18 | 蓝色马克杯 | 3 → 3 | 15 | 15 | 否 | 关键步数目标 1，实际 0 |
| 17×18 | 黄色雨伞 | 4 → 2 | 11 | 14 | 否 | 同红苹果 |
| 24×28 | 红色谷仓 | 7 → 5 | 30 | 23 | 是 | |
| 24×28 | 热气球 | 8 → 7 | 31 | 24 | 是 | |
| 24×28 | 沙漠仙人掌 | 8 → 7 | 32 | 24 | 是 | |
| 30×32 | 海上帆船 | 8 → 6 | 32 | 32 | 是 | |
| 30×32 | 乡间风车 | 11 → 9 | 35 | 31 | 是 | |
| 30×32 | 夜晚篝火 | 9 → 7 | 34 | 32 | 否 | 损失 0.02：安全占比 0.856，目标 0.804 超容差 0.05 |

- 9 关目标点完全相同，因为种子都是 1；同规格的多样性来自批量里每关不同的种子（R30、R32）。
- 38×42、38×52 未在开发库出关（单候选数分钟级，见 [RS-03](RS-03-layout-bench.md)）。

## 5. 复用

- 原图：`assets/testset-v2/<size>_<标题>.png`（规范 PNG，一像素一珠），可经 `items:import` 或直接调出关函数使用。
- `artworks.json`：每张的 Job id、件 id（开发库，可能被清）、费用与全部属性。
