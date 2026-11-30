# 网格 SVG 提示词模板（珠车 2 画作来源 · LLM-SVG 试验）

给文本模型用。一次调用产出一张 SVG；`{…}` 由管线填。中文版给人看、英文版发给模型（两者等价）。

## 占位

| 占位 | 来源 |
| --- | --- |
| `{W}` `{H}` | 预设尺寸：17×18 / 24×28 / 30×32 / 38×42 / 38×52 |
| `{N}` | 提示词颜色数（区间偏上）：3 / 6 / 8 / 11 / 16 |
| `{RANGE}` | 颜色区间：2–3 / 4–6 / 6–9 / 8–12 / 10–17 |
| `{MODE}` | 17×18 = `single`（单主体、背景透明）；其余 = `scene`（铺满） |
| `{SHARE}` | 单色面积上限：single 70%（按珠子数），scene 35%（按格数） |
| `{SUBJECT}` | 主题与构图说明（英文，1–3 句；写清近景/远景、主要物体与大致位置） |
| `{PALETTE}` | 调色板键值表（下方固定表，原样贴入） |
| `{FEEDBACK}` | 回改轮才有：上一轮 SVG 原文 + 检查报告（逐条失败项与坐标） |

## 调色板键值表（`{PALETTE}`）

```text
#1c1c22 black      #4a4a55 dark gray   #9a9aa3 gray        #f5f4ee white
#f3dfae cream      #f6b48f peach       #be8c58 tan         #8a5530 brown
#4e2e1c dark brown #e0332e red         #8c1f2a maroon      #f27ba6 pink
#f9c3d3 light pink #f58a1f orange      #f9d22b yellow      #a6d63c lime
#3caa4a green      #1f6b3a dark green  #2bb3a8 teal        #69c3f0 sky blue
#2f6fd6 blue       #22327a navy        #8a4cc4 purple      #c4a7e6 lavender
#ca6d3c rust
```

## 英文版（发给模型）

```text
You are a pixel artist drawing a bead-art pattern as an SVG. Each SVG unit is exactly one bead.

CANVAS
- <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}">. No width/height, no transform, no defs, no style, no stroke, no opacity, no gradients, no text.
- {MODE=scene}: The first element is a full-canvas background rect. Every cell must be covered: the picture fills the canvas edge to edge, no transparent cells.
- {MODE=single}: Transparent background. One single simple subject, centered, covering about 55-80% of the canvas, at least 1 empty cell of margin on every side.

COLORS
- Use ONLY fills from the palette table below, written as the exact hex. Use EXACTLY {N} distinct colors in total (allowed range {RANGE}), background included.
- No single color may cover more than {SHARE} of the {MODE=scene ? cells : beads}. Break large areas (sky, ground, walls, water) with a second tone, bands or simple big patterns.
- Two different objects that touch each other (share a cell edge) must have different colors. The same color may be reused for objects that do not touch.

GEOMETRY
- Allowed elements only: <rect>, <polygon>, <circle>, <path> whose d uses only absolute M, L, H, V, Z.
- All coordinates of rect / polygon / path are integers. Circle cx, cy, r may be integers or .5.
- Smallest part is at least 2x2 cells (lines at least 2 cells thick). Prefer axis-aligned rects and 45-degree edges; avoid slivers and 1-cell gaps.
- Later elements paint over earlier ones. Make sure every element remains visible (at least 2 cells) after overlaps.
- Group each object in <g data-obj="short-name">…</g>; shapes of one object go in the same group. The background group is data-obj="bg".

STYLE
- Flat, bold, readable at this tiny size: few big shapes, strong silhouettes, clear foreground/background separation. No faces, eyes, text, logos, characters or brands. No dense dots or noise.

SUBJECT
{SUBJECT}

PALETTE
{PALETTE}

OUTPUT
Only the SVG source, nothing else.

{FEEDBACK: "Your previous SVG failed these checks. Fix them with the smallest changes, keep the composition, output the full corrected SVG:" + report}
```

## 中文版（给人看）

你是像素画师，把珠子画写成 SVG，SVG 的 1 单位 = 1 颗珠子。

- **画布**：`viewBox="0 0 {W} {H}"`，不写 width/height、transform、defs、style、描边、透明度、渐变、文字。
  - 铺满档：第一个元素是整幅背景 rect，每一格都有颜色。
  - 单主体档：背景透明；一个简单主体居中，占画面 55–80%，四周至少留 1 格空。
- **颜色**：只用调色板里的十六进制色；全图恰好 `{N}` 种（区间 `{RANGE}`，含背景）；单色不超过 `{SHARE}`，大面积（天空、地面、墙、水）用第二种色调、条带或大图案打破；**相互接触的两个物体颜色必须不同**，不接触的物体可以同色。
- **几何**：只许 `rect`、`polygon`、`circle`、只含绝对 `M/L/H/V/Z` 的 `path`；rect/polygon/path 坐标全为整数，circle 的 cx/cy/r 可为整数或 .5；最小部件 ≥ 2×2 格，线宽 ≥ 2 格；优先水平竖直与 45° 边；后画的盖住先画的，每个元素被遮挡后仍至少露出 2 格；每个物体放进 `<g data-obj="名字">`，背景组叫 `bg`。
- **风格**：平涂、大块、轮廓分明、前后景分开；不画脸、眼睛、文字、标志、角色或品牌；不画密集小点。
- **主题**：`{SUBJECT}`。
- **输出**：只输出 SVG 源码。
- **回改**：附上一轮 SVG 与检查报告，要求「最小改动修复、保持构图、输出完整 SVG」。

## 检查项（`scripts/check.py`，回改时把失败项原样回填 `{FEEDBACK}`）

| 检查 | 通过条件 |
| --- | --- |
| `syntax` | 只含允许的元素与 path 命令、无非调色板色、坐标整数（circle 可 .5） |
| `colors_in_range` | 栅格化后颜色数在区间内（硬条件）；`colors_eq_N` 只记录 |
| `empty` | 铺满档空格 = 0；单主体档珠子占 45–85% |
| `isolated` | 孤立格（四邻无同色）≤ max(2, 0.5% 格数) |
| `merge` | 不同物体（`data-obj`）同色且四邻接触的对数 = 0 |
| `max_share` | 单色占比 ≤ `{SHARE}` |
| `low_conf` | 低置信格（4×4 子采样众数占比 < 0.6）≤ 3% 格数 |
| `hidden` | 每个物体至少露出 2 格 |
