# B2-0005：画作数据——采集、清洗与规范化

- 状态：草稿 v2（采集中的提示词扩写已实现，2026-12-01；待讨论见文末）
- 日期：2026-11-30

## 结论

画作是像素画（一格一珠），是出关的「数据集」。链路三段：**采集**（主题 → 大模型扩写成分层场景计划 → 校验 → 由代码拼装最终提示词 → 真实生图，张数 `candidates` 可设 1–4、默认 1，R36、R46）、**清洗**（17×18 去背景并裁剪主体；24×28 及以上铺满、整图入画）、**规范化**（切成预设尺寸的格、量化到 25 色调色板；颜色数多于该尺寸上限时，优先合并「色差小且在画面里不接触」的一对，保留相邻色之间的边界，直到不超上限；少于下限即拒收「颜色不足」）。画作库只存这一份原件；出关时默认不降不合（R44：规格没写颜色区间时 N = 原件颜色数）；规格显式写了颜色区间才按种子取 N、用同一判据合并（现算、不存，R28）。**点缀色不因珠子少而合并**，在出关时成为座位 = 珠子数的单辆车。生成只产五个预设尺寸；颜色区间、列数与单车座位上限 Smax 按预设尺寸给暂定值（§2）。画作不绑定曲线行或档位。

## 背景

- 用户：尺寸早已定好，画作基础数据是像素画；引擎接受 ≤ 64×64，测试与比较只跑五个预设 17×18、24×28、30×32、38×42、38×52。
- 用户裁定（2026-11-30，见 [README](../README.md)「裁定记录」）：
  - 只设单车上限 Smax，不设目标座位（「s 不好设置吧，毕竟图像这个不确定，有可能某个颜色小于 s」）；Smax 暂定 15 / 24 / 32 / 40 / 45（28 太低，竞品也有 35、40）。
  - 点缀色不合并（「是否合并绝不是按照颜色数量来的，某些颜色就是点缀色，只需要保证画作不同颜色在某个区间内就好」）。
  - 17×18 允许留空（单主体提示词、去背景）；24×28 及以上铺满（场景画提示词，背景本身是画面的一种或几种颜色）。
  - 调色板固定 25 色（R24）。
  - 颜色区间：17×18 2–4、24×28 12–16、30×32 12–16、38×42 14–18、38×52 16–20（R43，用户原话「下限不低于 12，38×52 16–20，38×42 14–18，30×32 12–16，24×28 12–16，17×18 2–4」）；提示词颜色数 P 取上限；准入低于下限拒收。
  - 合并判据（R7）：优先合并色差小且不接触的一对，保留相邻色的边界（「是否代表不同的东西不是靠颜色决定的，比如绿色的树叶、绿色的垃圾桶；但是你把相邻的合并了，反而让画更模糊了没有层次感了」）。
  - 提示词按区间上限要求生图，多出的过渡色由合并收回（R25）。
  - 规整颜色数 N 是出关的超参数，不在画作阶段定：画作只存原件（≤ 上限）；每次出关由种子取 N 并现算合并（R28、R30）；首版只合并颜色，不镜像、不换色（R29）。
  - 颜色少于区间下限（R8）：拒收并报告「颜色不足」，提示换主题或换尺寸。
- 来源经验（ERP3 的 D3-56、D3-57、D3-70）：提示词经验「模型总比要求画得细，只要格数的一部分（一个画格约 2×2 颗珠子）；描边一整格粗；无五官、无密集小点与孔洞；小档只画单个简单物体；铺满档按档位写背景，物体少而大，交错靠带图案的背景与物体叠压」；品红抠像背景、铺满档取图中心裁切、多种切法取像素一致率最高。
- v1 的 RS-04 实测：现行模板 15/15 过准入，但大尺寸只用到上限的一半多（38×52 用 11–15 色，38×42 用 9–12 色），通用生图不按要求的颜色数画；画面偏简单、`ceiling_dock` 几乎都封顶，对铺满画作没有区分度（[RS-04](../research/RS-04-testset-v2.md)）。把「画什么、分几层、每层用哪几色」先由文本模型想清楚，生图模型照单作画，是提高复杂度与用色数的直接手段。
- 用户裁定（2026-11-30）：「提示词太简单了，生图的时候需要有提示词调优步骤，而不是按照主题生成，让画面复杂一点」；对大模型扩写方案「直接做 b」；「设置默认扩写模型为 GPT-6-Luna」；扩写首版不计费。
- 文本能力由平台 [ADR-0019](../../../../docs/adr/0019-images-and-cost.md) §8–§15（`texts.generate`）提供；游戏只依赖 `@erp4/sdk`，只能以子 Job 提交 `texts.generate`。
- 管线（`src/server/art/`）已实现背景判定、包围盒裁剪、格内缩投票、CIEDE2000 量化、颜色合并与 25 色调色板。

## 决定

### 1. 主题（采集的输入）

| 属性 | 类型 | 说明 |
| --- | --- | --- |
| `title` | STRING（标题属性，≤ 20 字） | 中文主题，如「红苹果」「海边灯塔」 |
| `subject_en` | STRING（≤ 80） | 英文主体或场景描述，进提示词 |
| `style_hint` | STRING（可选，≤ 80） | 英文风格补充 |

- Job `bead_bus2.theme_record`（免费，人填或预设）；不用 LLM。主题与尺寸、档位无关。
- 预设 10–20 条，分两类：**单物体**（苹果、气球、爱心等轮廓简单者，供 17×18）与**场景**（街景里的交通工具、建筑与天空、风景、图案，供 24×28 及以上）；避开成堆小物件、细密质感、人物与动物的脸。

### 2. 预设尺寸与挂钩的超参数（暂定）

