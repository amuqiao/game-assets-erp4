# B2-0003：关卡数据结构与获胜见证

- 状态：草稿 v2（难度属性 `win_rate`、`difficulty_model` 按 R47；机制字段的读取、属性与 `teach_ok` 按 P2，已实现）
- 日期：2026-12-02

## 结论

关卡原件 `pixel-bus-level@2` 内嵌画作、各列车队（车可带一个机制字段）、`level_seed` 与获胜见证。读取器 `src/shared/core/level/format.ts` 严格读取，结构无误后按 5 车位重放见证，不赢即拒收。用于查找、分配和校验的稳定事实登记为关卡属性（§4）。当次生效的规格、验收对照和搜索诊断随件保存在[出关报告](0010-production-orchestration.md#5-报告reportdocument)。

## 背景

- v1 `@1`：无机制字段、带 `wait_capacity`、画作边长 1–32、座位 1–12。v2 规则去掉等待上限（[B2-0002](0002-rules.md)），加四种机制，规则读取器上限 64×64，产品只接收登记尺寸且最大 38×52，座位只受单车上限 Smax 约束（按预设 15–40，[B2-0005](0005-artwork-data.md) §2）。
- 旧格式 D3-03：车字段 `id`、`color`、`seats` 与最多一个机制字段，`pair` 用另一辆的 `id`。v1 已裁定车 id 不存（由「列号-序号」推出），所以双车改用共享标签。
- 分配读取属性和画作来源（[ADR-0023](../../../../docs/adr/0023-products-attributes-grades.md)、[ADR-0026](../../../../docs/adr/0026-albums-allocation-export.md)），属性要覆盖阶梯与分配会用到的全部事实。

## 决定

### 1. 格式

```json
{
  "format": "pixel-bus-level@2",
  "artwork": {
    "width": 17,
    "height": 18,
    "palette": { "a": "#dc322f", "b": "#2aa198", "c": "#f9d22b" },
    "rows": ["....aaaa.........", "..."]
  },
  "columns": [
    [{ "color": "a", "seats": 12 }, { "color": "b", "seats": 11 }, { "color": "c", "seats": 12, "freeze": 4 }],
    [{ "color": "c", "seats": 12, "pair": "p" }, { "color": "a", "seats": 12 }, { "color": "b", "seats": 12, "mystery": true }],
    [{ "color": "b", "seats": 12, "pair": "p" }, { "color": "c", "seats": 11 }, { "color": "a", "seats": 12, "tunnel": 2 }]
  ],
  "level_seed": "1234567890123",
  "witness": [1, 0, 2, 0, 1, 2, 0, 1]
}
```

- 示例只示意机制字段的位置：冰冻、神秘在位置 2（开局位置 ≥ 2），隧道 `tunnel: 2` 在位置 2、前方 2 辆（隧道合法性见下表与 §2 第 3 条）。画作行与座位和未展开，见证为 8 个发车组（9 辆车，双车算一组）；正式关卡以读取器的重放为准。

| 字段 | 约束 |
| --- | --- |
| `format` | 固定 `pixel-bus-level@2` |
| `artwork.width` / `height` | 整数 1–64（生成只产五个预设尺寸，读取放宽以容纳手工关与测试关） |
| `artwork.palette` | 键为单个字母（a–z、A–Y，与全游戏调色板的键同形），值为 `#rrggbb` 且属于全游戏调色板；至少 1 色；同一颜色不重复；每个键在 `rows` 里至少出现一次 |
| `artwork.rows` | `height` 行、每行 `width` 个字符；`.` 为空格，其余为调色板键 |
| `columns` | 1–6 列，每列至少一辆车；车 `{ color, seats, <至多一个机制字段> }`；`seats` 整数 1–64（生成不超过规格的 Smax；珠子数 < Smax 的颜色为单辆车、座位 = 珠子数，F2） |
| 机制字段（一车至多一个） | `freeze`：正整数，冰冻数字的初值（全场每次发车减 1）；`pair`：单个小写字母标签，全关恰两辆车共用；`mystery`：只能为 `true`；`tunnel`：正整数 T，遮罩数字的初值（由规格区间按种子抽定后写入；本列第一排每发走一辆减 1，减到 0 遮罩消失），须 `1 ≤ T ≤ n_col − p`（p = 它前方的车数，p ≥ 1；n_col = 本列车数）；遮罩依次遮住它与其后的车，不装车、不挡发车 |
| `level_seed` | uint64 十进制字符串（A4 重排的种子） |
| `witness` | 列号序列（0 起），每项一个发车组；双车写任一辆所在的列；长度 = 车数 − 双车对数 |

- 车 id 不存，由「列号-序号」推出；字段名 snake_case；原件里不放度量、规格、档位。
- 机制合法性（[B2-0002](0002-rules.md) §3）：双车两辆在相邻列、双车依赖图无环；隧道 `1 ≤ T ≤ n_col − p`、遮挡区间内载车之后的车不带机制（按列的位置区间理解，[B2-0002](0002-rules.md) §3）。机制的出题约束（有效、出场）不在读取时查，由生成器保证、导出时复查（[B2-0013](0013-export-and-handoff.md)）。

### 2. 读取（严格，一次报全）

1. JSON 解析失败 → 一条问题，结束。
2. 结构：缺字段、未知字段、类型与范围、行数与行长、未知颜色键、调色板颜色不在全游戏调色板、同色重复、键未使用、一车多个机制字段、`pair` 标签不是恰好两辆。
3. 合法性：每色珠子数 = 该色座位之和（逐色列差额）；双车相邻且依赖无环；隧道 `1 ≤ T ≤ n_col − p`；见证长度与列号范围。
4. 前三步有问题 → 返回全部问题，不重放。
5. 见证重放：5 个车位、不用道具、归还即时；某步该列不可发（空、冻结、双车另一辆不在队首、空车位不足）→ 拒收并指出第几步与原因。

结果为判别联合 `{ ok: true, level } | { ok: false, problems: [{ path, code, message }] }`；`code` 英文，`message` 中文。问题码包括 `MECHANISM_MULTIPLE`、`PAIR_LABEL`、`PAIR_NOT_ADJACENT`、`PAIR_CYCLE`、`TUNNEL_RANGE`、`WITNESS_NOT_DISPATCHABLE`（`detail` 带原因）。

### 3. 用在哪里

| 调用方 | 用途 |
| --- | --- |
| 关卡产品 `validate_content` | 入库前读取，并核对属性中的「量」与原件一致（§4 标 ★ 的项） |
| 出关落件 | 落件前读回自检，不过即 `PRODUCTION_OUTPUT_INVALID` |
| 导出器 | 逐格读取，问题并入导出问题清单 |
| 试玩器 | 经网关取原件后读取，失败发 `ERROR` |

### 4. 关卡属性（件上，册位筛选使用）

| 组 | 属性 | 类型 | 说明 |
| --- | --- | --- | --- |
| 标识 | `title` | STRING（标题属性） | 「画作 · 规格 · 机制密度」，如「热气球 · 常规 · 中机制」；尺寸是属性，不进名称（用户 2026-12-04「关卡名不要尺寸」）；规格写中文名（内联规格写「自定义」），没有机制（`none`）不写机制密度；不带序号，同名的关靠短码区分（用户 2026-12-04） |
| | `mech_level` | ENUM（`none`、`light`、`medium`、`heavy`、`custom`、`teach`） | 本关生效的机制密度（R51）：叠加参数选的档；按尺寸覆盖为无机制时记 `none`；内联写密度记 `custom`，教学规格记 `teach` |
| | `spec_key` | ENUM（各规格预设，加 `custom`） | 生产时用的规格预设，显示中文名（轻松、常规、难、引入冰冻…）；内联规格记 `custom`（自定义）；叠加机制不改它，机制密度见 `mech_level` |
| | `spec_digest` | STRING | 生效规格的摘要（含难度模型名、版本、难度区间与 ε，[B2-0008](0008-metrics-and-specs.md) §3） |
| | `seed` | INTEGER | 生成种子，凭它与参数复现 |
| 量 ★ | `size` | ENUM（`s17x18`、`s24x28`、`s30x32`、`s38x42`、`s38x52`、`custom`） | 尺寸，显示「24×28」 |
| | `width`、`height`、`beads`、`colors`、`cars`、`columns` | INTEGER | `colors` 为出关合并后的 N；规模量只记录（[B2-0008](0008-metrics-and-specs.md) §1.3） |
| | `steps` | INTEGER | 步数 = 车数 − 双车对数（见证长度） |
| | `colors_source` | INTEGER | 画作原件的颜色数（合并前，R28） |
| | `seat_cap` | INTEGER | 规格的单车上限 Smax（最大、最小、平均座位不设属性：没有阶梯、曲线、导出或筛选用到，车队明细在报告里，用户 2026-12-04） |
| 机制 ★ | `mech_freeze`、`mech_pair`、`mech_mystery`、`mech_tunnel` | INTEGER | 各机制数量（双车按对计） |
| | `mech_kinds`、`mech_total` | INTEGER | 机制种类数与总数（双车按对计；机制密度的名额与它同口径） |
| | `mechanisms` | ENUM 列表 | 出现的机制（教学构成与分配用） |
| 难度 | `difficulty_model` | ENUM（值由登记表 `DIFFICULTY_RULERS`（难度尺子）生成，首版 `l2`） | 量 `win_rate` 的尺子；模型名就是尺子身份（[B2-0008](0008-metrics-and-specs.md) §7.3），胜率只在同一模型内比较 |
| | `difficulty_model_version` | INTEGER | 产出时该模型的版本号（难度区间或实现修订）；改写区间后旧件不重判 |
| | `win_rate` | DECIMAL（0–1，可选） | 模型胜局除以总局，显示可舍入，筛选使用原始值 |
| | `win_wins` | INTEGER（可选） | 与总局及胜率一起校验，旧件未记录时不能按难度条件入选 |
| | `teach_structure` | BOOLEAN（可选） | 只依据实际机制构成，区别于原工艺的教学验收 |
| | `win_games` | INTEGER（可选，与 `win_rate` 同在） | `win_rate` 的局数（精度：SE = √(p(1−p) ÷ 局数)） |
| | `l1_win_rate` | DECIMAL（0–1，三位小数，可选） | L1（同一族、前瞻 1 步）胜率，精测 512 局 |
| | `l3_win_rate`、`info_gap` | DECIMAL（可选） | L3 搜索玩家胜率与信息代价（L3ᶠ − L3，可为负）；只在深测写，生产落件时缺省 |
| 错误成本 | `fatal_share` | DECIMAL（0–1，可选） | 决策点上致命发车的平均占比（= 1 − 安全占比） |
| | `trap_depth`、`trap_depth_max` | INTEGER（可选） | 致命一步之后到卡死的步数（下中位数、最大值）；没有致命发车不写 |
| 结构 | `dock_pressure` | INTEGER（可选） | 车位压力 1–5；未知不写；`dock_slack_min` 约束的依据 |
| | `critical`、`blind_steps`、`decisions` | INTEGER（可选） | 关键步数、盲发步数、决策点数（只记录） |
| | `readings_exact` | BOOLEAN | 求解类读数（车位压力、关键步数、致命率、陷阱深度、决策点数、盲发步数）是否全部已知；不看模拟类读数（按局数跑完、不会未知）与随机胜率 |
| 规格 | `spec_hit` | BOOLEAN | 是否命中生产时的规格 |
| 机制 ★ | `teach_ok` | BOOLEAN | 规格是教学（`structure.mechanisms = { teach }`）且教学构成全部满足；非教学规格一律 false（R51：叠加机制少放到 1 个的关不算教学关）（只一种机制、一个；冰冻教学摆在它那种颜色唯一的车上，[B2-0011](0011-tiers-and-allocation.md) §1、[B2-0013](0013-export-and-handoff.md) 第 8 项） |
| | `base_blind` | INTEGER ★ | 沿见证的盲发计数（[B2-0008](0008-metrics-and-specs.md) §1 定义）；按 S 生成时恒为 0，validate 可由见证复算 |

- ★ 项由原件推出，`validate_content` 核对；指标与规格项来自出关的精测与准入抽取，原件无法自证，按「件的参数在产出时确定」（ADR-0023）保存。
- 指标定义与口径见 [B2-0008](0008-metrics-and-specs.md)；册位条件使用这些属性（[B2-0011](0011-tiers-and-allocation.md)）。
- **列表关键列**（`summary_attributes`，素材库表格的默认列，按顺序）：`spec_key`（规格）、`mech_level`（机制密度）、`win_rate`（胜率）、`spec_hit`（命中规格）、`size`（尺寸）、`colors`（颜色数）、`cars`（车数）。先回答「按什么出的、出得准不准」，再是规模；`difficulty_model` 与其余属性在详情里看（用户 2026-12-04）。
- **关键属性**（`key`）：`mech_level`、`size`、`colors`、`cars`、`win_rate`、`spec_hit`。件详情的关键属性条与卡片都读它：卡片上枚举（机制密度、尺寸）是彩色标签，数值与布尔拼成一行（平台 ADR-0034 §2）。

按平台 [ADR-0023](../../../../docs/adr/0023-products-attributes-grades.md#产品属性与产品报告的演进)，本次目标点和搜索诊断在[出关报告](0010-production-orchestration.md#5-报告reportdocument)中查看。报告按当次生效的规格对照精测结果。关卡的车位余量由 5 减去 `dock_pressure` 推出，登记实际压力即可。

### 5. 见证的意义与边界

- 见证只证明存在一条获胜顺序，不代表难度；它来自构造（[B2-0007](0007-generation.md)）并经每步加难修补。
- 见证重放用结算核心，不经会话层；D2-47 保证会话里同一顺序同样获胜。
- 已发布关卡不悄改（D3-42）；开发期没有发布到玩家的关卡，此条在发行前生效。

## 理由

- 读取即重放，「可解」是原件自己的性质；任何入口都绕不过去。
- 删 `wait_capacity`：它在 v2 不是规则，见证只在 5 车位下有意义。
- 双车用共享标签而不是另一辆的 id：id 不存（能推出的不存），标签同样唯一且手工改关时不必维护序号。
- 册位筛选读关卡属性。搜索诊断读报告，报告口径可以随新产件演进。

## 备选与放弃理由

| 方案 | 放弃理由 |
| --- | --- |
| 保留 `@1` 并加可选机制字段 | `wait_capacity` 语义已删除；开发期不留兼容层，直接升 `@2` |
| 双车写 `pair: { column, index }` | 手工改关挪车时要同步改引用；标签更稳 |
| 原件里存规格与指标 | 无法由原件验证；口径修订会改字节 |

## 后果与风险

- 画作在画作件与关卡件里各存一份；38×52 约 2 KB，可接受。导出器核对二者逐格一致。
- 需要跨关使用的诊断指标按 ADR-0023 的晋升条件评估。

## 待讨论

| # | 问题 | 推荐 | 依据 |
| --- | --- | --- | --- |
| Q3-1 | 读取范围：座位 1–64、列 1–6、边长 1–64 是否合适 | 采用；生成范围由规格收窄 | 引擎接受 ≤ 64×64；Smax 最大 40 |
| Q3-2 | 指标属性是否要存「未知」 | 可选属性缺值即未知，不存 `null`；另有 `readings_exact` | ADR-0023「可选属性缺值时不写这个键」 |

## 记录与重测

关卡正文摘要标识内容。一次测量使用一条独立的关卡件记录和报告，复用同一份内容寻址原件和直接画作来源，沿 measured_from 追到旧证据。既有件、已选格、发布归档保持不变。换证据需明确更换选件，禁止复制车队重新出关。实测用胜局和总局计算，不从历史舍入值反推。预算耗尽未给出胜局数时记录待核实，不继承旧读数。任务执行失败保留失败记录，不覆盖上次成功结果。规格命中仍指原生产批次，不因重测改写。
