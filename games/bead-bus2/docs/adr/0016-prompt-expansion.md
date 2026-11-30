# B2-0016：提示词优化——生图前用大模型扩写

- 状态：已采纳（2026-11-30，R45；用户裁定做「大模型扩写」、默认扩写模型 `gpt-6-luna`、扩写首版不计费，其余按推荐项；2026-12-01 实现，见文末「实施偏差」）
- 日期：2026-11-30
- 依赖平台：[ADR-0042](../../../../docs/adr/0042-text-generation.md)（`texts.generate`，已采纳）

## 结论

- `bead_bus2.art_generate` 在生图前先提交一个 `texts.generate` 子 Job，用 `gpt-6-luna` 把主题扩写成**结构化场景计划**（三层图层、物体清单、恰好 P 色的配色计划、英文场景描述、负面约束），再由游戏代码把计划**确定性地拼成**最终生图提示词，交给 `candidates` 个 `images.generate`。
- 提示词生成是**策略模式**：默认 `llm_expand`；`template`（现行 B2-0005 §3 模板）保留为对照基线；其他（如像素画专用模型）预留。
- 扩写结果与最终提示词写进画作报告；画作属性加 `prompt_strategy`、`prompt_version`。
- 费用：每张画作 = 1 次扩写 + `candidates` 次生图。扩写首版**不计费**（ADR-0042），Job 的 `cost` 只含生图；按参考价实际约 0.001 USD / 次。生图提示词变长后，默认 `candidates = 2` 时生图约 **0.014–0.016 USD / 张画作**（现行约 0.011–0.013），连同扩写实际约 0.016–0.018。
- 每改一版提示词（system prompt、schema、拼装），用 RS-04 的 15 个主题跑一轮，结果写 `research/`，过线才把新版设为默认。

## 背景

- 用户：「提示词太简单了，生图的时候需要有提示词调优步骤，而不是按照主题生成，让画面复杂一点」；对大模型扩写方案「直接做 b」；「设置默认扩写模型为 GPT-6-Luna」（2026-11-30）。
- [RS-04](../research/RS-04-testset-v2.md)：现行模板 15/15 过准入，但**大尺寸只用到上限的一半多**（38×52 用 11–15 色，38×42 用 9–12 色），通用生图不按要求的颜色数画；画面偏简单、`ceiling_dock` 几乎都封顶，对铺满画作没有区分度。
- 现行提示词（B2-0005 §3）只给主题一句话 + 通用约束，模型自己决定画什么，倾向少物体、大块天空地面。把「画什么、分几层、每层用哪几色」先由文本模型想清楚，生图模型照单作画，是提高复杂度与用色数的直接手段。
- 颜色区间与 P（R43，另一 worktree 正在写进 B2-0005）：17×18 2–4、24×28 12–16、30×32 12–16、38×42 14–18、38×52 16–20；提示词颜色数 **P 取上限**：4 / 16 / 16 / 18 / 20。R44：N 默认等于原件颜色数，不合并。调色板固定 25 色（R24）。
- 平台没有文本模型能力，由 ADR-0042 新增；游戏只依赖 `@erp4/sdk`，只能以子 Job 提交 `texts.generate`。

## 决定

### 1. 在 `art_generate` 里的位置

用语沿用 [B2-0010](0010-production-orchestration.md) §1（R35）：**run** = ORCHESTRATED 根；**exec** = LEAF 子 Job；**step** = run 内的检查点。

