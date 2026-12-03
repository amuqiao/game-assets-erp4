# RS-15 画作的层叠与点缀：现状度量与提示词优化方向

- 日期：2026-12-04
- 执行：主 agent。做了两件事：一是桌面调研，二是用开发库的 35 张画作原件做离线度量，没有付费调用。
- 附件：[assets/artwork-texture/](assets/artwork-texture/)，内有：
  - `art-metrics.py`：度量脚本，读开发库的 api。
  - `art-metrics.json`：逐张结果。
  - `art-contrast.png`：大块平涂与层叠点缀的 8 张对比图。
  - §6 策略对比实验：`strategy-montage.png`（对比图）、`strategy-results.json`（逐张读数）、`strategy-jobs.txt`（Job 清单）、`rs15-status.py`（状态与手算扩写花费）、`rs15-montage.py`（拼图）。
  - [`strategy-report.html`](assets/artwork-texture/strategy-report.html)：离线报告，图片全部内嵌。每个 Job 一张卡，含珠子画与生图原图、四项读数、扩写计划（画法与点缀）、美术指导构思、各轮 token 与校验、最终提示词、花费；可按模型与策略筛选。由 `rs15-report.py` 从开发库生成。
- 触发：用户 2026-12-04 原话：「我认为画作也很重要，有时候画作会故意设计层叠、点缀，而不是大片同色渲染……是优化提示词，走现有链路还是怎样」。

## 结论

1. **现有画作两极分化，而且现有特征看不出来。** 场景画共 26 张，用两个指标衡量：
   - 「相邻两珠异色比例」（边界密度）在 0.24–0.50 之间；
   - 平均连通块在 4–18 珠之间。

   灯塔海岸、火箭升空、城市夜景、铁路桥落在大块平涂一端（边界 ≈ 0.28，均块 15–18）。海底珊瑚礁、热带雨林、山间瀑布、花园温室落在层叠点缀一端（边界 0.42–0.48，均块 4–6）。B2-0006 的遮挡特征在 26 张上全部饱和：`max_occlusion = 1`，`ceiling_dock = 5`，几乎每色都被遮挡。所以分不出这两类。
2. **大片同色主要是提示词自己要出来的。** 扩写的 system prompt（B2-0005 §3.4.2）原文写着：
   - 「a few LARGE objects」；
   - 「big flat color areas, at least about 3x3 beads each」；
   - 「background split into 2-4 flat bands」；
   - 「no dense dots, speckles, fine textures」。

   拼装句又写「Bold, clearly separated flat color blocks, at least 3x3 blocks each」。这些写法来自 ERP3「模型总比要求画得细」的经验，用意是防碎点。代价是：题材本身不带纹理时（灯塔、火箭、城市），模型就画成平行色带和大色块。题材自带纹理时（花、珊瑚、树叶），同一套提示词也能画出层叠点缀，这一点由数据可见。
3. **层叠与点缀不增加车数，增加的是交错。** 车数 = 每种颜色的 ⌈珠子数 ÷ Smax⌉ 之和，只取决于各色珠子总数，与这些珠子散成几块无关。代价只有两种：
   - 新增「点缀色」：一种珠子很少的颜色，会多出一辆小车，已由 V4 限量。
   - 碎到单珠噪点：十字绣叫「confetti」，业界一致认为是转换质量差的表现。

   所以要的是**成簇的点缀与有图案的大面**，不是噪点。
4. **建议：保留现有链路，改扩写与拼装的提示词，加度量做自动评估与候选择优。** 暂不引入像素专用模型，理由见 §3。

## 1. 度量（离线，开发库 35 张）

| 指标 | 定义 | 场景画范围 |
| --- | --- | --- |
| 边界密度 | 四邻接的珠对中颜色不同的比例 | 0.24–0.50 |
| 平均块 | 珠子数 ÷ 同色四连通块数 | 4.0–18.3 珠 |
| 最大块占比 | 最大同色连通块 ÷ 珠子数 | 0.06–0.31 |
| 每色块数 | 连通块数 ÷ 颜色数 | 3.8–21.2 |
| 小块数 | ≤ 3 珠的连通块个数（点缀与噪点都在这里） | 27–329 |