| 预设 | 格数 | 构图 | 生图画布 | 颜色区间 | 估算珠子 | Smax | 估算车数 | 平均座位 | 列数 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `s17x18` | 306 | 留空（单主体） | 1024×1024 | 2–4 | 168–245 | 15 | 12–19 | 约 14 | 3 |
| `s24x28` | 672 | 铺满（场景） | 1024×1024 | 12–16 | 672 | 24 | 30–36 | 约 20 | 3 |
| `s30x32` | 960 | 铺满（场景） | 1024×1024 | 12–16 | 960 | 32 | 33–40 | 约 26 | 4 |
| `s38x42` | 1 596 | 铺满（场景） | 1024×1024 | 14–18 | 1 596 | 40 | 44–54 | 约 32 | 5 |
| `s38x52` | 1 976 | 铺满（场景） | 1024×1536 | 16–20 | 1 976 | 45 | 49–63 | 约 34 | 5 |

- 估算：珠子 = 格数（铺满）或格数 × 55–80%（17×18 留空）；车数 ≈ 珠子 ÷ Smax + 颜色数 × 0.5（逐色向上取整的余量）+ 点缀色数（每色一辆小车，按每图 0–3 种计）。车数列按颜色区间之前的估算值，待按现区间重估（Q5-6）。
- 颜色数对车数的影响有界（R27）：车数 = Σ⌈b_c ÷ Smax⌉，满足 ⌈B ÷ Smax⌉ ≤ 车数 < B ÷ Smax + N；Smax 定基准，颜色数只在其上加，且随每色珠子落在 Smax 倍数的哪一侧跳变（38×52、Smax 45、各色均分：12 色 48 辆、16 色 48 辆、20 色 60 辆）。
- 颜色区间的上限进提示词（改它要重新生图），先定；下限只决定合并能收到多少色，可后定；Smax 只影响出关、不影响画作，可在试玩后再定（R25、R26）。
- 列数：总列数在 3–5 之间，**每个预设尺寸固定一个**（R22）：17×18 3、24×28 3、30×32 4、38×42 5、38×52 5；列数不作为生成搜索变量，也不由规格改。
- 任何车都不超过 Smax，同色座位相差 ≤ 1；点缀色的小车是画面本身决定的。
- **颜色区间、列数、Smax 都是超参数**：颜色区间进提示词与规范化；列数随尺寸固定；Smax 属于规格的结构约束（[B2-0008](0008-metrics-and-specs.md)），这里是每个预设的默认值。
- 铺满意味着只有底边开放、颜色互相遮挡多，难度上限高（v1 诊断：留白连到底边会让颜色从侧面露出）；17×18 留空、遮挡弱，适合作易关。

### 3. 采集：主题 → 扩写 → 校验 → 拼装 → 生图

#### 3.1 来源

画作多来源并存（R23）。不论来源，画作都经 §4 的清洗、规整与准入后才进画作库；来源写进画作属性 `source_kind` 与报告。

| 来源 | 做法 | 地位 |
| --- | --- | --- |
| 通用生图（现状） | 主题 → §3.2–§3.5 的提示词 → `images.generate` | 主路径之一 |
| 外部画作导入 | 人工绘制、开放授权素材，经游戏 Job `bead_bus2.art_import`（P3 新增，LEAF，免费）输入原图，走与通用生图相同的清洗与规整管线（§4）、通过 §5 准入后产出画作件；来源与授权写进件的说明 | 补充路径 |
| 专门的像素画生成模型、大模型写 SVG 等 | 调研中（RS-02 已试 SVG，画坏题材多）；结论回来后再定主路径；接入时只新增一种「采集」，清洗以后不变 | 未定 |

#### 3.2 流程与 Job

```text
bead_bus2.art_generate  (run, PRODUCTION · ORCHESTRATED, paid)
├─ step  plan_input       由主题、预设、P、调色板算出策略输入（纯函数）
├─ 子 Job brief            texts.generate TEXT（仅两步策略 `llm_art_director`：先写美术指导构思，原文交给扩写）
├─ 子 Job expand_1         texts.generate  (exec, 平台, 不计费, 可选子)
├─ step  prompt_1          校验扩写结果 → 合格则拼最终提示词
├─ 子 Job expand_2         texts.generate  (仅当 prompt_1 不合格；附上不合格原因再扩写一次)
├─ step  prompt_2          同 prompt_1；仍不合格 → BEAD_BUS2_PROMPT_INVALID
├─ 子 Job candidate_1      images.generate (exec, 平台, 付费, 可选子)
├─ …
├─ 子 Job candidate_<n>    images.generate      （n = candidates，1–4，并发购买）
├─ step  assess            每张走 §4 管线
├─ step  pick              按「颜色数多 → 保真分高 → 序号小」挑一张（n = 1 时只判达标）
└─ 落件                    画作件：原件 + 属性（含 prompt_strategy / prompt_version）+ 报告（含扩写与最终提示词）
```

- 用语沿用 [B2-0010](0010-production-orchestration.md) §1：**run** = ORCHESTRATED 根；**exec** = LEAF 子 Job；**step** = run 内的检查点。
- 参数：`theme`、`size`（预设，决定用哪套模板与提示词颜色数 P）、`candidates`（生图张数 1–4，默认 1，R46）、`prompt_strategy`（封闭枚举，见 §3.3 的表，默认 `llm_expand`；Job 参数，调优时可在同一开发库并排跑多种策略）。`art_select` 的证据上限随 `candidates` 为 4 张。
- 一次扩写供全部候选共用：候选之间只比生图结果，提示词相同才可比；想要多样性就多提交几个 `art_generate`。
- 「买 2 挑 1」是设置项：`candidates = 1` 时不挑，只看这一张是否达标，准入不过即失败（R36，用户原话「买 2 挑 1 是设置项，这里设置出一张，所以你不需要对比，只需要看是否达标」）。准入通过的候选按「颜色数多（可合并的余地大）→ 保真分高 → 序号小」挑一张；都不通过 → `BEAD_BUS2_ARTWORK_NOT_ADMITTED`，`detail` 逐张写差在哪条。
- 重跑：已成功的子 Job 复用；`expand_*` 成功后不再扩写，`candidate_*` 成功后不重买（ADR-0015、ADR-0019）。`texts.generate` 没有「只买一次」台账（ADR-0019 §13）：扩写子 Job 自身崩溃恢复或被人工重试时会**重新请求**，结果可能与上次不同；一旦成功，其结果作为子 Job 结果被复用，后续步骤只读这份结果。
- `template` 策略不提交 `expand_*`，直接进 `candidate_*`。
- `art_generate` 的调用闭包含 `texts.generate`，受理时平台检查本游戏已设置扩写供应商（`TEXT_PROVIDER_NOT_SET`，ADR-0019 §9），即使选 `template`；开发库与种子脚本需一并设置 `/text-settings`（首选 `FAKE`）。
- `bead_bus2.art_select`（LEAF，免费）：凭已买证据重跑管线，不新增生图。
- `bead_bus2.art_import`（P3 新增，LEAF，免费）：输入外部原图与来源、授权说明，走同一条管线，产出画作件；不调用生图。

