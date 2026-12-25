# 38×52 四题实验入参

各独立实验使用相同的题材名，方便按题对照。[series.ts](../README.md#批量实验与审核报告) 每轮读取一份计划。含参考原画的模板需先绑定本机件 ID。先预检，确认设计和预算后再生产。

| 计划 | 任务类型 | 输入与费用 |
| --- | --- | --- |
| [A1 固定网格](A1.json) | `pixel_bus.art_lab_convert` | 自有原画，免费 |
| [A2 PerfectPixel](A2.json) | `pixel_bus.art_lab_perfect` | 自有不透明原画，需本机算法环境，免费 |
| [A3 PixelOE](A3.json) | `pixel_bus.art_lab_pixeloe` | 自有不透明原画，需本机算法环境，免费 |
| [B1 拼豆原画](B1.json) | `pixel_bus.art_lab_bead` | 主体、识别特征、背景。提交后每题请求一次生图 |
| [B2 平涂简笔画](B2.json) | `pixel_bus.art_lab_sketch` | 剪影、动作、色块与背景。提交后每题请求一次生图 |
| [B3 参考图引导](B3.json) | `pixel_bus.art_lab_reference` | 自有原画加说明，提交后每题请求一次生图 |
| [C1 文字直绘](C1.json) | `pixel_bus.art_lab_direct` | 每题一次远端文本生成，直接给出矩阵 |
| [C2 文字绘图指令](C2.json) | `pixel_bus.art_lab_instruct` | 使用 `brief`。提交后每题请求一次文字生成 |
| [C3 观察修订](C3.json) | `pixel_bus.art_lab_refine` | 每题一次初绘、一次修订，共两次远端文本生成 |
| [C6 原格拼豆](C6.json) | `pixel_bus.art_lab_matrix` | 手工用几何图形绘制的四份原创矩阵，按原格输入，不调用模型 |
| [E1 角色配几何背景](E1.json) | `pixel_bus.art_lab_scene` | 自绘角色和背景指令，免费 |

在「参考图」导入四张有权使用的 PNG。将题材名与对应参考图件 ID 写入本地 `materials.json`，例如 `{"宝箱小猪":"…","三明治":"…","小兔看月亮":"…","小龙":"…"}`，把省略号换成各自的 UUID。A1、A2、A3 使用 `original` 读取转换原图，B3 使用 `reference` 请求云端引导。四条路线可共用这份映射文件。B3 会把参考图交给云端服务，须有相应使用权。缺件、重复绑定或多余材料在提交前报错。

```sh
lab=games/pixel-bus/labs/artwork
node "$lab/series.ts" --plan "$lab/subjects/A2.json" --materials var/scratch/games/pixel-bus/materials.json
node games/pixel-bus/labs/artwork/series.ts --plan games/pixel-bus/labs/artwork/subjects/B1.json
```

以上命令只校验参数。提交 C6 也会创建待审核件。重复调参时将计划另存到本地实验目录，修改 `round`，保留 `subject`。在本地计划的 `references` 中填入已标为竞品参考的画作件 ID，仅用于报告展示。仓库不存本机 ID 或竞品图片。

## 对照时看什么

从参考画面反推创作要求，无法由成品确定其原始提示词。以下编号仅用于定位本次研究样本。原格矩阵由手工画形状、排色和描边得到，没有从竞品图片取样或转写。四张均通过技术准入，均未命中 p3 v7 画面区间，留作结构对照，未经人工采用。行均有效色数按每行出现至少两格的颜色计数并在 52 行取均值。

| 题材 | 观察重点 | 参考行均有效色数 | C6 行均有效色数 |
| --- | --- | ---: | ---: |
| 宝箱小猪 · L053 | 前蹄与箱口的遮挡、鼻盘和鼻孔 | 5.79 | 4.38 |
| 三明治 · L150 | 三角外形和横向分层，去掉额外的手和叉子 | 5.54 | 3.58 |
| 小兔看月亮 · L052 | 耳尖、视线与月亮之间的留白 | 4.87 | 3.81 |
| 小龙 · L040 | 小主体和大翼展，眼点、尾巴与几何底纹分开 | 5.71 | 5.87 |

如需回放历史生图，在本地计划的 A1–A3 参数里直接填 `evidence`，不传材料文件。固定原图、颜色上限和题意后再比较结果。竞品参考画作只用来做报告对照。