```text
bead_bus2.art_generate  (run, PRODUCTION · ORCHESTRATED, paid)
├─ step  plan_input       由主题、预设、P、调色板算出策略输入（纯函数）
├─ 子 Job expand_1         texts.generate  (exec, 平台, 不计费, 可选子)
├─ step  prompt_1          校验扩写结果 → 合格则拼最终提示词
├─ 子 Job expand_2         texts.generate  (仅当 prompt_1 不合格；附上不合格原因再扩写一次)
├─ step  prompt_2          同 prompt_1；仍不合格 → BEAD_BUS2_PROMPT_INVALID
├─ 子 Job candidate_1      images.generate (exec, 平台, 付费, 可选子)
├─ …
├─ 子 Job candidate_<n>    images.generate      （n = candidates，1–4，并发购买）
├─ step  assess            每张走 B2-0005 §4 管线
├─ step  pick              按「颜色数多 → 保真分高 → 序号小」挑一张（n = 1 时只判达标）
└─ 落件                    画作件：原件 + 属性（含 prompt_strategy / prompt_version）+ 报告（含扩写与最终提示词）
```

- 一次扩写供全部候选共用：候选之间只比生图结果，提示词相同才可比（待讨论 2）。
- 重跑：已成功的子 Job 复用；`expand_*` 成功后不再扩写，`candidate_*` 成功后不重买（ADR-0015、ADR-0019）。`texts.generate` 没有「只买一次」台账（ADR-0042 首版不计费）：扩写子 Job 自身崩溃恢复或被人工重试时会**重新请求**，结果可能与上次不同；一旦成功，其结果作为子 Job 结果被复用，后续步骤只读这份结果。
- `template` 策略不提交 `expand_*`，直接进 `candidate_*`。
- `art_generate` 的调用闭包含 `texts.generate`，受理时平台会检查本游戏已设置扩写供应商（`TEXT_PROVIDER_NOT_SET`，ADR-0042 §2），即使本次选 `template`；开发库与种子脚本需一并设置 `/text-settings`（首选 `FAKE`）。

`art_generate` 参数：在现有 `theme`、`size`、`candidates` 上加 `prompt_strategy`（封闭枚举，默认 `llm_expand`）。

### 2. 策略接口

`src/server/art/prompt/`：一个接口、按名登记的实现，同 B2-0010 §2 不可达策略的写法。

```ts
interface PromptInput {
  readonly theme: { title: string; subject_en: string; style_hint: string | null };
  readonly size: ArtSize;                 // 预设：格数、构图、画布
  readonly composition: "SUBJECT" | "SCENE"; // 17×18 单主体留空，其余铺满
  readonly colors: number;                // P（R43 上限）
  readonly palette: readonly { name: string; hex: string }[]; // 25 色，英文名
}

interface PromptStrategy {
  readonly name: "llm_expand" | "template";  // 预留："pixel_model" 等
  readonly version: number;                  // 改 system prompt、schema、拼装任一处即 +1
  /** 要扩写时返回 texts.generate 的参数；不需要时 null。repair 为上一轮不合格原因。 */
  expansion(input: PromptInput, repair: readonly string[] | null): TextsGenerateParams | null;
  /** 校验扩写结果并拼最终提示词；纯函数。 */
  build(input: PromptInput, output: unknown | null): PromptBuild;
}

type PromptBuild =
  | { ok: true; prompt: string; plan: ScenePlan | null }
  | { ok: false; reasons: readonly string[] };   // 逐条中文原因，进 detail 与报告
```

| 策略 | 做法 | 状态 |
| --- | --- | --- |
| `llm_expand`（默认） | §3：扩写 → 校验 → 拼装 | 首版实现 |
| `template` | B2-0005 §3 的两套模板，不扩写 | 首版实现（现有代码搬进来），作对照基线 |
| 其他（像素画模型、参考图等） | R23 调研结论回来后再加 | 未登记；参数枚举里没有就不能选 |

### 3. 扩写的输入与输出

#### 3.1 输入（user 消息，JSON）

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

调色板英文名（新增常量，与 `PALETTE` 键一一对应）：black、charcoal、gray、white、cream、peach、tan、brown、dark brown、red、maroon、pink、light pink、orange、yellow、yellow green、green、dark green、teal、sky blue、blue、navy、purple、lavender、rust。

每层物体数（暂定，铺满按「物体少而大」，随尺寸略增）：