各尺寸内部都覆盖了整个范围（24×28 边界 0.27–0.50，38×52 0.28–0.48），所以差异与尺寸无关，来自题材与画法。

![大块平涂（上）与层叠点缀（下）](assets/artwork-texture/art-contrast.png)

目视：边界 ≥ 0.45 的「热带雨林河流」已开始显得碎。这说明指标要设目标区间，不是越高越好。

## 2. 外部做法

| 来源 | 要点 | 对我们的意义 |
| --- | --- | --- |
| 像素画通行原则（社区教程、Pixel Parmesan 等） | 颜色成簇、不留孤立像素（作细节时例外）；小尺寸不用抖动（看起来像噪点）；描边用相邻色的深色（selective outline）；缩小看可读性 | 点缀要「成簇」，大面靠 2–3 个同族色组成的图案，不靠抖动 |
| 十字绣与拼豆图案生成（confetti） | 孤立单针叫 confetti，来自噪声与抖动，常见修法是减色、去抖动、手工把孤立格并入周围色 | 小块数要有上限；规范化已不做抖动 |
| 生图提示词指南（GPT Image、SD、Midjourney 类） | 先定分辨率与调色板；模型默认画平滑渐变，要明令禁止；太细就要求更简单的风格；后处理用最近邻缩小和量化 | 现有拼装句已覆盖；缺的是「每块大面用什么图案」这一层 |
| Retro Diffusion（RD Plus） | 原生像素网格，可传调色板图（`input_palette`），64–384 px，约 0.06 USD 一张（第三方价格页，未见官方定价） | 解决的是网格对齐与调色板，不直接解决层叠；要新增供应商（ADR-0004、ADR-0019 门槛），单价约为现在的 7 倍 |
| Pixelated Image Abstraction（Gerstner 等 2012）、SD-πXL（SIGGRAPH Asia 2024） | 学术上把「降分辨率 + 限调色板」当作联合优化 | 我们的切格投票 + CIEDE2000 量化属于同一类做法，不是瓶颈 |

## 3. 三条路线对比

| 路线 | 做法 | 成本 | 风险 | 判断 |
| --- | --- | --- | --- | --- |
| A 改提示词（推荐） | 扩写计划给每个大面加「图案 / 纹理」字段（条纹、砖、瓦、波浪、树叶簇、花点、星点、云团），给前景加「打断背景色带」的物体，给点缀写成簇大小（1–3 珠成簇）；删掉「平涂色带」「≥3×3」「no fine textures」这类反向措辞，改为「每块大面由 2–3 个同族色组成图案，点缀成簇，不要单珠噪点」 | 只改文案与 schema；验证约 24 张生图 ≈ 0.2 USD | 模型画得过碎（confetti），靠 B 的度量与择优兜住 | 先做 |
| B 度量 + 择优 | 把 §1 的指标写进画作特征与报告；`candidates > 1` 时按「颜色数达标 → 边界密度落在目标区间 → 保真分」挑；工作台可按指标筛选 | 纯函数，免费 | 区间要按实验数据定，不能拍脑袋 | 与 A 同做，是 A 的自动评估 |
| C 程序化加纹理 | 规范化后对大块同色区域按计划填图案（确定性） | 免费 | 容易显得机械；改了画作数据预处理，要走 B2-0005 改默认值流程 | A 不达标再考虑 |
| D 像素专用模型 | 接 Retro Diffusion 等 | 每张约 0.06 USD + 新供应商 | 授权与商用条款要先确认；不直接针对层叠 | 暂不做，可作 RS-01 第 3 项的对照 |

## 4. 建议的实验（需用户授权付费）

