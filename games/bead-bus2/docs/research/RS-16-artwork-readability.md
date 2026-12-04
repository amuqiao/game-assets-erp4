# RS-16 画作「认不认得出」：小尺寸可读性的度量与小模型评估

- 日期：2026-12-04
- 执行：主 agent。工作分两部分：
  - 桌面调研：初稿由只读子 agent 检索；用户 2026-12-04 指出「漏掉了引用的文献或者项目链接」后，主 agent 逐条打开原始页面核对，结论与出处见 §2 与文末「参考」，核对不了的明确标出。
  - 离线实验：用开发库里 90 张真实生图原件，全程本机计算，没有付费调用。
- 附件：[assets/artwork-readability/](assets/artwork-readability/)
  - `fetch.mjs`：拉取真实生图原件与对应主题。
  - `cut.ts`：用游戏管线 `assessImage` 把每张原件规整成 6 种铺满网格。
  - `score.mjs`：CLIP 零样本打分。
  - `analyze.py`：汇总与相关系数。
  - `montage.mjs` / `montage.png`：5 个主题 × 原图 + 6 种网格的对照图，格下标 ✓ 或 ✗#名次。
  - `evidence.json`、`grids.json`、`clip.json`：逐张数据。
  - 原图与网格 PNG 没有入库，由前两个脚本重新生成。
- 触发：用户贴来三段外部 AI 关于像素画「清晰度」（细节预算、可读性、小模型）的回答，随后说：「按建议,是否按需开启策略使用,下帮我调研,我不是很懂这个,你来分析调研给我方案」。

## 结论

1. **「清晰度」应当拆成两件事。** 一是画面复杂度：色块多碎、边界多密。代码能算，B2-0005 已记 `edge_density`、`mean_region`。二是可读性：缩到这个格数，人还认不认得出画的是什么。代码算不出可读性。实测中，代码指标在同一尺寸内与「认得出」只是弱相关（见第 4 条）。
2. **尺寸是可读性的第一因素。** 78 张铺满场景原图各切成 6 种网格。CLIP 在 27 个主题里零样本选，选对的比例（top-1）如下：

   | 网格 | 选对比例（「pixel art of」提示） | 语义保真中位 | 保真分中位 |
   | --- | --- | --- | --- |
   | 原图 | 0.99 | 1.000 | — |
   | 12×13 | 0.35 | 0.711 | 0.653 |
   | 17×18 | 0.55 | 0.741 | 0.710 |
   | 24×28 | 0.68 | 0.812 | 0.776 |
   | 30×32 | 0.76 | 0.862 | 0.803 |
   | 38×42 | 0.83 | 0.896 | 0.844 |
   | 38×52 | 0.92 | 0.924 | 0.857 |

   语义保真是网格与原图的 CLIP 图像嵌入余弦。
3. **最小可读尺寸随题材变化很大，而且可以测出来。** 下表取各题材原图本身被认对的样本（括号里是样本数）：

   | 题材 | 最小可读尺寸（多数样本认对） |
   | --- | --- |
   | 沙漠仙人掌（3/3）、森林小溪（2/2）、乡间风车（2/3）、港口渔船（1） | 12×13 |
   | 向日葵花田（1） | 17×18 |
   | 火箭升空（11/11）、热气球（3/4）、夜晚篝火（2/2）、雪山小屋、雪人与松树 | 24×28 |
   | 灯塔海岸（10/12）、铁路桥（4/4）、海上帆船（2/2）、红色谷仓、秋日树林 | 30×32 |
   | 城市夜景（6/10；24–30 只有 4/10，38×52 才 10/10）、山间瀑布、游乐场摩天轮、热带雨林河流 | 38×42 |
   | 花园温室、沙漠绿洲（各 1） | 38×52 |
   | 海底珊瑚礁（9） | 不稳：30×32 为 5/9，38×42 为 4/9，38×52 为 7/9，是一团纹理 |

   单张样本的题材（如古堡月夜、海边灯塔小屋）在相邻尺寸间会来回翻，表里只按多数归档，不能当阈值。

   规律是：一个大轮廓的题材（仙人掌、火箭）在小格里也认得出；靠大量小物件拼出来的题材（城市、珊瑚礁、温室）要大格。这和 RS-15「层叠点缀」的方向有张力：点缀多，画面耐看，但在小格里最先糊掉。