| 预设 | P | 背景 | 中景 | 前景 | 合计 |
| --- | --- | --- | --- | --- | --- |
| 17×18（SUBJECT） | 4 | 0 | 0 | 1 个主体（2–4 个部件） | 1 |
| 24×28 | 16 | 2–3 | 1–2 | 1–2 | 4–7 |
| 30×32 | 16 | 2–3 | 1–3 | 1–2 | 4–8 |
| 38×42 | 18 | 2–4 | 2–3 | 1–3 | 5–10 |
| 38×52 | 20 | 3–4 | 2–3 | 1–3 | 6–10 |

扩写请求（`texts.generate` 参数）：`messages` = system（§3.2）+ user（上面的 JSON，修正轮再附 `repair` 原因列表）；`output = { kind: "JSON", name: "bead_scene_plan", schema }`（§3.3）；`reasoning_effort: low`；**不传 `temperature`**（`gpt-6-luna` 在 `effort ≠ none` 时拒绝该参数，ADR-0042 §5）；`max_output_tokens` 4 000（首轮实测 `usage` 后再定）。`effort: none` + 低 `temperature` 作为可选，见待讨论 7。

#### 3.2 system prompt 草案（`llm_expand` v1，英文）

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

#### 3.3 输出 JSON Schema 草案（SCENE，P = 20；由 zod 定义经 `z.toJSONSchema` 生成）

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

#### 3.4 游戏侧校验（strict 模式管不到的规则；`build` 的 `reasons`）

| # | 规则 |
| --- | --- |
| V1 | `color_plan` 的颜色两两不同，恰 P 种（strict 不支持 `uniqueItems`） |
| V2 | 每个物体的 `colors` ⊆ `color_plan` 的颜色 |
| V3 | SCENE：三层在 `color_plan` 里各至少 1 色 |
| V4 | `accent` 角色 ≤ max(1, ⌊P/4⌋)（点缀色多了出关会冒出一堆单辆小车，B2-0005 §4） |
| V5 | `scene_prompt` 1–700 字符、只含可打印 ASCII，不含禁词（face、eye、person、people、text、letter、word、number、logo、brand、sign）；`avoid` 每项 ≤ 60 字符 |
| V6 | 物体名不重复；`overlaps` 只能引用本计划里的物体名 |

不合格 → 带原因再扩写一次（§1 的 `expand_2`），仍不合格 → 失败（§7）。

#### 3.5 最终生图提示词（确定性拼装，英文，≤ 2 400 字符）

```text
{scene frame}            ← B2-0005 §3 模板的构图部分（格数、块数、铺满或留空、背景规则），不含颜色句
Scene: {scene_prompt}
Layers, back to front: background: {name (position, size)}, …; midground: …; foreground: … (overlapping {overlaps}).
Use exactly {P} distinct flat colors in total, only these: {name} {hex} for {layer} {role}, …
Bold, clearly separated flat color blocks, at least 3x3 blocks each, darker same-hue outlines one block thick,
no gradients, no soft shading, no text, no faces or eyes, no dense dots, no tiny details{, avoid: …}.
```

- 颜色句在全文里**第一次**出现「N colors」且 N = P：假供应商 `fake-multi` 按它画 N 色（ADR-0019 §2）。
- 拼装与扩写分开：硬约束（颜色数、块大小、禁画项）总由游戏代码写进提示词，不依赖模型是否照抄。

### 4. 证据与版本

- 画作报告新增「提示词」一节：策略与版本、扩写模型与 `reasoning_effort`、每次扩写的 `usage`（输入、缓存、输出、推理 token；首版不换算金额）、扩写 JSON 原样、校验结果（含 `expand_2` 的修正原因）、最终提示词全文。`art_generate` 失败时这些写进 `detail` 摘要（不含全文，全文在 Job 结果的子 Job 里可查）。
- 画作属性（产品 `artwork`，B2-0005 §6）新增：

