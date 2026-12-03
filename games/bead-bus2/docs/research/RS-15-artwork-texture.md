# RS-15 画作的层叠与点缀：现状度量与提示词优化方向

- 日期：2026-12-04
- 执行：主 agent。做了两件事：一是桌面调研，二是用开发库的 35 张画作原件做离线度量，没有付费调用。
- 附件：[assets/artwork-texture/](assets/artwork-texture/)，内有：
  - `art-metrics.py`：度量脚本，读开发库的 api。
  - `art-metrics.json`：逐张结果。
  - `art-contrast.png`：大块平涂与层叠点缀的 8 张对比图。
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

## 参考

- [Pixel art fundamentals（sprite-ai）](https://www.sprite-ai.art/guides/pixel-art-fundamentals)、[Anti-Aliasing Fundamentals for Pixel Artists](https://pixelparmesan.com/anti-aliasing-fundamentals-for-pixel-artists)
- [What is confetti in cross stitch](https://stitchpatternmaker.pages.dev/blog/what-is-confetti-in-cross-stitch)、[Photo to Cross Stitch Pattern](https://pixotter.pages.dev/blog/photo-to-cross-stitch/)
- [Pixel Art Prompts for Sharp Native Sprites](https://www.nemovideo.com/image-prompts/pixel-art-prompts)、[Pixel Art Prompts: Palette, Resolution](https://promptmake.net/blog/pixel-art-ai-prompts)
- [Retro Diffusion api-examples](https://github.com/Retro-Diffusion/api-examples)、[rd-plus on Replicate](https://replicate.com/retro-diffusion/rd-plus)、[Retro Diffusion 调色板博客](https://retrodiffusion.ai/blog/pixel-art-color-palettes)
- [Pixelated Image Abstraction（Gerstner 2012）](https://gfx.cs.princeton.edu/pubs/Gerstner_2012_PIA/Gerstner_2012_PIA_full.pdf)、[SD-πXL](https://arxiv.org/pdf/2410.06236)