#### 3.3 策略接口

`src/server/art/prompt/`：一个接口、按名登记的实现，同 B2-0010 §2 不可达策略的写法。

```ts
interface PromptInput {
  readonly theme: { title: string; subject_en: string; style_hint: string | null };
  readonly size: ArtSize;                 // 预设：格数、构图、画布
  readonly composition: "SUBJECT" | "SCENE"; // 17×18 单主体留空，其余铺满
  readonly colors: number;                // P（颜色区间上限）
  readonly palette: readonly { name: string; hex: string }[]; // 25 色，英文名
}

interface PromptStrategy {
  readonly name: PromptStrategyName;         // 见下表；预留："pixel_model" 等
  readonly version: number;                  // 改 system prompt、schema、拼装、校验任一处即 +1
  /** 两步策略的第一步：要一段文字构思（output.kind = TEXT）；没有这一步的策略不写。 */
  readonly brief?: (input: PromptInput) => TextsGenerateParams;
  /** 要扩写时返回 texts.generate 的参数；不需要时 null。repair 为上一轮不合格原因，brief 为构思原文或 null。 */
  expansion(input: PromptInput, repair: readonly string[] | null, brief: string | null): TextsGenerateParams | null;
  /** 校验扩写结果并拼最终提示词；纯函数。 */
  build(input: PromptInput, output: unknown | null): PromptBuild;
}

type PromptBuild =
  | { ok: true; prompt: string; plan: ScenePlan | null }
  | { ok: false; reasons: readonly string[] };   // 逐条中文原因，进 detail 与报告
```

| 策略 | 做法 | 状态 |
| --- | --- | --- |
| `llm_expand`（默认） | §3.4 扩写 → 校验 → §3.5 拼装 | 已实现 |
| `llm_expand_t03` | 同 `llm_expand`，无推理 + 温度 0.3 | 调优对照（RS-06） |
| `llm_layered` | 计划的每个物体多一句自由文字画法 `look`（≤ 100 字符）、顶层 0–4 条点缀 `accents`；system prompt 去掉「大平涂」措辞，附两个完整正例；拼装把画法写在物体后、点缀另起一行，硬约束句改为「大面是 2–3 个同族色成簇的图案，至少 2×2 块；不抖动、不要单块噪点」；提示词上限 3 800 字符；校验多 V7（画法与点缀非空、不超长、可打印 ASCII） | 对比实验（RS-15） |
| `llm_layered_contrast` | 同 `llm_layered`，正例后再附两个反例（太平、太碎）并说明错在哪 | 对比实验（RS-15） |
| `llm_art_director` | 两步：子 Job `brief` 先写 120–220 词的美术指导构思（层次、每块大面的图案、点缀、配色），扩写的 user 消息带 `art_direction`，按构思出 `llm_layered` 形状的计划；`brief` 失败即 `BEAD_BUS2_PROMPT_EXPAND_FAILED` | 对比实验（RS-15） |
| `template` | §3.6 的两套模板，不扩写 | 已实现，作对照基线 |
| 其他（像素画模型、参考图等） | 调研结论回来后再加 | 未登记；参数枚举里没有就不能选 |

#### 3.4 扩写的输入与输出

##### 3.4.1 输入（user 消息，JSON）

```json
{
  "theme": { "title": "海边灯塔", "subject_en": "a red and white lighthouse on rocks by the sea, sunset sky", "style_hint": "flat illustration, tall vertical composition" },
  "grid": { "width": 38, "height": 52, "blocks": "19x26" },
  "composition": "SCENE",
  "colors": 20,
  "objects": { "background": [3, 4], "midground": [2, 3], "foreground": [1, 3] },
  "palette": [{ "name": "black", "hex": "#1c1c22" }, { "name": "charcoal", "hex": "#4a4a55" }, "…共 25 色"]
}
```

调色板英文名（与 `PALETTE` 键一一对应）：black、charcoal、gray、white、cream、peach、tan、brown、dark brown、red、maroon、pink、light pink、orange、yellow、yellow green、green、dark green、teal、sky blue、blue、navy、purple、lavender、rust。

每层物体数（暂定，铺满按「物体少而大」，随尺寸略增；待讨论 Q5-4）：

| 预设 | P | 背景 | 中景 | 前景 | 合计 |
| --- | --- | --- | --- | --- | --- |
| 17×18（SUBJECT） | 4 | 0 | 0 | 1 个主体（2–4 个部件） | 1 |
| 24×28 | 16 | 2–3 | 1–2 | 1–2 | 4–7 |
| 30×32 | 16 | 2–3 | 1–3 | 1–2 | 4–8 |
| 38×42 | 18 | 2–4 | 2–3 | 1–3 | 5–10 |
| 38×52 | 20 | 3–4 | 2–3 | 1–3 | 6–10 |

扩写请求（`texts.generate` 参数）：`messages` = system（§3.4.2）+ user（上面的 JSON，修正轮再附 `repair` 原因列表）；`output = { kind: "JSON", name: "bead_scene_plan", schema }`（§3.4.3）；`reasoning_effort: low`；**不传 `temperature`**（`gpt-6-luna` 在 `effort ≠ none` 时拒绝该参数，ADR-0019 §11）；`max_output_tokens` 4 000（首轮实测 `usage` 后再定）。