| 属性 | 类型 | 值 |
| --- | --- | --- |
| `prompt_strategy` | ENUM | `llm_expand` / `template` / `none`（导入的画作） |
| `prompt_version` | INTEGER，可空 | 策略的 `version`；导入为空 |

- 版本号是代码常量：改 system prompt、schema、物体数表、拼装、禁词任一处即 +1，同一提交里更新调优记录（§6）。
- `art_select`（凭证据重选）不知道原提示词，两个属性记为空、策略记 `none`（待讨论 4）。

### 5. 费用（估算）

扩写首版不计费：`texts.generate` 不记到尝试，Job 与生产记录的 `cost` 只含生图。下表「扩写」列按 ADR-0042「背景」的参考价估算实际花费，只供预算参考。


| 预设 | 生图单价（RS-04 实测） | 加长提示词增量 | 生图单价（扩写后） | 扩写（参考，不计费） | 每张画作实际 `candidates=1` | 每张画作实际 `candidates=2`（默认） |
| --- | --- | --- | --- | --- | --- | --- |
| 17×18 | 0.0066 | +150 token ≈ +0.0008 | ≈ 0.0074 | ≈ 0.0015 | ≈ 0.009 | ≈ 0.016 |
| 24×28、30×32、38×42 | 0.0066 | +300 token ≈ +0.0015 | ≈ 0.0081 | ≈ 0.0015 | ≈ 0.010 | ≈ 0.018 |
| 38×52 | 0.0055 | +300 token ≈ +0.0015 | ≈ 0.0070 | ≈ 0.0015 | ≈ 0.009 | ≈ 0.016 |

- 依据：生图文本输入 5 USD / 百万 token（`gpt-image-2.5-flare`，`modules/images/domain/pricing.ts`，2026-11-30 定价页同值）；最终提示词比现行模板长 150–300 token（估）；扩写按 `gpt-6-luna` 0.10 / 0.50 USD 每百万 token（参考价，ADR-0042「背景」）、输入 ≤ 2k、输出含推理 ≤ 2.5k 取上沿。
- 扩写不到总价的 10%；主要增量来自更长的生图提示词。`expand_2` 或扩写重试再各加约 0.0015（不进 `cost`）。
- 开发期累计花费按「生图 `cost` + 扩写 `usage` × 参考价」手算；扩写部分写进调优记录与交付说明。
- 开发期预算沿用 B2-0005 §3：累计 ≤ 5 USD，到 4 USD 停下告知用户；汇总含 `PENDING` 按未知处理。

### 6. 调优闭环

| 项 | 做法 |
| --- | --- |
| 测试集 | RS-04 的 15 个主题（每尺寸 3 个），主题不变；基线 = RS-04 已有原图与读数（`template` v1，不再付费） |
| 一轮 | 新版本 × 15 主题 × `candidates = 1`，开发库正式 Job；约 0.15 USD / 轮（每轮先经用户授权并给上限，ADR-0039 §3） |
| 读数（每张） | 准入是否通过；原件颜色数与 P 之比；量化后、合并前的颜色数；计划色在原件里实现的比例；保真分；点缀色数；扩写的层数、物体数、`overlaps` 数；画作特征 `occluded_cars`、`trap_potential`、`ceiling_dock`（[B2-0006](0006-artwork-features.md)）；扩写是否用到 `expand_2`；扩写的 `usage`（按参考价手算）与生图的 `cost` |
| 汇总 | 按尺寸分组的中位数与通过率，与基线并排；附总览图 |
| 记录 | `research/RS-05-prompt-expansion.md`（每轮一节，标版本号、模型、日期、花费；原图存 `research/assets/`） |
| 采纳线（暂定） | 准入 ≥ 14/15；24×28 及以上「颜色数 / P」中位数 ≥ 0.8（RS-04 基线约 0.55–0.75）；`occluded_cars` 中位数高于基线；目视可辨认不低于基线。过线才把新版本设为默认，不过线记录原因再改 |
| 模型对照 | 同一版本可加跑 `gpt-5.4-mini` 一轮，判断差距来自提示词还是模型 |

