# B2-0010：导出与交接

- 状态：草稿（2026-11-30；已按对抗审查 should-fix 4、9 修订）
- 日期：2026-11-30

## 结论

游戏导出器 `bead-bus2.levels`：输入已发布册的快照，逐格校验并**收集全部问题**一次返回；通过则输出 ERP3 交付包的必要子集——清单、每关的发布文件、每关的规则核对向量——由平台打成一个 ZIP 下载。会话核对向量、呈现表、`current.json` 指针与写盘交付不在首版。

## 背景

- 主 agent 裁决 11：沿用 ERP3 交付包结构的必要子集（关卡文件 + 清单），按 ERP4 导出器合同。
- ERP3 交付目录（`decompose/player-export.md` §2.1）：`current.json`、`levels/manifest.json`（`manifest@4.0`）、`levels/level-NNNN.json`（不含见证）、`conformance/presentation.json`、`conformance/rules/level-NNNN.json`、`conformance/sessions/*.json`；导出前五类校验，不合格整册拒绝并指出第几关。
- ERP4 导出器合同（[ADR-0026](../../../../docs/adr/0026-albums-allocation-export.md) §5、[ADR-0027](../../../../docs/adr/0027-game-sdk.md) §2）：`export(snapshot) → { files } | { problems }`，纯函数、确定；快照含原件与直接来源件的字节和 `sha256`、`title`、`grade`、`recommended`、`sources`；输出文件名必须**唯一、单段**（不含 `/`），平台统一打包为 `<册名>.<格式>.zip`；只限已发布的册。
- ADR-0030：交接合同中的写盘交付、`current.json` 原子切换不在首版（只做下载 ZIP）。

## 决定

### 1. 输出文件（全部在 ZIP 根下，单段文件名）

| 文件 | 内容 |
| --- | --- |
| `manifest.json` | `format: "bead-bus2-manifest@1"`、`album: { id, name, revision, published_at }`、`levels: [{ index, file, rules, item, artwork, tier, curve_key, wait_capacity, fingerprint }]`；`item` / `artwork` = `<产品>:<原件 sha256 前 16 位>`，`fingerprint` = 发布文件 sha256 前 16 位 |
| `level-NNNN.json` | 发布文件 `bead-bus2-published-level@1`：`{ format, id, artwork, columns, level_seed }`；`id` = 册内序号（从 1 起）；**不含见证** |
| `rules-NNNN.json` | 规则核对向量（按关卡的 `wait_capacity` 回放）：沿见证逐步记录 `dispatchable`（可点的列）、`front`（位置 0、1 的车的可见视图）、`tap`（点的列）、`locks`（`车id@行,列` 序列）、`dispatched`、`waiting`、`win`（ERP3 `src/delivery/rule-vector.ts` 的字段，去掉车位号：车位只影响呈现） |

- 发布文件不带见证：交付给玩家的包里不放解法。核对向量含见证（`tap` 序列就是见证），**只交给引擎移植方**，不随游戏发布；游戏工程打包时排除 `rules-*.json`（交接说明里写明）。
- 同一快照两次导出字节相同：JSON 键顺序固定、数字格式固定、文件顺序固定（[ADR-0028](../../../../docs/adr/0028-shared-rules-determinism.md) §2）。

### 2. 校验（收集全部问题，带 `slot_index` 与 `cell_id`）

| # | 检查 | 问题码 |
| --- | --- | --- |
| 1 | 每格是关卡件 | `BEAD_BUS2_EXPORT_NOT_LEVEL` |
| 2 | 关卡原件可读、见证有效（[B2-0003](0003-level-format-and-witness.md) 读取器，问题原样并入） | `BEAD_BUS2_EXPORT_LEVEL_INVALID` |
| 3 | 件属性与原件一致（宽、高、车数、列数、颜色数、座位上限、珠子数、平均座位、等待上限） | `BEAD_BUS2_EXPORT_ATTRIBUTES_MISMATCH` |
| 4 | 曲线：第 k 个关卡属于曲线第 k 行（档位匹配、量在行区间内），用 SDK 曲线纯函数判定 | `BEAD_BUS2_EXPORT_CURVE_MISMATCH` |
| 5 | 内嵌画作与来源画作件逐格一致 | `BEAD_BUS2_EXPORT_ARTWORK_MISMATCH` |
| 6 | 同一册内不重复（按发布文件指纹） | `BEAD_BUS2_EXPORT_DUPLICATE` |
| 7 | 节奏：首个挑战不早于第 9 关、挑战之后下一关不是挑战（D3-55 的首版子集） | `BEAD_BUS2_EXPORT_RHYTHM` |