##### 3.4.2 system prompt（`llm_expand` v1，英文）

```text
You plan pictures that will be generated by an image model and then converted into bead art on a small grid
(from 17x18 up to 38x52 beads). Each bead is one flat color from a fixed palette, so the picture must read
clearly at very low resolution.

Given a theme, a grid size, a composition and an exact color count P, produce a scene plan as JSON that
matches the provided schema.

Rules:
- Use exactly P distinct colors, chosen only from the given palette (use the palette names verbatim).
  Spread them across layers: SCENE pictures use every layer; give the background at least two colors.
- Make the picture rich but bold: a few LARGE objects, not many small ones. Respect the object count ranges.
  Objects in front overlap objects behind them; the background itself is split into 2-4 flat bands or areas
  (sky, far hills, water, ground, wall) so that colors stack in depth.
- Every object is made of big flat color areas, at least about 3x3 beads each. Use a darker shade of the same
  hue for outlines or shadows instead of gradients.
- SCENE: fill the whole canvas edge to edge, no empty margin, no border, no frame.
  SUBJECT: one centered subject with 2-4 parts on an empty background; the background is not part of the plan.
- Never include faces, eyes, people, animals with faces, text, letters, numbers, logos, brands, signatures,
  dense dots, speckles, fine textures, thin lines, gradients, soft shading, reflections or tiny details.
- scene_prompt: one English paragraph (at most 700 characters) describing what is where, front to back.
  Do not mention colors by hex, counts of colors, grid sizes or style words; those are added later.
- If a repair list is given, fix every listed problem and keep the rest of the plan.
```

##### 3.4.3 输出 JSON Schema（SCENE，P = 20；由 zod 定义经 `z.toJSONSchema` 生成）

```json
{
  "type": "object", "additionalProperties": false,
  "required": ["layers", "color_plan", "scene_prompt", "avoid"],
  "properties": {
    "layers": {
      "type": "object", "additionalProperties": false,
      "required": ["background", "midground", "foreground"],
      "properties": {
        "background": { "type": "array", "minItems": 3, "maxItems": 4, "items": { "$ref": "#/$defs/object" } },
        "midground":  { "type": "array", "minItems": 2, "maxItems": 3, "items": { "$ref": "#/$defs/object" } },
        "foreground": { "type": "array", "minItems": 1, "maxItems": 3, "items": { "$ref": "#/$defs/object" } }
      }
    },
    "color_plan": {
      "type": "array", "minItems": 20, "maxItems": 20,
      "items": {
        "type": "object", "additionalProperties": false,
        "required": ["color", "layer", "role"],
        "properties": {
          "color": { "$ref": "#/$defs/color" },
          "layer": { "type": "string", "enum": ["background", "midground", "foreground"] },
          "role":  { "type": "string", "enum": ["main", "shade", "outline", "highlight", "accent"] }
        }
      }
    },
    "scene_prompt": { "type": "string" },
    "avoid": { "type": "array", "minItems": 0, "maxItems": 8, "items": { "type": "string" } }
  },
  "$defs": {
    "color": { "type": "string", "enum": ["black", "charcoal", "gray", "…25 个英文名"] },
    "object": {
      "type": "object", "additionalProperties": false,
      "required": ["name", "position", "size", "colors", "overlaps"],
      "properties": {
        "name": { "type": "string" },
        "position": { "type": "string", "enum": ["top", "upper", "middle", "lower", "bottom", "left", "right", "center", "full width"] },
        "size": { "type": "string", "enum": ["huge", "large", "medium"] },
        "colors": { "type": "array", "minItems": 1, "maxItems": 4, "items": { "$ref": "#/$defs/color" } },
        "overlaps": { "type": "array", "minItems": 0, "maxItems": 4, "items": { "type": "string" } }
      }
    }
  }
}
```

SUBJECT（17×18）：`layers` 只有 `foreground`（恰 1 个主体，部件 2–4 写进 `name`/`colors`），`color_plan` 的 `layer` 枚举只有 `foreground`，`minItems = maxItems = 4`。物体大小没有 `small`：小物件不进计划。

##### 3.4.4 游戏侧校验（strict 模式管不到的规则；`build` 的 `reasons`）

| # | 规则 |
| --- | --- |
| V1 | `color_plan` 的颜色两两不同，恰 P 种（strict 不支持 `uniqueItems`） |
| V2 | 每个物体的 `colors` ⊆ `color_plan` 的颜色 |
| V3 | SCENE：三层在 `color_plan` 里各至少 1 色 |
| V4 | `accent` 角色 ≤ max(1, ⌊P/4⌋)（点缀色多了出关会冒出一堆单辆小车，§4） |
| V5 | `scene_prompt` 1–700 字符、只含可打印 ASCII；不设禁词（用户 2026-12-04「不设禁词」：整词匹配把 rock face、sign of 一类误判为脸与标志，RS-15 用 gpt-6.2-sol 时 16 个扩写第一轮全被它拦下；不画脸与文字靠 system prompt 与拼装的负面约束句）；`avoid` 每项 ≤ 60 字符 |
| V6 | 物体名不重复（忽略大小写与首尾空白）；`overlaps` 只能引用本计划里的物体名 |
| — | 结构不合 zod：原因写「结构不合：<路径>：<消息>」，与 V1–V6 同列 |

不合格 → 带原因再扩写一次（`expand_2`），仍不合格 → 失败（§3.7）。

#### 3.5 最终生图提示词（确定性拼装，英文，≤ 2 400 字符）