### 7. 失败语义

| 情形 | 处理 | 码 | 可重试 |
| --- | --- | --- | --- |
| 扩写子 Job 被拒、供应商不可用、超时（`TEXT_PROVIDER_REJECTED`、`TEXT_PROVIDER_UNAVAILABLE`、`JOB_TIMEOUT`） | 根失败，未买图；人工重试只重跑扩写子 Job（重新请求） | `BEAD_BUS2_PROMPT_EXPAND_FAILED`（`detail` 带子码） | 是 |
| 扩写收到但不可用（`TEXT_OUTPUT_INVALID`：截断、拒答、非 JSON；平台标可重试，但重试同一子 Job 不带修正原因，所以本编排不重试它） | 按不合格处理：提交 `expand_2`（原因写进 repair） | — | — |
| 结构化输出不合 zod schema（strict 失守或模型偏差） | 同上 | — | — |
| 颜色计划越界（V1–V6 任一条） | 同上 | — | — |
| `expand_2` 仍不合格 | 根失败，`detail` 逐条写两轮原因；重试会复用两次已成功的扩写，结果不变，所以不可重试；重新提交即重新扩写 | `BEAD_BUS2_PROMPT_INVALID` | 否 |
| 生图及之后 | 不变（B2-0005 §3、B2-0010） | — | — |

新错误码 `BEAD_BUS2_PROMPT_EXPAND_FAILED`、`BEAD_BUS2_PROMPT_INVALID` 写在游戏声明上（ADR-0027）。

### 8. 改动面（实现时）

| 位置 | 改动 |
| --- | --- |
| `src/server/art/prompt/`（新） | 策略接口、`llm_expand`（system prompt、zod schema、校验、拼装）、`template`（从 `pipeline.ts` 的 `artPrompt` 搬来）、调色板英文名 |
| `src/server/art/jobs.ts` | §1 的子 Job 与步骤；`prompt_strategy` 参数 |
| `src/server/job-schemas.ts`、模块声明 | 参数、`childTypes` 加 `texts.generate`、新错误码 |
| `src/server/art/report.ts`、`artwork-file.ts` | 报告「提示词」一节、两个新属性 |
| 种子与开发设置 | `/text-settings` 默认 `FAKE` / `fake-schema` |

### 9. 测试

| 层 | 测什么 |
| --- | --- |
| unit | 策略输入（P 按 R43、构图按尺寸、物体数表）；schema 生成（SUBJECT / SCENE × 五尺寸，strict 要求：全部 `required`、`additionalProperties: false`、无 `maxLength`/`uniqueItems`）；V1–V6 每条的合格与不合格样例；拼装（确定性、长度上限、第一处「N colors」= P、禁词不出现）；`template` 与现行输出逐字节一致；`fake-schema` 按本 schema 造的实例能通过校验 |
| integration（游戏 harness） | 假供应商下 `art_generate`：扩写 → 生图 → 落件，属性与报告有扩写；`expand_1` 不合格 → `expand_2` → 成功；两轮都不合格 → `BEAD_BUS2_PROMPT_INVALID` 且没有提交生图；扩写 `TEXT_PROVIDER_UNAVAILABLE` → 根失败、不买图，人工重试后成功；重跑复用已成功的扩写与生图；扩写请求带 `reasoning_effort: low`、不带 `temperature` |
| e2e | 主链路一条：`theme_record` → `art_generate`（`FAKE` 扩写 + `fake-multi` 生图）→ 画作件，报告里有「提示词」一节；外部 HTTP 一律 msw，不发真实请求 |

## 理由