任一问题 → 平台把 Job 记为 `ALBUM_EXPORT_REJECTED`，`problems[]` 列出全部，册编辑页按问题定位到格。

### 3. 首版不做

| 不做 | 理由 | 何时做 |
| --- | --- | --- |
| 会话核对向量（`sessions/*.json`） | 只有引擎移植要逐 tick 对拍会话时才需要 | 引擎移植启动时；会话已在 `src/shared/play/`，届时只加生成函数 |
| 呈现表（参考版面与时序） | 同上 | 同上 |
| `current.json`、`deliveryId` 内容寻址目录、指针切换 | 平台只做下载 ZIP（ADR-0030） | 平台支持写盘交付时 |
| 机制相关的整套设计校验（教学位置、机制不早于教学） | 首版无机制 | 机制上线时 |

## 理由

- 规则核对向量是引擎移植的硬证据（逐步比对锁定序列），也是本游戏自己「规则未变」的回归文件；成本低，首版就做。
- 单段文件名是平台合同（防路径穿越），ERP3 的子目录结构改为前缀命名，信息不丢。

## 备选方案与放弃理由

| 方案 | 放弃理由 |
| --- | --- |
| 导出原件原样（含见证） | 交付包里带解法；ERP3 已证明发布文件与库存原件分开更干净 |
| 只用平台通用 ZIP 导出 | 没有曲线与见证校验、没有核对向量，游戏工程无法按合同读取 |
| 照搬 ERP3 子目录结构 | 平台要求单段文件名（[ADR-0026](../../../../docs/adr/0026-albums-allocation-export.md) §5） |
| 导出时重新求解或度量 | 导出要毫秒级、同步运行在 worker 上（ADR-0026 §5 风险节）；见证重放已足够 |

## 后果与风险

- 导出器在 worker 进程里同步运行、不可中止（ADR-0026 §5 风险节）。每关一次见证重放（毫秒级）加向量生成，100 关以内预计 < 1 秒；若变慢，按 ADR-0026 给导出器加线程池任务。
- 发布文件格式 `bead-bus2-published-level@1` 与库存原件格式分开演进；机制上线时两者一起升版本。

## 与平台 ADR 的关系

- 导出器合同、问题清单、文件名规则、ZIP 打包按 [ADR-0026](../../../../docs/adr/0026-albums-allocation-export.md) §5、[ADR-0014](../../../../docs/adr/0014-job-engine-core.md) §6；曲线判定用 SDK 曲线纯函数（与分配算子同一实现）。平台无需改动。

## 实现修订（3C，2026-11-30）

- **发布文件带等待上限**：`level-NNNN.json` 为 `{ format, id, artwork, columns, level_seed, wait_capacity }`。等待上限按档变化（[B2-0008](0008-metrics-and-tiers.md) §1），是规则参数；只放在清单里会让单独读取发布文件的一方无法开局。仍不含见证。
- **规则核对向量**：`rules-NNNN.json` 为 `{ format: "bead-bus2-rule-vector@1", id, rules: { docks: 5, wait_capacity, release: "IMMEDIATE" }, witness, steps }`；每步 `dispatchable`（此刻可点的列号，升序）、`front`（每列位置 0、1 的可见车 `{ id, color, seats }`，没有为 null）、`tap`（点的列号，序列即见证）、`locks`（本步的锁定 `车id@行,列`，按先后）、`dispatched`（累计发车数）、`waiting`（等待车 id，按发车先后）、`win`。由会话（`src/shared/play/session.ts`）沿见证回放生成，与试玩器同一实现。
- **查重**按关卡内容：发布文件含册内序号 `id`，同一关卡放两格时文件字节不同，所以查重用去掉序号（`id = 0`）的发布文件指纹；清单里的 `fingerprint` 仍是实际发布文件的指纹。原件可读的格都参加查重，即使它还有别的问题。
- **问题的粒度与顺序**：读取器的每条问题一条；属性不一致每个属性一条；曲线不符每格合成一条（档位与各量的区间一起写）；节奏按件的档位判；问题按格在册里的先后排，同一格内按检查顺序（1–7）。
