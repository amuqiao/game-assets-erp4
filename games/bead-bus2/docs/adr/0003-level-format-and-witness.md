# B2-0003：关卡格式与获胜见证

- 状态：草稿（2026-11-30；已按对抗审查 should-fix 9、10 修订）
- 日期：2026-11-30

## 结论

关卡原件是一个 JSON 文件，格式名 `bead-bus2-level@1`，内嵌画作、各列车队、`levelSeed` 与获胜见证。读取器只有一个（`src/shared/level/format.ts`），入库校验、出关落件、导出、试玩器都用它：严格读取，结构问题**一次报全**；结构无误后重放见证，**不赢即拒收**。可读即可解。

## 背景

- ERP3 原件 `bead-bus-level@1.0`（`decompose/code-map.md` §6.2）：画作、列、`levelSeed`、`witness`、`waitCapacity`；读取 = zod 严格 → `validateLevel` → 列数与尺寸档一致 → 见证重放。这套做法被验证有效（`decompose/vectors.md` §2）。
- ERP4 测试版 `bead-bus-test-level@0` 的 `parseLevel` 同样重放见证。
- bead-bus2 保留等待上限（改名 `wait_capacity`，按档取值，[B2-0002](0002-rules.md) §5）；尺寸档不再固定为五档（画作网格长边由曲线行推出、在 8–24 之内，允许空格，[B2-0005](0005-artwork-generation.md)）。

## 决定

### 1. 格式

```json
{
  "format": "bead-bus2-level@1",
  "artwork": {
    "width": 18,
    "height": 16,
    "palette": { "a": "#dc322f", "b": "#2aa198", "c": "#f9d22b" },
    "rows": ["....aaaa....", "..."]
  },
  "columns": [
    [{ "color": "a", "seats": 6 }, { "color": "b", "seats": 8 }],
    [{ "color": "c", "seats": 5 }]
  ],
  "level_seed": "1234567890123",
  "wait_capacity": 3,
  "witness": [0, 1, 0, 2]
}
```

| 字段 | 约束 |
| --- | --- |
| `format` | 固定 `bead-bus2-level@1` |
| `artwork.width` / `height` | 整数 1–32（生成只产长边 8–24，读取放宽以容纳手工关与测试关） |
| `artwork.palette` | 键为单个小写字母，值为 `#rrggbb` 且必须是全游戏调色板的颜色（[B2-0005](0005-artwork-generation.md)）；至少 1 色，键不重复使用同一颜色 |
| `artwork.rows` | `height` 行，每行 `width` 个字符；`.` 为空格，其余字符必须是 `palette` 的键；调色板里每个键至少出现一次 |
| `columns` | 1–6 列，每列至少一辆车；车 `{ color, seats }`，`color` 是 `palette` 的键，`seats` 整数 1–12；首版车上不允许其他字段（机制字段随机制上线加入 `@2`） |
| `level_seed` | uint64 十进制字符串（A4 重排的种子，D2:57）；生成时取候选种子流的下一个 64 位输出（[B2-0006](0006-level-orchestration.md) §2） |
| `wait_capacity` | 整数 1–4：求解与见证每一步之后停靠中未坐满的车的上限（[B2-0002](0002-rules.md) §5）；生成按档取 4 / 3 / 2 |
| `witness` | 列号序列（0 起），长度 = 车数；每步点该列队首 |

- 车 id 不存：由「列号-序号」推出（AGENTS §8「能推出的不存」）；规则向量与试玩事件里的车 id 一律用这个推法。
- 字段名用 snake_case，与平台合同风格一致；原件里不放任何度量值（度量是件的属性与报告，[B2-0008](0008-metrics-and-tiers.md)）。

### 2. 读取（严格，一次报全）

1. JSON 解析失败 → 一条问题，结束。
2. 结构校验（zod `strictObject`，收集全部问题，不在第一个处停）：缺字段、未知字段、类型与范围、行长、未知颜色键、调色板颜色不在全游戏调色板、调色板键未被使用。
3. 合法性（D2-01，同样收集全部问题）：每色豆子数 = 该色座位之和（逐色列出差额）；车颜色在画作中出现；每列至少一辆车；至少一颗豆子能走出画作；见证长度 = 车数、列号在范围内。
4. 前三步有任何问题 → 返回全部问题，不重放。
5. 见证重放：按 5 个车位、等待上限 `wait_capacity`、不用道具、「归还即时」回放（[B2-0002](0002-rules.md) §4）；某步点的列已空、无空车位或该步之后等待车超过上限 → 拒收并指出第几步；走完未胜 → 拒收并指出剩余豆子与车。

读取结果是判别联合 `{ ok: true, level } | { ok: false, problems: [{ path, code, message }] }`，问题码英文、文字中文（AGENTS §7）。

### 3. 用在哪里

| 调用方 | 用途 |
| --- | --- |
| 关卡产品 `validate_content` | 导入与产件入库前（[ADR-0023](../../../../docs/adr/0023-products-attributes-grades.md) §2）；另核对件属性（宽、高、车数、列数、颜色数、座位上限、珠子数、平均座位、等待上限）与原件一致 |
| 出关落件 | 落件前对每个产出再读一遍（自检；失败按 `PRODUCTION_OUTPUT_INVALID` 由平台拦下） |
| 导出器 | 逐格读取，问题并入导出问题清单（[B2-0010](0010-export-and-handoff.md)） |
| 试玩器 | 经网关取原件后读取；失败发 `ERROR`（[B2-0009](0009-player.md)） |