- 让文本模型先「设计画面」、再由游戏代码写死硬约束，分工清楚：模型负责多层、多物体、配色分配这些需要想象力的部分；颜色数、块大小、禁画项由代码保证一定出现在提示词里。
- 配色计划只许用调色板色、恰好 P 色，并给出 hex：直接针对 RS-04「只用到一半颜色」的问题，生图模型拿到的是具体颜色清单而不是一个数字。
- 结构化 JSON + 游戏侧校验：越界在生图花钱之前就拦下，修一次的成本约 0.0015 USD。
- 策略模式保留 `template`：调优要有不变的对照，出问题时可一键回到现行做法。

## 备选与放弃理由

| 方案 | 不选的理由 |
| --- | --- |
| 只改模板、加长固定句子 | 不同主题需要的分层与物体不同，固定句子做不出「按主题设计的场景」；RS-04 已显示模型不按数字用色 |
| 让文本模型直接写最终生图提示词 | 硬约束可能被改写或遗漏，无法逐条校验；拼装更可控 |
| 每个候选各扩写一次 | 候选间提示词不同就不可比，「买 N 挑 1」变成比两种设计；多花扩写费（待讨论 2） |
| 扩写不合格时无限修正 | 成本与时长无上限；两轮仍不合格说明主题或提示词本身有问题，应人工处理 |
| 放宽到「≤ P 色」 | 与 R43「P 取上限」相悖；颜色数靠出关合并往下调（R28、R44） |
| 大模型直接画 SVG / 像素图 | RS-02 已试，画坏题材多；归入 R23「调研中」 |

## 后果与风险

- 每张画作实际花费约升 35%（2 张候选时约 0.013 → 0.018 USD；R46 起默认 1 张，约 0.007 → 0.009 USD），单价仍在 2 美分以下；其中扩写约 0.0015 不进 `cost`，生产记录的合计会略低于实际。
- 扩写不计费、没有只买一次台账：崩溃或重试会重新请求，可能得到不同的计划；已成功的扩写子 Job 被复用，所以同一个 `art_generate` 里候选看到的提示词总是一致的。
- 生图模型不一定照计划用满 P 色；调优闭环用「颜色数 / P」衡量，达不到时再考虑提高 P 或换策略。
- 画面变复杂可能降低保真分与可辨认度；采纳线里把可辨认度与准入放在前面。
- `art_generate` 多一个子 Job，开发库要同时设置扩写与生图供应商。
- 依赖 ADR-0042 采纳并实现；在那之前本篇只能做 `template` 策略的搬迁与接口准备。

## 待讨论

| # | 问题 | 选项 | 推荐 |
| --- | --- | --- | --- |
| 1 | 修正次数 | 0（不合格即失败）/ 1（`expand_2`）/ 2 | **1**：一次修正覆盖大部分偶发偏差，费用上限明确 |
| 2 | 扩写与候选的关系 | 全部候选共用一次扩写 / 每个候选各扩写一次 | **共用**：候选可比，费用低；想要多样性就多提交几个 `art_generate` |
| 3 | `prompt_strategy` 放哪 | Job 参数（每次可选）/ 游戏常量 | **Job 参数，默认 `llm_expand`**：调优时要在同一开发库并排跑两种策略 |
| 4 | `art_select` 的提示词属性 | 记 `none` 与空 / 从原 `art_generate` 读回 | **记 `none` 与空**：重选不买新图，读回原 Job 要新增读合同，收益小 |
| 5 | 每层物体数表与 V4 点缀上限 | 按 §3.1 / §3.4 暂定 | **按暂定先跑第一轮**，用 RS-05 读数再调 |
| 6 | 调优预算 | 每轮单独授权 / 一次授权前 3 轮合计 ≤ 0.6 USD | **一次授权 3 轮 ≤ 0.6 USD**，每轮报告实花（生图取 `cost`，扩写按 `usage` × 参考价手算） |
| 7 | 扩写的随机性设置 | a. `reasoning_effort: low`、不传 `temperature`；b. `effort: none` + `temperature` 0.3（更稳定，少推理） | **先用 a**；第一轮调优同时加跑 b 做对比（`gpt-6-luna` 只在 `effort = none` 时接受 `temperature`，主 agent 2026-11-30 实测，ADR-0042 §5） |