```text
{scene frame}            ← §3.6 模板的构图部分（格数、块数、铺满无边框；单主体与模板构图句相同），不含颜色句
Scene: {scene_prompt}
Layers, back to front: background: {name (position, size)}, …; midground: …; foreground: … (overlapping {overlaps}).
Use exactly {P} distinct colors in total, all flat, only these: {name} {hex} for {layer} {role}, …
Bold, clearly separated flat color blocks, at least 3x3 blocks each, darker same-hue outlines one block thick,
no gradients, no soft shading, no text, no faces or eyes, no dense dots, no tiny details{, avoid: …}.
```

- 颜色句在全文里**第一次**出现「N colors」且 N = P：假供应商 `fake-multi` 按它画 N 色（ADR-0019 §2）。单主体的颜色句为 `… distinct colors for the subject (the background stays plain magenta), all flat, …`。
- 主题原文不进最终提示词（由 `scene_prompt` 承担），避免与计划的层与物体重复或矛盾。
- 拼装与扩写分开：硬约束（颜色数、块大小、禁画项）总由游戏代码写进提示词，不依赖模型是否照抄。
- 拼装结果超过 2 400 字符时作为不合格原因进修正轮，不截断（截断会丢硬约束句）。

#### 3.6 `template` 策略：两套模板（对照基线）

不扩写，直接用下面两套模板，作调优的对照基线（从 `pipeline.ts` 原样搬来，输出与现行逐字节一致）。

单主体（17×18）：

```text
{subject_en}{, style_hint}. Pixel-art style flat icon of a single simple subject for a 17x18 bead grid,
drawn in large blocks (about 9x9 blocks across the whole canvas), centered,
the subject filling about 70% of the canvas with an empty margin on all sides,
on a plain solid magenta (#FF00FF) background: one flat color, no gradient, no shadow, no ground, no frame.
Use exactly {P} distinct flat colors in bold, clearly separated color blocks, no gradients or soft shading,
a dark outline one block thick, no text, no tiny details, no faces or eyes, no dense dots, no holes.
```

场景（24×28 及以上）：

```text
{subject_en}{, style_hint}. Pixel-art style flat scene for a {W}x{H} bead grid, filling the entire canvas edge to edge,
drawn in large blocks (about {⌈W/2⌉}x{⌈H/2⌉} blocks across the whole canvas): a few big objects overlapping
a layered background (far, middle and near bands such as sky, hills, ground or water), no empty space, no border.
Use exactly {P} distinct flat colors in total including the background, every one clearly different from the others:
give the sky, the ground and each main object two or three distinct tones each (light, mid and dark flat areas),
so the whole palette is used; bold, clearly separated color blocks, every color covering a visible area,
no gradients or soft shading, dark outlines one block thick, no text, no tiny details, no faces or eyes, no dense dots.
```

| 占位 | 来源 | 与规范化的关系 |
| --- | --- | --- |
| `{W}x{H}`、块数 | 预设尺寸 | 模型总比要求画得细，只要一半分辨率的「块」；画布按宽高比选 1024×1024 或 1024×1536 |
| `{P}` | 提示词颜色数：该预设区间的上限（17×18 4、24×28 16、30×32 16、38×42 18、38×52 20，暂定；R25、R43） | 生图多给颜色，规范化再合并收到规整颜色数 N；「色块分明、少渐变」从源头减少过渡色 |

场景模板要求「恰好 P 种互相分明的平涂色」「天空、地面、主要物体各用 2–3 个色调」「背景分层（远、中、近）」「每种颜色都占一块看得见的面积」：RS-04 的 15 张里大尺寸只用到上限一半多的颜色，改为这些要求后未经真实生图验证，付费复测见 Q5-2。

#### 3.7 失败语义

| 情形 | 处理 | 码 | 可重试 |
| --- | --- | --- | --- |
| 扩写子 Job 被拒、供应商不可用、超时，或以其他码结束（含取消 `JOB_CANCELED`） | 根失败，未买图；人工重试只重跑扩写子 Job（重新请求） | `BEAD_BUS2_PROMPT_EXPAND_FAILED`（`detail` 带子码） | 是 |
| 扩写收到但不可用（`TEXT_OUTPUT_INVALID`：截断、拒答、非 JSON） | 按不合格处理：提交 `expand_2`（原因写进 repair）；不靠重试同一子 Job（它不带修正原因） | — | — |
| 结构化输出不合 zod schema（strict 失守或模型偏差） | 同上 | — | — |
| 颜色计划越界（V1–V6 任一条） | 同上 | — | — |
| `expand_2` 仍不合格 | 根失败，`detail` 逐轮写两轮原因；重试会复用两次已成功的扩写，结果不变，所以不可重试；重新提交即重新扩写 | `BEAD_BUS2_PROMPT_INVALID` | 否 |
| 生图及之后 | 同 §3.2、§4 | — | — |

- 失败语义只有两类：重新请求能好的（被拒、不可用、超时），和输出本身不合格的（进修正轮）。
- `BEAD_BUS2_PROMPT_INVALID` 失败时 `detail` 逐轮写原因；生图之后的失败（`NO_CANDIDATE`、`ARTWORK_NOT_ADMITTED`、`IMAGE_PURCHASE_HALTED`）在原 `detail` 末尾附一行「提示词：<策略> v<版本>，扩写 N 轮」。
- 新错误码 `BEAD_BUS2_PROMPT_EXPAND_FAILED`、`BEAD_BUS2_PROMPT_INVALID` 写在游戏声明上（ADR-0027）。

#### 3.8 证据、版本与报告

- 画作报告「提示词」一节（放在「提示词颜色数」之后、各候选之前）：策略与版本、扩写表（轮次、模型、推理强度、四项 token、校验结果）、每轮扩写 JSON 原样、最终提示词全文。全文在 Job 结果的子 Job 里可查，`detail` 只写摘要。
- 画作属性（产品 `artwork`，§6）新增：

| 属性 | 类型 | 值 |
| --- | --- | --- |
| `prompt_strategy` | ENUM，必填 | `llm_expand` / `template` / `none`（凭证据重选、导入的画作） |
| `prompt_version` | INTEGER，可空，1–1000 | 策略的 `version`；`none` 时为空 |