- 主题：开发集 12 个。其中 6 个是平涂倾向的（灯塔、火箭、城市、铁路桥、帆船、热气球），6 个是纹理倾向的（珊瑚、雨林、瀑布、温室、花田、风车）。每个尺寸 3 张。
- 对照：`llm_expand` v2（现行）与 v3（路线 A），每主题各 1 张，`candidates = 1`。
- 自动判定：
  - 准入通过率；
  - 边界密度与平均块的分布；
  - 小块数（防 confetti）；
  - 保真分；
  - 再各出一关，看 `decisions`、`fatal_share`，验证层叠会不会让关卡更有决策。
- 费用：约 24 张 × 0.008 USD ≈ 0.2 USD。扩写按 RS-06 实测每次约 0.001 USD。
- 判定标准：v3 的平涂倾向主题边界密度明显上升，例如中位数从 0.28 升到 ≥ 0.35；同时准入通过率不下降，小块数不暴涨。

## 5. 局限

- 指标只看结构，不看好不好看。画面质量仍要目视或盲评。
- 35 张里有同主题重复（热气球 3 张、风车 2 张等），样本小。
- 「层叠让关卡更有决策」是假设，没有出关数据支持，要在 §4 实验里验证。

## 6. 策略对比实验（2026-12-04，付费）

- 触发：用户「分别采用几种方案，快速出图就用 38*52，然后对比，同时让画作支持策略模式……后面我们可以选择效果好的作为默认」；「我要的扩写不是写死，也不是枚举，而是让模型给我扩写，所以是否应该提供正例」；扩写模型「用 gpt-6.2-sol」「还需要支持 gpt-6.1 terra」；规模「sol、terra 各 16 个」（预算上限 1.5 USD）。
- 做法：四种策略登记进 `prompt_strategy`（B2-0005 §3.3），全部走正式的 `art_generate` Job（DBOS 编排，扩写与生图都是子 Job，带证据与花费）。38×52、P = 20、`candidates = 1`；主题灯塔海岸、火箭升空、城市夜景（平涂倾向）与海底珊瑚礁（对照）；每个（模型, 策略, 主题）1 张。生图 `gpt-image-2.5-flare`，扩写 `reasoning_effort: low`。
  - `llm_expand` v2：基线，原样。
  - `llm_layered`：物体加自由文字画法 `look`、顶层加点缀 `accents`，system prompt 附两个完整正例（风车花田、雪山小屋，避开实验主题）。
  - `llm_layered_contrast`：同上，再附两个反例（太平、太碎）并说明错在哪。
  - `llm_art_director`：先要一段美术指导构思（TEXT 子 Job `brief`），再按构思出计划。
- 迭代：sol 第一批里层叠类 v1 有 5 个扩写两轮都不合格——画法写到 100–330 字符（system prompt 没写上限）、「rock face」撞禁词、拼装超 3 200。改 v2（写明长度上限、示例画法压到 ≤ 90 字符、拼装上限 3 800）后重跑这 5 个，全部出图，4 个首轮即合格；terra 全部用 v2。对比图里 sol 列有 v1、v2 混合，标在每格下方。
- 禁词：基线在 sol 上 4 个主题首轮全部被禁词拦下（场景描述写 rock face、shadow face），每个多花一轮扩写。用户裁定「不设禁词」，v3 起 V5 / V7 不再查禁词（B2-0005 §3.4.4）；不画脸与文字仍靠 system prompt 与拼装的负面约束句。本实验的图都是禁词仍在时（v1 / v2）产出的。

![四种策略 × 两个模型](assets/artwork-texture/strategy-montage.png)

| 模型 | 策略 | 出图 / Job | 边界密度中位数 | 平均块中位数（珠） | 保真分中位数 |
| --- | --- | --- | --- | --- | --- |
| gpt-6.2-sol | 基线 `llm_expand` | 4 / 4 | 0.29 | 12.6 | 0.87 |
| gpt-6.2-sol | `llm_layered` | 4 / 6 | 0.35 | 12.0 | 0.85 |
| gpt-6.2-sol | `llm_layered_contrast` | 4 / 4 | 0.37 | 10.2 | 0.82 |
| gpt-6.2-sol | `llm_art_director` | 4 / 7 | 0.31 | 16.4 | 0.86 |
| gpt-6.1-terra | 基线 `llm_expand` | 4 / 4 | 0.32 | 13.6 | 0.83 |
| gpt-6.1-terra | `llm_layered` | 3 / 4 | 0.37 | 11.3 | 0.83 |
| gpt-6.1-terra | `llm_layered_contrast` | 4 / 4 | 0.39 | 9.4 | 0.82 |
| gpt-6.1-terra | `llm_art_director` | 4 / 4 | 0.38 | 10.1 | 0.83 |