4. **代码指标能区分不同尺寸，但在同一尺寸内分不出好坏。** 与真题材概率的 Spearman 相关系数：

   | 指标 | 全部网格 | 只看 24×28 | 只看 38×52 |
   | --- | --- | --- | --- |
   | 语义保真（CLIP 嵌入） | 0.74 | 0.48 | 0.33 |
   | 平均色块 | 0.69 | 0.45 | 0.27 |
   | 保真分 | 0.68 | 0.45 | 0.17 |
   | 边界密度 | −0.65 | −0.43 | −0.20 |

   跨尺寸相关高，主要是因为格数本身在变。同一尺寸内只剩 0.2–0.5。所以「挑候选」或「判这张能不能用」时，代码指标不够，要加一个看图的判断。
5. **CLIP 的判断与肉眼一致。** `montage.png` 按 5 个题材排成对照：
   - 火箭在 12–17 格确实看不出；
   - 仙人掌在每种尺寸都一眼可辨；
   - 珊瑚礁在 38×52 也是杂色纹理。

   CLIP 的 ✓ / ✗ 与主 agent 肉眼判断一致。这只是抽查，没有做人工标注集。
6. **小模型可以在本机跑，但要新增运行时依赖。**
   - 模型：`Xenova/clip-vit-base-patch32`（OpenAI CLIP ViT-B/32 的 ONNX 转换版）。模型卡元数据写 `license: mit`[R6]，上游代码仓库是 MIT[R7]。合并模型 q8 约 154 MB；视觉塔约 89 MB，文本塔约 65 MB。
   - **使用范围的风险**：OpenAI 的模型卡写明「Any deployed use case of the model - whether commercial or not - is currently out of scope」；在受限环境、固定类别集合下使用，也要求先做充分的领域内测试[R8]。LAION 复训的 ViT-B/32 模型卡照抄了同一段[R9]。这是模型卡上的使用建议，不是许可条款。本用途是内部工具给画作打参考分，类别集合固定，也只记录不拦截；但需要用户知情，见 §5。
   - 运行：经 `@huggingface/transformers`（onnxruntime-node）在本机 CPU 上跑，约 64 ms 一张，首次下载约 9 分钟。
   - 依赖门槛：接入产品要过 ADR-0004（新增运行时依赖）。
   - 更小的替代 MobileCLIP 不选：仓库里代码是 MIT，但 `LICENSE_MODELS` 限定「exclusively for Research Purposes」，并写明不含「use in any commercial product or service」；`LICENSE_DATA` 是 CC BY-NC-ND 4.0[R10]。视觉塔 int8 约 12 MB 这个体积数取自子 agent 的检索，本次未核对。

## 1. 问题

外部回答提出了三个概念，对应到本仓库如下：

| 外部概念 | 本仓库对应 | 现状 |
| --- | --- | --- |
| 逻辑分辨率 | 画作尺寸 `size`（格数） | 已有，由用户选 |
| 细节预算：多少格能放下多少物体 | 扩写提示词里的物体数与色块要求 | 写死在提示词里，不随尺寸变 |
| 可读性：认不认得出 | 无 | 缺 |

用户要的是：生成一张画作之后，自动知道它在当前格数下认不认得出，而且最好能挑出认得出的那张候选，不让人去试看打分。

## 2. 业界与文献（引用；每条标出处与核对程度）