### 4. 见证的意义与边界

- 见证只证明「存在一条获胜顺序」，不代表难度；它由求解器的首选获胜线给出（[B2-0007](0007-solver.md)）。
- 见证重放用结算核心，不经会话层；D2-47 保证会话里同一顺序同样获胜。
- 已发布的关卡不悄改：规则改动让旧见证重放失败时，只能撤回规则改动或带原因替换关卡（D3-42）。开发期没有已发布到玩家的关卡，此条在发行前生效。

## 理由

- 读取即重放，让「可解」成为原件本身的性质，而不是生产流程的承诺；任何入口（导入、手工改、导出）都绕不过去。
- 一次报全：用户裁定导出拒绝「一次列出全部问题」（[ADR-0026](../../../../docs/adr/0026-albums-allocation-export.md)），读取沿用同一口径，修关卡时不用一轮轮试。
- 新格式名 `bead-bus2-level@1`：与 ERP3 `bead-bus-level@1.0`、ERP4 测试版 `bead-bus-test-level@0` 区分，避免把旧关卡误读成新规则下的关卡（字段相近、语义不同）。

## 备选方案与放弃理由

| 方案 | 放弃理由 |
| --- | --- |
| 原件不带见证，读取时现场求解 | 读取变成可能很慢、可能判不清的操作；试玩器也得带求解器 |
| 见证放在报告或属性里 | 原件与见证分离后，「可读即可解」无法由原件自证 |
| 不存等待上限，按档推出 | 关卡脱离曲线后（导入、手工关）无从推出；见证的有效性依赖它，必须随原件自证 |
| 车带显式 id | 能推出的不存；手工改关时还要维护 id 唯一 |
| 画作与关卡分成两个原件，关卡只引用画作件 | 试玩器与导出都要再取一次来源件；关卡被导出后脱离 ERP 仍需自包含 |

## 后果与风险

- 画作在画作件与关卡件里各存一份（重复几 KB）；导出器核对二者逐格一致（[B2-0010](0010-export-and-handoff.md)）。
- 格式版本只有 `@1`；机制上线时升 `@2`，开发期按「不留兼容层」直接替换读取器（AGENTS §8），不并存两版。

## 与平台 ADR 的关系

- 内容校验是纯函数、在步骤内执行（[ADR-0023](../../../../docs/adr/0023-products-attributes-grades.md) §2）；读取器放 `src/shared/`，两端共用（[ADR-0028](../../../../docs/adr/0028-shared-rules-determinism.md)）。
- 严格读取、缺字段与未知字段报错（AGENTS §8「失败显式」）。

## 实现修订（2A，2026-11-30）

- **结构校验手写，不用 zod**：读取器在 `src/shared/level/format.ts`，试玩器也用；依赖规则 `shared-pure` 不许 `src/shared` 引用 zod 与 SDK，所以 §2 第 2 步按同样的条目手写（缺字段、未知字段、类型与范围、行数与行长、未知颜色键、调色板颜色不在全游戏调色板、同色重复、键未使用），全部收集、一次报全。Job 边界的 zod 合同（`src/server/job-schemas.ts`）只管形状。全游戏调色板由调用方传入（画作块维护 `PALETTE`）。
- **由结构推出、不另查的条目**：「车颜色在画作中出现」（车的颜色是调色板键且每个键都在画作里出现）、「每列至少一辆车」（结构）、「至少一颗豆子能走出画作」（底边开放且至少一颗珠子即成立：底行有珠子即可走；底行全空时与它连通的空格区域必与某颗珠子相邻）。见证重放里「无空车位」不会出现（每步后等待车 ≤ 上限 ≤ 4 < 5）。
- **「走完未胜」是不变量**：守恒成立、见证长度 = 车数且每步都被接受时，全部车发出后必胜（总有一颗珠子够得着，且它的颜色还有空座的等待车）；读取器把它当结算核心的缺陷抛错，不作为读取问题。
- **问题的形状**：`{ path, code, message }`，`code` 英文（`FIELD_MISSING`、`FIELD_UNKNOWN`、`TYPE_INVALID`、`OUT_OF_RANGE`、`ROWS_COUNT`、`ROW_LENGTH`、`COLOR_UNKNOWN`、`PALETTE_*`、`COLUMN_EMPTY`、`BEADS_SEATS_MISMATCH`、`WITNESS_LENGTH`、`WITNESS_COLUMN`、`WITNESS_COLUMN_EMPTY`、`WITNESS_WAIT_CAPACITY`、`LEVEL_JSON_INVALID`），`message` 中文。
- **件属性核对**：`validateLevelContent`（`src/server/level-content.ts`）核对 `width`、`height`、`beads`、`colors`、`cars`、`columns`、`max_seats`、`mean_seats`、`wait_capacity`；`mean_seats` = 珠子数 ÷ 车数四舍五入到 2 位小数（`levelFacts`，出关落件与校验用同一函数）。原件的规范 JSON 由 `levelJson` 给出（固定字段顺序、调色板键按字母序）。