（出图 / Job 含 v1 失败后重跑的 Job；terra `llm_layered` 珊瑚礁一张生图留了 9 个空格，准入不过。）

结论：

1. **层叠类策略确实把平涂主题拉开了。** 平涂倾向的三个主题，基线边界密度 0.20–0.33；`llm_layered_contrast` 两个模型都在 0.30–0.42，城市夜景从 sol 基线的 0.20、均块 27 升到 0.38、均块 10。目视多了浪花、云团、岩层、窗格与倒影，没有出现单珠噪点（confetti）。
2. **正例 + 反例最稳。** `llm_layered_contrast` 8 个 Job 全部出图、全部首轮合格，边界密度在两个模型上的分布最窄（terra 0.38–0.41）。只给正例的 `llm_layered` 次之。美术指导两步在 terra 上好，在 sol 上灯塔与火箭的构思偏向「大天空、少图案」，反而更平（0.27、0.24），还多一次调用。
3. **terra 不比 sol 差，价格一半。** terra 层叠类边界密度中位数 0.37–0.39，略高于 sol；sol 推理 token 接近 0（`low` 下几乎不推理），文字更长，更容易超长。
4. **代价**：保真分从基线 0.83–0.87 降到 0.82 左右（图案多，量化损失略大），颜色数都达到 19–20。车数与关卡决策没有在本实验里验证（§5 第 3 条仍是假设）。

花费（扩写按 `usage` 与 ADR-0019 §13 参考价手算，生图取 Job 的 `cost`）：

| 批次 | 扩写 | 生图 | 合计 |
| --- | --- | --- | --- |
| 本节之前（v3 枚举试跑，已撤回） | — | — | 0.017 |
| sol 第一批 16 个 | 0.428 | 0.089 | 0.517 |
| sol 重跑 5 个（v2） | 0.103 | 0.043 | 0.146 |
| terra 16 个 | 0.130 | 0.128 | 0.258 |
| 合计 | | | **约 0.94 USD**（授权上限 1.5） |

局限：每格 1 张，样本小；主题只有 4 个；只测 38×52；sol 列混有 v1 与 v2；指标只看结构，好不好看要目视。默认策略与默认扩写模型待用户选定。

## 参考

- [Pixel art fundamentals（sprite-ai）](https://www.sprite-ai.art/guides/pixel-art-fundamentals)、[Anti-Aliasing Fundamentals for Pixel Artists](https://pixelparmesan.com/anti-aliasing-fundamentals-for-pixel-artists)
- [What is confetti in cross stitch](https://stitchpatternmaker.pages.dev/blog/what-is-confetti-in-cross-stitch)、[Photo to Cross Stitch Pattern](https://pixotter.pages.dev/blog/photo-to-cross-stitch/)
- [Pixel Art Prompts for Sharp Native Sprites](https://www.nemovideo.com/image-prompts/pixel-art-prompts)、[Pixel Art Prompts: Palette, Resolution](https://promptmake.net/blog/pixel-art-ai-prompts)
- [Retro Diffusion api-examples](https://github.com/Retro-Diffusion/api-examples)、[rd-plus on Replicate](https://replicate.com/retro-diffusion/rd-plus)、[Retro Diffusion 调色板博客](https://retrodiffusion.ai/blog/pixel-art-color-palettes)
- [Pixelated Image Abstraction（Gerstner 2012）](https://gfx.cs.princeton.edu/pubs/Gerstner_2012_PIA/Gerstner_2012_PIA_full.pdf)、[SD-πXL](https://arxiv.org/pdf/2410.06236)