| 说法 | 出处 | 核对程度 |
| --- | --- | --- |
| 低分辨率识别：彩色图约 32×32 时，人对场景的识别率超过 80%（灰度要 64×64 左右，实验用 15 类场景） | Torralba, Fergus, Freeman，「80 million tiny images」，IEEE TPAMI 30(11):1958–1970，2008[R1] | **未逐字核对**：PDF 能下载，但本机抽不出文字。数字来自检索摘要，Wikipedia 条目[R2]只核实了论文与数据集信息。在核对原文前，只作方向参考，不当依据 |
| 边缘密度与压缩误差是主观「复杂度」评分最强的预测指标（800 张图，每张 30 人评分，单指标相关最高 r = .771）。它们衡量的是「看起来复杂」，不是「认得出」 | Machado 等，「Computerized measures of visual complexity」，Acta Psychologica 160:43–57，2015[R3] | 核对了检索摘要与论文页；「不衡量语义」是本文的推论，与 §结论 4 的实测一致 |
| CLIP 可以不用参考答案、直接给「图—文」对打分，且与人工判断的相关性高于 CIDEr、SPICE（CLIPScore） | Hessel 等，EMNLP 2021，arXiv:2104.08718[R4] | 核对了摘要。原文针对图像描述，用到画作可读性上是本文的类推 |
| 生成低分辨率游戏精灵与地图的研究，用 CLIP ViT-B/32 的图文余弦相似度评估产物 | Merino 等，「The Five-Dollar Model」，AIIDE 2023，arXiv:2308.04052[R5] | 核对了摘要与检索摘要 |
| 本次检索没有找到专门的「像素画可读性」指标或工具 | — | 只是没检索到，不等于不存在 |

初稿还写过「CLIP 受画风、留白影响，绝对分数不可比」，但没有找到出处，已删掉。本文只保留自己的实测：同一网格换提示前缀（「a picture of」与「pixel art of」），top-1 比例就会变（§结论 2），所以只比名次、不设概率阈值。

## 3. 方法

1. **数据。** `fetch.mjs` 从开发库取出大于 200 KB 的生图证据（假供应商的图很小），得到 90 张，覆盖 27 个主题。其中 12 张是 17×18 单主体留白图，不按铺满切，所以：
   - 红苹果、蓝色马克杯、黄色雨伞三题没有进入表 2–4；
   - 用于比较的样本是 78 张铺满场景原图。
2. **切格。** `cut.ts` 直接调用游戏管线 `assessImage`，与正式出图一致：先取景，再做 9 种亚格平移，然后量化。每张原图切成 6 种铺满网格：
   - 4 个 SCENE 预设；
   - 两档更小的自定网格：12×13（最多 8 色）和 17×18（最多 12 色）。
3. **打分。** `score.mjs` 用 CLIP ViT-B/32 q8：
   - 预处理：网格按最近邻放大到约 448 px，原图缩到 448 px；两者都用灰底补成方形，避免中心裁剪切掉上下。
   - 文本提示：27 个主题的 `subject_en` 各配两套提示，「a picture of …」和「pixel art of …」。
   - 记录内容：真题材的名次、softmax 概率、第一名，以及网格与原图的图像嵌入余弦（语义保真）。
4. **分析。** `analyze.py` 输出：
   - 分网格汇总；
   - 分题材的 top-1 比例；
   - 与真题材概率的 Spearman 相关。

## 4. 局限

- **小网格是从为 38×52 生成的原图切出来的。** 如果原图专为小尺寸生成（物体更少、轮廓更大），分数应会更高。因此表 2 是「同一张图缩小」的下界，不等于「专为小尺寸生成」的结果。
- **标签集是封闭的 27 个主题。** 产品里判断时，应换成当前主题对比一组固定的干扰标签，阈值需要重新校准。
- **人工校准只有主 agent 对 5 个题材的肉眼抽查**，没有用户标注。
- **单主体留白图没有测。**
- 每个题材的样本很少，多数题材只有 1–3 张。题材级的「最小可读尺寸」只能作为方向，不能当阈值用。

## 5. 方案（供裁定）

| 层 | 做什么 | 成本 | 开关 |
| --- | --- | --- | --- |
| A. 代码指标 | 继续只记录 `edge_density`、`mean_region`，不拦截 | 已有 | 常开 |
| B. 可读性分 | 每张候选用 CLIP 判断「当前主题 vs 干扰标签」，记录 `readability`（真题材概率或名次），写进报告结论段 | 新增依赖：`@huggingface/transformers`，模型约 150 MB，每张约 0.1 s | 按需：生成参数加一个开关，默认关 |
| C. 用可读性挑候选 | 多候选时把可读性计入挑选；低于阈值时报告标黄，不拦截 | 依赖 B | 跟随 B |
| D. 细节预算进提示词 | 扩写按尺寸给出物体数上限：小格「一个大主体」，大格才允许点缀 | 只改提示词，提示词版本 +1 | 常开 |