## 实施偏差（2026-12-01，实现时）

待讨论 1–4、7 按推荐项实现（修正 1 次；候选共用一次扩写；`prompt_strategy` 为 Job 参数、默认 `llm_expand`；`art_select` 记 `none`、版本为空；扩写用 `reasoning_effort: low`、不传 `temperature`）；5、6 未动（物体数表与 V4 按暂定值，调优未开始）。与正文不一致处：

| # | 正文 | 实现 | 理由 |
| --- | --- | --- | --- |
| 1 | §3.5 颜色句 `Use exactly {P} distinct flat colors in total, only these: …` | `Use exactly {P} distinct colors in total, all flat, only these: …`；单主体为 `… distinct colors for the subject (the background stays plain magenta), all flat, …` | 假供应商 `fake-multi` 读「N colors」的正则只认 `N (distinct )?colors`，原句读不到；改写后第一处「N colors」= P 才真起作用。`template` 策略逐字节不变（所以它在 `fake-multi` 下仍取哈希色数） |
| 2 | §3.5 构图部分取模板的构图句 | 铺满：只留格数、块数、铺满无边框；模板里「几个大物体叠在分层背景上」一句由 Layers 行代替；单主体与模板构图句相同。主题原文不进最终提示词（由 `scene_prompt` 承担） | 避免与计划的层与物体重复或矛盾 |
| 3 | §3.5 最终提示词 ≤ 2 400 字符 | 超过时作为不合格原因进修正轮，不截断 | 截断会丢硬约束句 |
| 4 | §3.4 V5 禁词、V6 物体名 | 禁词按整词（含复数）匹配，`design`、`signal` 不误伤；物体名比较忽略大小写与首尾空白 | 子串匹配误伤常见词；大小写不同仍是同一物体 |
| 5 | §3.4 结构不合 zod 的原因 | 原因写「结构不合：<路径>：<消息>」，与 V1–V6 同列 | 修正轮能看懂哪里不合 |
| 6 | §7 扩写被拒、不可用、超时 | 扩写子 Job 以其他码结束（含取消 `JOB_CANCELED`）也按 `BEAD_BUS2_PROMPT_EXPAND_FAILED`，`detail` 带子码；只有 `TEXT_OUTPUT_INVALID` 进修正轮 | 失败语义只有两类：重新请求能好的、和输出本身不合格的 |
| 7 | §4 失败时 detail 写摘要 | `PROMPT_INVALID` 的 detail 逐轮写原因；生图之后的失败（`NO_CANDIDATE`、`ARTWORK_NOT_ADMITTED`、`IMAGE_PURCHASE_HALTED`）在原 detail 末尾附一行「提示词：<策略> v<版本>，扩写 N 轮」 | 原 detail 格式不变，只追加 |
| 8 | §4 属性 | `prompt_strategy` 必填（`llm_expand` / `template` / `none`）；`prompt_version` 可空，1–1000 | 导入的画作同样写 `none` |
| 9 | §4 报告 | 「提示词」一节放在「提示词颜色数」之后、各候选之前：策略与版本、扩写表（轮次、模型、推理强度、四项 token、校验）、每轮扩写 JSON 原样、最终提示词 | — |
| 10 | §9 integration「重跑复用已成功的扩写与生图」 | 未单独写用例：已成功子 Job 在重跑时复用是引擎的行为（引擎测试覆盖）；本游戏测了扩写失败后人工重试只重新扩写、只买一次图 | 不重复测平台行为 |
| 11 | §9「扩写请求带 `reasoning_effort: low`」 | 测试只断言「不是 `none`、不带 `temperature` / `top_p`」 | 用户：「测试断言过度设计了，本来就是可调参数」；不变量是 luna 不会 400 |
