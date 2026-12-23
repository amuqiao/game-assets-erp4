# card-lab（卡牌实验）

免费、确定性的卡牌游戏，用来跑通平台主链路：抽卡 → 素材库 → 建册 → 自动分配 → 发布 → 导出。没有真实玩法，不调用任何外部服务。范围见 ADR-0030。册用档位曲线分配算子 `card_curve`，导出用平台的通用 ZIP（本包不声明导出器）；没有试玩器。

## 目录

| 位置 | 内容 |
| --- | --- |
| `module.ts` | `defineGame`：产品、Job、预设、偏好、档位曲线分配算子 |
| `src/shared/` | 两端共用的纯规则：mulberry32、抽卡、协同值、卡组元素、内容文本（不用 `node:*`、`Math.random`、`Date.now`） |
| `src/server/` | 文本内容的编码与 `validate_content`、偏好排名（用到 `TextEncoder`，所以不放 shared） |
| `test/unit/` | 单元测试，只靠 SDK 的 `testing`；`support/` 是测试用的属性校验、档位求值与编排伪造上下文 |

## 产品

| 产品 | 属性（来源） | 来源角色 |
| --- | --- | --- |
| `card` 卡 | `title` 名称（GIVEN，标题属性）；`element` 元素（ENUM，火 / 水 / 土 / 风，GIVEN，关键）；`rarity` 稀有度（ENUM，普通 / 稀有 / 史诗 / 传说，**MEASURED**，关键）；`cost` 费用（INTEGER 0–10，MEASURED，关键）；`power` 攻击（INTEGER 0–20，MEASURED，关键） | — |
| `combo` 组合 | `title`；`synergy` 协同（INTEGER 0–60，MEASURED，关键） | `lead` 主卡（必填）、`support` 辅卡（必填），都是单件 |
| `deck` 卡组 | `title`；`elements` 元素（LIST of ENUM，1–4 个，规范顺序，MEASURED，关键） | `core` 核心组合（必填）、`extra` 补充卡（可选） |

内容：三个产品都是一行 UTF-8 `text/plain`，格式由 `src/shared/cards.ts` 的 `cardText` / `comboText` / `deckText` 定义。没有结构化内容，所以不用 JSON；每个产品都带 `validate_content`，要求内容与属性逐字一致。

## Job

| 类型 | 种类 | 说明 |
| --- | --- | --- |
| `card_lab.card_draw` 抽卡 | 产件，叶子 | 参数 `seed`（可选）、`count`（1–5，默认 1）、`element`（可选）；`max_items: 5`；偏好 `strongest` / `cheapest`，默认 `strongest`；推荐 1 张 |
| `card_lab.combo_make` 组合两张卡 | 产件，叶子 | `inputs: [lead, support]`，参数 `title`、`lead`、`support`（来源角色的同名件引用）；协同 = 主卡攻击 + 辅卡攻击，同元素再加 20 |
| `card_lab.deck_make` 组卡组 | 产件，编排 | `inputs: [core, extra]`，参数 `title`、`themes`（1–4 个元素）、`core`（核心组合，必填）、`extra`（补充卡，可选）；两步 `ctx.step`：`draft`（用 `readOptionalInput` 读补充卡，没选则为空，取主题）与 `settle`（去重并按规范顺序排列元素） |
| `card_lab.card_draw_batch` 批量抽卡 | 批量 | `entry_type: card_lab.card_draw`，`select: MATCHED`（提交时 `target_grade` 必填，由平台加入，游戏参数里不声明）；参数 `seed`（起始种子）、`draws`（1–20 项，每项 `element` 与 `count`）；`plan` 是纯函数，第 i 条的种子为 `seed + i`（对 2^32 取模） |

每个参数都有中文 `title`；元素参数（`element`、`themes` 与 `draws` 的每一项）用 `choice(ELEMENT_TITLES)` 声明，工作台显示「火 / 水 / 土 / 风」而不是键。

## 预设

- `draw_five`「抽 5 张卡」：`{ seed: 1, count: 5 }`，完整参数，每次得到同样的五张。
- `draw_element`「按元素抽卡」：`{ count: 5 }`，`fill: ["element"]`，元素由用户填。

## 偏好

- `strongest` 最强优先：按「攻击 − 费用」从高到低。
- `cheapest` 最便宜优先：按费用从低到高。
- 两者同分都保持抽取顺序（候选的 `index` 小的在前）。

## 档位（`default_grades`）

阶梯从高到低，件归入第一个满足的档。

| 产品 | 档（id，中文） | 条件 |
| --- | --- | --- |
| `card` | `challenge` 挑战 | `rarity` 属于 epic / legendary，**或** `power` ≥ 15 |
| | `casual` 休闲 | `rarity` = rare，**或** `power` ≥ 8 |
| | `starter` 入门 | `rarity` 存在（兜底，卡不会是未分级） |
| `combo` | `ace` 王牌 | `lead.rarity` 属于 epic / legendary |
| | `solid` 稳健 | `lead.rarity` = rare，**或** `synergy` ≥ 35 |
| | `basic` 普通 | `lead.rarity` 存在 |

组合的阶梯是「来源路径」的示例：`lead.rarity` 经来源角色 `lead` 读主卡的稀有度。卡组没有默认阶梯。M3 的曲线按 `challenge` / `casual` / `starter` 循环时，所引用的档位都在这份默认阶梯里。

## 确定性约定

- 随机只来自 `src/shared/random.ts` 的 mulberry32；种子来自参数 `seed`，不填则取 `ctx.seed()`（来自 Job id，重试与重放不变）。同一种子必得同样的结果，测试里钉了一组向量。
- 抽卡每张卡固定消耗四次随机数（稀有度、元素、费用、攻击），不论是否限定元素。所以限定元素只改变卡的元素，同一种子下的稀有度、费用、攻击不变。
- 批量 `plan`、偏好、协同值与卡组元素都是纯函数；排序稳定，同分保持原序。
- 本游戏不读时钟（不用 `ctx.now()`）。

## 测试

`pnpm vitest run --project unit games/card-lab`；类型检查 `pnpm --filter @erp4/game-card-lab typecheck`（含 `src/shared` 的无 Node 类型检查）。

## 分配算子

- `card_curve`「档位曲线」：SDK `curveAllocator` 构造，卡（`card`）的默认算子。曲线 `initial` 为空、`cycle` 为 入门 `starter` → 休闲 `casual` → 挑战 `challenge`（按件存储的档位匹配）：册里第 k 张卡取第 k 行；非目标的卡也占行；推荐优先、再最新，不重复用件；缺货留空并写明缺哪一行（`CURVE_OUT_OF_STOCK`）。只含卡的册不传算子时用它；混有别的产品时平台用 `recommended_first`。
