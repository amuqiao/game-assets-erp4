# B2-0013：导出与交接

- 状态：已实现 v3（2026-12-10）：用户「关卡数据导出……是否是配置项，这样如果需要修改导出，也很方便对接，不写死」「数据只负责导出把，把数据格式规定好就行了，给游戏用的，你管那么多校验干嘛」。关卡文件内容固定、清单元数据由导出档案配置；导出只校验数据合同；带机制的关卡可导出。经一轮对抗审查（5 must-fix、10 should-fix 并入）。
- 日期：2026-11-30

## 结论

导出只做一件事：**把册里的关卡按约定的格式交给游戏**。

- **关卡文件内容固定**：`level-NNNN.json` = 发布关卡 `bead-bus2-published-level@2`（画作、各列车队含机制字段、`level_seed`，没有见证）。严格合同是共享核心里的读取器 `readPublishedLevel`，游戏同步 `src/shared` 后直接用它读。
- **清单与附件由导出档案配置**（`src/server/data/export-profiles.json`）：清单条目带哪些元数据（字段目录 `src/server/export/fields.ts` 里选）、附不附解法、附不附规则核对向量。每个档案登记成一个导出格式 `bead-bus2.<档案键>`，在册页的导出下拉里选。改导出 = 改档案 JSON，不改导出代码。
- **只校验数据合同**：每格是关卡、原件可读且见证能赢。编册规则（曲线、节奏、先教后用、教学构成）归分配与曲线（[B2-0011](0011-tiers-and-allocation.md)），导出不复查。
- 首版两个档案：`client`（游戏运行时）与 `port`（引擎移植对拍）。

## 背景

- 旧实现写死一种输出（清单 `@1`、发布文件 `@1`），带机制的关一律拒收，还在导出时复查十项编册与一致性规则。正式版仓库 `bead-bus2-phaser` 等「`@2` 关卡与机制字段」后直接接，要求画作标题与小故事不导出。
- 平台合同（[ADR-0026](../../../../docs/adr/0026-albums-allocation-export.md) §5、[ADR-0027](../../../../docs/adr/0027-game-sdk.md) §2）：导出器 `{ format, title, export(snapshot) }`，纯函数、确定，收集全部问题；导出 Job 参数只有 `{ album_id, format }`。

### 第一性原理

| 根本问题 | 答案 | 变化 | 放哪 |
| --- | --- | --- | --- |
| 游戏要什么才能玩一关 | 画作、车队（含机制）、重排种子；不要解法 | 只随规则变 | 固定的发布关卡 + 共享读取器 |
| 选关、图鉴、分包要什么 | 档位、尺寸、机制、颜色数等元数据，不打开关卡文件就能用 | 常变，随对接方 | 档案选清单字段 |
| 字段是什么意思 | 由原件推出（`levelFacts`），档位取件的档位 | 很少变，变即换名 | 字段目录（代码） |
| 怎么保证交得对 | 交出的每关能读、能赢 | 随格式 | 导出校验（只这两项） |
| 册排得好不好 | 曲线、节奏、先教后用 | 随产品设计 | 分配与曲线，不在导出 |
| 对方怎么接得住 | 格式名、档案键 + 内容摘要、随包 JSON Schema、字节确定 | 自动 | 生成 |

## 决定

### 1. 包结构（ZIP 根下）

| 文件 | 内容 | 哪些档案有 |
| --- | --- | --- |
| `manifest.json` | `{ format: "bead-bus2-pack@2", rules_version, profile: { key, digest }, album: { id, name, revision, published_at }, levels: [{ index, file, fingerprint, [solution], [rules], …档案选的字段 }] }` | 全部 |
| `level-NNNN.json` | 发布关卡 `{ format: "bead-bus2-published-level@2", id, artwork, columns, level_seed }`；`id` = 册内序号；车 `{ color, seats }` 加至多一个机制字段 `freeze` / `pair` / `mystery` / `tunnel` | 全部 |
| `solution-NNNN.json` | 原件 `bead-bus2-level@2`（含获胜见证），共享读取器 `readLevel` 可读 | `solutions: true` |
| `rules-NNNN.json` | 规则核对向量 `bead-bus2-rule-vector@2`：头写 `rules: { docks, release, reveal_k }`；沿见证逐步记录可点的列、各列位置 0、1 的车与可见视图（`Attempt.view`：剪影、问号、遮罩数字、冰冻数、双车连接）、点的列、本步发出的车（双车两辆）、锁定、累计发车、等待车、本步机制结算事件（cue 名同 [B2-0018](0018-level-page-presentation.md)：`mystery.revealed`、`freeze.thawed`、`tunnel.opened`、`tunnel.revealed`）、是否获胜 | `rule_vectors: true` |
| `manifest.schema.json`、`level.schema.json`、`rule-vector.schema.json` | 各一份 JSON Schema（2020-12，由 zod 经 SDK `jsonSchemaOf` 生成），对接方可用 json-schema-to-typescript / quicktype 生成类型 | 后者只在带向量时 |

- `fingerprint` = 发布关卡规范内容（`artwork`、`columns`、`level_seed`，不含 `id`）的 sha256 前 16 位，与档案无关、与册序无关。
- 版本：`bead-bus2-pack@N` 管包骨架（文件种类与清单外层）；`rules_version` 是规则版本 `RULES_VERSION`（`bead-bus2-rules@N`，在 core，[B2-0002](0002-rules.md) §6），core 里改变结局的改动才升，引用方据此判断规则是否一致；`published-level@N`、`rule-vector@N` 管各自格式；清单的字段形状由 `profile.key` + `profile.digest` 认（摘要 = 档案内容 + 它的 schema 文件字节，自动推出，不手工记版本）。
- 确定性：同一代码、同一快照，字节相同（键序、数字格式、文件顺序固定；清单字段按目录顺序，与档案里的书写顺序无关）。
- 分包（小游戏主包 4 MB）由客户端构建决定；ERP4 只给每关一个文件。