- 版本号是代码常量：改 system prompt、schema、物体数表、拼装、校验任一处即 +1，同一提交里更新调优记录（§3.10）。
- `art_select`（凭证据重选）不知道原提示词，两个属性记为 `none` 与空；重选不买新图，读回原 Job 要新增读合同，收益小。

#### 3.9 费用

- 扩写首版不计费（ADR-0019 §9、§13）：`texts.generate` 不记到尝试，Job 与生产记录的 `cost` 只含生图。
- 每张画作 = 1 次扩写（不计费）+ `candidates` 次生图。生图单价按 RS-04 实测 0.0055–0.0066 USD；扩写后最终提示词变长（比现行模板多 150–300 token，估），生图单价约升至 0.007–0.008 USD。扩写按 `gpt-6-luna` 参考价约 0.0015 USD / 次（输入 ≤ 2k、输出含推理 ≤ 2.5k 取上沿），只供预算参考。

| 预设 | 生图单价（扩写后） | 每张画作 `candidates = 1`（默认） | 每张画作 `candidates = 2` |
| --- | --- | --- | --- |
| 17×18 | ≈ 0.0074 | ≈ 0.009 | ≈ 0.016 |
| 24×28、30×32、38×42 | ≈ 0.0081 | ≈ 0.010 | ≈ 0.018 |
| 38×52 | ≈ 0.0070 | ≈ 0.009 | ≈ 0.016 |

- 扩写不到总价的 10%；主要增量来自更长的生图提示词。`expand_2` 或扩写重试再各加约 0.0015（不进 `cost`）。
- 开发期累计花费按「生图 `cost` + 扩写 `usage` × 参考价」手算；扩写部分写进调优记录与交付说明。
- 开发期预算：累计 ≤ 5 USD，到 4 USD 停下告知用户；汇总中有 `PENDING` 按未知处理。测试用假供应商与 msw。

#### 3.10 调优闭环

| 项 | 做法 |
| --- | --- |
| 测试集 | RS-04 的 15 个主题（每尺寸 3 个），主题不变；基线 = RS-04 已有原图与读数（`template` 策略，不再付费） |
| 一轮 | 新版本 × 15 主题 × `candidates = 1`，开发库正式 Job；约 0.15 USD / 轮（每轮先经用户授权并给上限，ADR-0039 §3）；一轮的预算见 Q5-5 |
| 读数（每张） | 准入是否通过；原件颜色数与 P 之比；量化后、合并前的颜色数；计划色在原件里实现的比例；保真分；点缀色数；扩写的层数、物体数、`overlaps` 数；画作特征 `occluded_cars`、`trap_potential`、`ceiling_dock`（[B2-0006](0006-artwork-features.md)）；扩写是否用到 `expand_2`；扩写的 `usage`（按参考价手算）与生图的 `cost` |
| 汇总 | 按尺寸分组的中位数与通过率，与基线并排；附总览图 |
| 记录 | `research/RS-05-prompt-expansion.md`（每轮一节，标版本号、模型、日期、花费；原图存 `research/assets/`） |
| 采纳线（暂定） | 准入 ≥ 14/15；24×28 及以上「颜色数 / P」中位数 ≥ 0.8（RS-04 基线约 0.55–0.75）；`occluded_cars` 中位数高于基线；目视可辨认不低于基线。过线才把新版本设为默认，不过线记录原因再改 |
| 模型对照 | 同一版本可加跑 `gpt-5.4-mini` 一轮，判断差距来自提示词还是模型 |

- 扩写的随机性：`reasoning_effort: low`、不传 `temperature`。`effort: none` + 低 `temperature`（如 0.3，更稳定、少推理）作为第一轮调优的对比项（`gpt-6-luna` 只在 `effort = none` 时接受 `temperature`，ADR-0019 §11）。

#### 3.11 测试

| 层 | 测什么 |
| --- | --- |
| unit | 策略输入（P 按 R43、构图按尺寸、物体数表）；schema 生成（SUBJECT / SCENE × 五尺寸，strict 要求：全部 `required`、`additionalProperties: false`、无 `maxLength`/`uniqueItems`）；V1–V6 每条的合格与不合格样例；拼装（确定性、长度上限、第一处「N colors」= P、负面约束句固定）；`template` 与现行输出逐字节一致；`fake-schema` 按本 schema 造的实例能通过校验 |
| integration（游戏 harness） | 假供应商下 `art_generate`：扩写 → 生图 → 落件，属性与报告有扩写；`expand_1` 不合格 → `expand_2` → 成功；两轮都不合格 → `BEAD_BUS2_PROMPT_INVALID` 且没有提交生图；扩写 `TEXT_PROVIDER_UNAVAILABLE` → 根失败、不买图，人工重试后只重新扩写、只买一次图；扩写请求不带 `temperature` / `top_p`，`reasoning_effort` 不为 `none`（不变量：`gpt-6-luna` 不会 400；不断言具体取值，因为它是可调参数） |
| e2e | 主链路一条：`theme_record` → `art_generate`（`FAKE` 扩写 + `fake-multi` 生图）→ 画作件，报告里有「提示词」一节；外部 HTTP 一律 msw，不发真实请求 |

- 重跑复用已成功的扩写与生图是引擎的行为（引擎测试覆盖）；本游戏只测扩写失败后人工重试只重新扩写、只买一次图。

### 4. 清洗与规范化管线（纯函数，`src/server/art/`）