推荐顺序：

1. 先做 D：不加依赖，而且直接对准第 3 条结论。
2. 再做 B + C 的按需开关：需要过 ADR-0004 新增依赖。
3. 阈值先只记录、不拦截。积累约 50 张样本，经用户抽查校准后，再决定是否拦截。

是否「按需开启」：B 推荐做成生成参数上的开关，默认关，理由有三：

- 首次要下载约 150 MB 模型；
- 打分会给每张候选增加约 0.1 s；
- 在阈值校准前，它只是参考读数。

校准完成后，如果证明它在挑候选时有用，再改为默认开。

## 6. 裁定与落地

- 用户 2026-12-04 选「D+B 都做」，低分处理选「只记录并标黄」。
- D 已落地为提示词第 5 版（B2-0005 §3.4.1 细节预算表、§3.4.2 可读优先规则、§3.5 主体可读句）；效果未经付费实测，下次付费生图时与第 4 版对照 24×28、30×32。
- B 已落地（2026-12-04），之后按用户要求改为「评审」：默认开、不参与准入与挑选、没测成记「未测」（B2-0005 §3.12）；本节「默认关」的建议因此不再适用。第 6 版提示词起主题原文由代码写入最终提示词（B2-0005 §3.5），避免扩写转述时丢主题。
- B、C 需要把 CLIP 放到平台（游戏服务端只能依赖 `@erp4/sdk`），属于运行时依赖与平台能力的门槛，先出 ADR 草案经用户确认。

## 参考

- [R1] Torralba, Fergus, Freeman. 80 million tiny images. IEEE TPAMI, 2008. <https://people.csail.mit.edu/billf/publications/80_Million_Tiny.pdf>，DOI 10.1109/TPAMI.2008.128
- [R2] Wikipedia：80 Million Tiny Images. <https://en.wikipedia.org/wiki/80_Million_Tiny_Images>
- [R3] Machado et al. Computerized measures of visual complexity. Acta Psychologica 160 (2015) 43–57. <https://cdv.dei.uc.pt/wp-content/uploads/2017/11/mrnscc2015.pdf>，PubMed <https://www.pubmed.gov/26164647/>
- [R4] Hessel et al. CLIPScore: A Reference-free Evaluation Metric for Image Captioning. EMNLP 2021. <https://arxiv.org/abs/2104.08718>，<https://aclanthology.org/2021.emnlp-main.595>
- [R5] Merino et al. The Five-Dollar Model: Generating Game Maps and Sprites from Sentence Embeddings. AIIDE 2023. <https://arxiv.org/abs/2308.04052>，<https://ojs.aaai.org/index.php/AIIDE/article/view/27506>
- [R6] Xenova/clip-vit-base-patch32 模型卡（`license: mit`、`base_model: openai/clip-vit-base-patch32`）. <https://huggingface.co/Xenova/clip-vit-base-patch32>
- [R7] openai/CLIP 仓库 LICENSE（MIT）. <https://github.com/openai/CLIP/blob/main/LICENSE>
- [R8] openai/clip-vit-base-patch32 模型卡「Out-of-Scope Use Cases」. <https://huggingface.co/openai/clip-vit-base-patch32>
- [R9] laion/CLIP-ViT-B-32-laion2B-s34B-b79K 模型卡（`license: mit`，同样的 Out-of-Scope 段）. <https://huggingface.co/laion/CLIP-ViT-B-32-laion2B-s34B-b79K>
- [R10] apple/ml-mobileclip：`LICENSE`（MIT）、`LICENSE_MODELS`（仅限研究用途）、`LICENSE_DATA`（CC BY-NC-ND 4.0）. <https://github.com/apple/ml-mobileclip>
- [R11] Transformers.js（Apache-2.0）. <https://github.com/huggingface/transformers.js>，npm <https://www.npmjs.com/package/@huggingface/transformers>