### 2. 字段目录（清单元数据，代码）

| 字段 | 含义 | 取自 |
| --- | --- | --- |
| `tier` | 档位 | 件的档位 |
| `size` | 预设尺寸键 | 原件宽高 |
| `mechanisms` | 出现的机制种类 | 原件 |
| `colors` / `cars` / `steps` | 颜色数、车数、步数（车数 − 双车对数） | 原件 |
| `spec_key` / `win_rate` | 难度规格、精测胜率 | 件属性（可空） |
| `item` / `artwork_item` | `level:` / `artwork:` + 原件 sha256 前 16 位，回查 ERP4 的件 | 件、来源画作件（可空） |

- 不进目录：画作标题、小故事、提示词（对接方 U12「都不导出」）；生产诊断。
- 加字段 = 目录加一项（代码 + 测试）；口径变了加新键，不改旧键的含义。

### 3. 导出档案（数据）

```json
{ "key": "client", "title": "游戏客户端包", "description": "…",
  "manifest": ["tier", "size", "mechanisms", "colors", "cars"],
  "solutions": false, "rule_vectors": false }
```

| 档案 | 清单字段 | 附件 | 给谁 |
| --- | --- | --- | --- |
| `client` | `tier`、`size`、`mechanisms`、`colors`、`cars` | 无 | 游戏运行时（Phaser 灰盒、Cocos 正式版） |
| `port` | 目录全部 | 原件（含见证）、规则核对向量 | 引擎移植方对拍；不进游戏工程 |

- 严格读取（zod strict），游戏装配时一次报全：未知或重复字段、未知键、档案键不是 snake_case 或重复、开向量却没开解法（向量含见证）。
- 每个档案登记成导出器 `bead-bus2.<key>`，`title` / `description` 取档案的。

### 4. 校验（数据合同，所有档案共用，一次列全，带 `slot_index` 与 `cell_id`）

| # | 检查 | 问题码 |
| --- | --- | --- |
| 1 | 每格是关卡件 | `BEAD_BUS2_EXPORT_NOT_LEVEL` |
| 2 | 原件可读、合法、见证能赢（读取器问题原样并入） | `BEAD_BUS2_EXPORT_LEVEL_INVALID` |

任一问题 → 平台记 `ALBUM_EXPORT_REJECTED`，`problems[]` 列出全部，册编辑页按问题定位到格。

### 5. 改导出的流程

| 想改什么 | 改哪里 |
| --- | --- |
| 某对接方多 / 少几个清单字段、附不附解法与向量 | 档案 JSON（摘要自动变） |
| 新对接方 | 档案 JSON 加一项（自动多一个导出格式） |
| 要目录里没有的字段 | 目录加一项（代码 + 测试），再进档案 |
| 关卡文件内容（规则变了） | 共享读取器与 `published-level` 版本 +1，同步给游戏 |

## 理由

- 关卡文件内容固定：游戏同步共享核心、按读取器严格读（Phaser ADR-0002）；若关卡内容也随档案变，同一格式名对应多种形状，严格读取必然出错，档案也能删掉可玩所需的字段。
- 清单字段「目录定义、档案只选」是通行做法：JSON:API 稀疏字段集（未知字段报错）、protobuf `FieldMask`、GraphQL 选择集。
- 摘要自动推出，同卡池数据 `version`（内容哈希）的先例：不靠人记得 +1，也不需要锁快照的测试。
- 一个档案一个导出器：零平台改动，工作台下拉可见，导出 Job 的 `format` 就是档案身份。
- 导出只校验数据合同（用户裁定）：编册规则由曲线与分配算子负责（[B2-0011](0011-tiers-and-allocation.md)）；件属性、来源画作与游戏数据无关（导出的数据全部取自原件）；机制有效在出关时已是硬约束（[B2-0002](0002-rules.md) §5）。

## 备选与放弃理由

| 方案 | 放弃理由 |
| --- | --- |
| 关卡文件字段也由档案选 | 对抗审查：格式名名不副实、档案能交出不可玩的包、指纹随档案变 |
| 导出器加参数（导出时选字段） | 平台改动（ADR-0026 §5、ADR-0040 要经用户确认）；同一对接方每次选同一套，存成档案更稳 |
| 模板 / 表达式语言（JSONata、jq） | 配置变成第二种编程语言：没有类型、生不出 Schema、难测 |
| 每个对接方手写导出器 | 字段口径各写一份，必然漂移 |
| 导出时复查曲线、节奏、先教后用、教学构成、机制有效、属性一致、画作一致、同册不重复 | 用户裁定导出只管数据格式；这些是编册与生产的规则，各有负责的环节 |
| 手工档案版本 + 摘要测试 | 防不全（取值函数改了版本不变），测试要锁快照；改为内容摘要自动推出 |
| 多关合并文件、单关字节数字段 | 没有需求方；对接方按每关一个文件解压读取，大小可直接得到 |

## 后果与风险

- 手工改格后的册不再由导出拦下编册问题（如挑战关连着出现）；册编辑页的曲线预览与分配仍按曲线判定。
- 规则核对向量与原件只在 `port` 里，交付游戏工程时只用 `client`。
- 发布关卡的 zod schema（给对接方生成类型）与共享读取器是同一合同的两种表达；测试保证导出的每个关卡文件同时通过二者。

## 待讨论

- 运行时语言包、图鉴缩略图、呈现表是否进包：目前由客户端运行时生成，有需要再加文件或字段。
- `current.json`、写盘交付：平台支持写盘交付时。