| 步 | 17×18（留空） | 24×28 及以上（铺满） | 拒收条件 |
| --- | --- | --- | --- |
| 1 背景 | 四边主导色（ΔE ≤ 8 同色），全图与它 ΔE ≤ 12 的像素为背景 | 不去背景，背景是画面颜色 | 留空：边缘同色比例 < 70%（背景不纯）。铺满：四边主导色占边缘 ≥ 90% 且为品红或近白（模型画成了单主体留白图） |
| 2 取景 | 主体包围盒，以中心扩到 17:18（不拉伸） | 取图中心按预设宽高比的最大裁切框 | 留空：主体像素 < 画面 4% |
| 3 切格 | 等分 `W × H`，每格内缩 20% 投票：背景过半为空格，否则取最近调色板色的众数（平局取序号小）；与背景 ΔE < 20 的调色板色不参与 | 同左，但没有背景，每格都取颜色（不允许空格） | — |
| | 两者都试若干亚格平移（3×3 种，1/3 格步长），取像素一致率最高的一种 | | |
| 4 收颜色数 | 颜色数 > 该尺寸上限时，按 §4.1 每次合并代价最小的一对，直到 = 上限；已在 [下限, 上限] 内则不合并；**不因珠子少而合并**。出关时再用同一判据合并到 N（R28） | 同左 | 颜色数 < 区间下限：拒收「颜色不足」（§4.2） |
| 5 准入 | 见 §5 | 同左 | 任一条不过 |

#### 4.1 合并判据：色差 × 边界惩罚（R7，公式与系数暂定）

合并到 N 是出关准入里的固定数据预处理，不是可替换组件（[B2-0010](0010-production-orchestration.md) §3）：画作阶段与出关共用同一个 `mergeToN`，出关配置不能换掉它；改判据或系数等于改数据预处理，按改默认值的流程走（对照、RS 报告、用户确认）。

```text
对每对颜色 (a, b)：
  ΔE(a, b)   = 两色的 CIEDE2000 色差（调色板两两 ≥ 12）
  L(a, b)    = a、b 共享的边数（四邻接的格对，一边是 a、一边是 b）
  P(c)       = 颜色 c 的周长（c 的格与「非 c 的格、空格或画框」相邻的边数）
  r(a, b)    = L(a, b) ÷ min(P(a), P(b))          # 接触率 0–1：0 = 不接触，1 = 小的那色被大的整个包住
  代价(a, b) = ΔE(a, b) × (1 + λ · r(a, b))        # λ = 3（暂定）
每轮：取代价最小的一对（同代价取两色珠子总数小的，再取调色板序号小的），
      珠子少的颜色并入珠子多的颜色（结果仍是调色板里已有的那一色），重算 L、周长，
      重复直到颜色数 = 停止值（画作阶段为该尺寸上限；出关阶段为种子取到的 N）
```

- 不接触的两色代价就是色差，最先被合并：它们在画面上不构成明暗过渡，合并只改变某处物体的色相细节。
- 相邻的两色要付边界惩罚：它们的共同边界往往就是明暗过渡或轮廓，是画面的层次；只有色差小到乘上惩罚仍最便宜时才合并。
- 保留珠子多的颜色：改动的格子最少；结果仍在 25 色调色板内。
- 合并明细（每轮的一对、ΔE、r、代价、改动格数）进画作报告。

示例（38×52，示例区间 10–20，停止值 N = 17，量化后 19 色；数值为示意）：

| 候选对 | ΔE | 接触率 r | 代价 = ΔE × (1 + 3r) | 结果 |
| --- | --- | --- | --- | --- |
| 米白 / 浅灰（米白在天空云朵，浅灰在地面石块，不接触） | 13.1 | 0 | 13.1 | 第 1 轮合并：浅灰（珠子少）并入米白 |
| 深蓝 / 藏青（深蓝是车窗，藏青是远处屋顶，不接触） | 14.0 | 0 | 14.0 | 第 2 轮合并：藏青并入深蓝 → 17 色，达到 N，停止 |
| 浅绿 / 草绿（树冠的亮面与暗面，相邻） | 12.8 | 0.45 | 30.1 | 保留：边界是树冠的层次 |
| 棕 / 赭（树干与地面，略有接触） | 15.2 | 0.10 | 19.8 | 保留（本例两轮已够） |

只看色差时第一轮会先合并浅绿 / 草绿（ΔE 最小），树冠的明暗就被抹平；按本判据先合并两对不接触的颜色。

#### 4.2 颜色不足（R8）

下限首版按尺寸固定（R31）；合并（画作阶段与出关阶段）每降一色都把保真分记进报告，攒够数据后再加「按画作测的下限」，有效下限 = max(尺寸下限, 画作下限)。

规范化后颜色数低于该预设区间下限 → 拒收，报告「颜色不足：<实际> 色，<预设> 至少 <下限> 色；请换主题（更多色块的题材）或换更小的尺寸」。不靠拆色、补色凑数。

- 25 色调色板（两两 CIEDE2000 ≥ 12）是固定词表，移植自 ERP3，不扩不缩（R24）；颜色键在画作内按出现顺序取小写字母。
- 点缀色（珠子少的颜色，如眼睛、高光、窗户）原样保留；出关时按 [B2-0007](0007-generation.md) §1 成为一辆座位 = 珠子数的单辆车（不另设小车规则，F2）。
- 每一步读数进画作报告（背景或取景、所选切法与一致率、合并明细、点缀色清单、准入逐条）。

### 5. 准入

| 条件 | 判据 |
| --- | --- |
| 尺寸 | 等于所选预设 |
| 颜色数 | 在该预设区间内 |
| 空格 | 17×18：允许；其余预设：不允许（铺满） |
| 能出珠 | 至少一颗珠子能从底边走出（铺满时恒真） |

保真分（像素一致率）只进报告、不拦截。

### 6. 产品 `artwork`

- 原件：PNG，一像素一珠；空格完全透明，其余像素为调色板颜色、完全不透明。`validate_content` 拒绝半透明与非调色板颜色，核对属性并再准入一次。
- 来源：`theme`（通用生图）；导入的画作没有主题来源。属性：`source_kind`（`generated` / `imported`）、`title`、`size`、`width`、`height`、`beads`、`colors`（原件实际颜色数）、`accent_colors`（珠子数 < 该预设 Smax 的颜色数）、`min_color_beads`、`fidelity`、`prompt_strategy`、`prompt_version`（§3.8），以及特征属性（[B2-0006](0006-artwork-features.md) §5）。

## 理由

- 预设尺寸固定：测试与比较需要可比的基准；画作不随曲线行变网格，一张画作可服务任何规格。
- 只限 Smax、不设目标座位：生图的每色珠子数不可控，目标座位必然遇到小于它的颜色；上限加色内平均分已经保证「不超载、同色均匀」。
- 点缀色不合并：合并是美术判断，按珠子数合并会删掉画面的眼睛、高光等关键细节；规则只需要颜色数在区间内。
- 合并按「色差 × 边界惩罚」：同色不代表同一样东西（绿色的树叶、绿色的垃圾桶），不接触的近色合并几乎不损失画面；相邻色的边界是层次，合并它会让画变糊。
- 24×28 起铺满：格子多时单主体留白会让珠子分布稀、颜色从侧面露出，铺满的场景画既保住画面完整，又给出足够的遮挡与难度空间；17×18 格子少，单主体更易辨认。
- 让文本模型先「设计画面」、再由游戏代码写死硬约束，分工清楚：模型负责多层、多物体、配色分配这些需要想象力的部分；颜色数、块大小、禁画项由代码保证一定出现在提示词里。
- 配色计划只许用调色板色、恰好 P 色，并给出英文名：直接针对 RS-04「只用到一半颜色」的问题，生图模型拿到的是具体颜色清单而不是一个数字。
- 结构化 JSON + 游戏侧校验：越界在生图花钱之前就拦下，修一次的成本约 0.0015 USD。
- 策略模式保留 `template`：调优要有不变的对照，出问题时可一键回到现行做法。

## 备选与放弃理由

| 方案 | 放弃理由 |
| --- | --- |
| 按曲线行选网格长边 8–24 | 用户否定：尺寸已定 |
| 设目标座位 S，按 S 分车 | 用户否定：图像不确定，颜色可能小于 S |
| 每色珠子数下限，不足即并色 | 用户否定：点缀色不能按数量合并 |
| 只看色差（反复合并色差最近的一对） | 不顾边界，常把相邻的明暗两色合掉，画面失去层次 |
| 相邻优先（先合并接触最多的近色） | 正好抹掉明暗过渡与轮廓，画更模糊 |
| 颜色不足时拆色或补色凑数 | 改变画面本意；用户裁定拒收并提示换主题或尺寸 |
| 全部尺寸留空 | 用户裁定 24×28 起铺满 |
| 供应商直接出透明 PNG | 实测画棋盘格；平台未支持（[B2-0015](0015-platform-gaps.md) G3） |
| 只改模板、加长固定句子 | 不同主题需要的分层与物体不同，固定句子做不出「按主题设计的场景」；RS-04 已显示模型不按数字用色 |
| 让文本模型直接写最终生图提示词 | 硬约束可能被改写或遗漏，无法逐条校验；拼装更可控 |
| 每个候选各扩写一次 | 候选间提示词不同就不可比，「买 N 挑 1」变成比两种设计；多花扩写费 |
| 扩写不合格时无限修正 | 成本与时长无上限；两轮仍不合格说明主题或提示词本身有问题，应人工处理 |
| 放宽到「≤ P 色」 | 与 R43「P 取上限」相悖；颜色数靠出关合并往下调（R28、R44） |
| 大模型直接画 SVG / 像素图 | RS-02 已试，画坏题材多；归入 R23「调研中」 |

## 后果与风险

- 铺满后大尺寸珠子数固定在 672–1 976，车数 30–61、3–5 列，求解与度量规模远超 v1 样本（≤ 30 车 4 列），见 [B2-0009](0009-solver.md) 与 [B2-0014](0014-testsets-benchmark-calibration.md) 的性能门槛。
- 点缀色小车让车队座位分布更宽（1 座到 Smax）；小车多时也增加决策数，校准时观察手感。
- 扩写不计费、没有只买一次台账：崩溃或重试会重新请求，可能得到不同的计划；已成功的扩写子 Job 被复用，所以同一个 `art_generate` 里候选看到的提示词总是一致的。
- 每张画作实际花费比现行模板约升 35%（`candidates = 2` 时约 0.013 → 0.018 USD），单价仍在 2 美分以下；扩写约 0.0015 不进 `cost`，生产记录的合计会略低于实际。
- 生图模型不一定照计划用满 P 色；调优闭环用「颜色数 / P」衡量，达不到时再考虑提高 P 或换策略。画面变复杂可能降低保真分与可辨认度；采纳线里把可辨认度与准入放在前面。
- 场景画提示词（§3.4、§3.6）经真实生图验证前，模型可能仍画成单主体留白图（拒收条件已覆盖），需真实生图样板确认。
- 假供应商 `fake-multi`（白底扇形椭圆）只能走留空路径；铺满路径的链路测试需要夹具或扩展假供应商（[B2-0015](0015-platform-gaps.md) N2）。
- `art_generate` 多一个子 Job，开发库要同时设置扩写与生图供应商。

## 待讨论

| # | 问题 | 推荐 | 依据 |
| --- | --- | --- | --- |
| Q5-2 | 场景画提示词（§3.4、§3.6）是否先做真实生图样板 | 先每个铺满尺寸各生 2 张样板给用户看，再定模板 | 场景模板未经实测 |
| Q5-3 | 铺满尺寸「模型画成单主体留白」的判据（四边主导色占边缘 ≥ 90% 且为品红或近白） | 采用（暂定） | 区分场景背景与抠像背景 |
| Q5-4 | 每层物体数表（§3.4.1）与 V4 点缀上限 | 按暂定值先跑第一轮，用 RS-05 读数再调 | 尚未实测 |
| Q5-5 | 调优预算 | 一次授权前 3 轮合计 ≤ 0.6 USD，每轮报告实花（生图取 `cost`，扩写按 `usage` × 参考价手算） | 一轮约 0.15 USD |
| Q5-6 | §2 估算车数列按现颜色区间重估 | 随 Q5-2 样板一并重估 | 车数列按旧估算 |
