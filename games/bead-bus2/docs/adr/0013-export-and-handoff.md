# B2-0013：导出与交接

- 状态：草稿 v2（现行导出器仍输出 v1 形态 `@1`；`@2` 与册级机制校验（第 7–9 项）属 P3，在此之前册里带机制的关导出时拒收，`BEAD_BUS2_EXPORT_LEVEL_INVALID`）
- 日期：2026-11-30

## 结论

游戏导出器 `bead-bus2.levels`（沿用 v1 结构）：输入已发布册的快照，逐格校验并**收集全部问题**一次返回；通过则输出清单、每关的发布文件（`@2`，含机制字段、不含见证）与每关的规则核对向量，由平台打 ZIP。v2 的改动：发布文件与向量带机制字段、删除 `wait_capacity`；清单带预设尺寸、规格摘要、档位与机制；册级校验从「第 k 关属于曲线第 k 行」扩展为曲线匹配 + **先教后用**、**教学构成**、**机制出场与有效**、节奏。

## 背景

- v1 实现（`src/server/export/levels.ts`）：清单 `bead-bus2-manifest@1`、发布文件 `bead-bus2-published-level@1`（不含见证）、规则核对向量 `rules-NNNN.json`；七项校验带 `slot_index` 与 `cell_id`；同一快照两次导出字节相同。
- 导出器合同（[ADR-0026](../../../../docs/adr/0026-albums-allocation-export.md) §5、[ADR-0027](../../../../docs/adr/0027-game-sdk.md) §2）：纯函数、确定；文件名唯一、单段；只限已发布的册。写盘交付、`current.json` 不在首版（[ADR-0030](../../../../docs/adr/0030-first-games.md)）。
- 旧版册级约束：D3-31 先教后用、D3-37 教学关构成、D3-16 / 38 / 46–48 机制有效与出场、D3-55 节奏。

## 决定

### 1. 输出文件（ZIP 根下，单段文件名）

| 文件 | 内容 |
| --- | --- |
| `manifest.json` | `format: "bead-bus2-manifest@2"`、`album: { id, name, revision, published_at }`、`levels: [{ index, file, rules, item, artwork, size, tier, spec_key, spec_digest, mechanisms, fingerprint }]`；`item` / `artwork` = `<产品>:<原件 sha256 前 16 位>`，`fingerprint` = 发布文件 sha256 前 16 位 |
| `level-NNNN.json` | `bead-bus2-published-level@2`：`{ format, id, artwork, columns, level_seed }`，车带机制字段；`id` = 册内序号；**不含见证** |
| `rules-NNNN.json` | 规则核对向量：沿见证逐步记录 `dispatchable`、`front`（位置 0、1 的可见视图，按 0002 §3 显示问号、遮罩、数字）、`tap`、`group`（本步发出的车 id，双车两个）、`locks`（`车id@行,列` 序列）、`dispatched`、`waiting`、`thawed` / `opened` / `revealed`（本步解冻的冰冻车、打开的隧道、揭晓的神秘车）、`win` |

- 发布文件不带见证；核对向量含见证，只交给引擎移植方，游戏工程打包时排除 `rules-*.json`。
- 同一快照两次导出字节相同（键序、数字格式、文件顺序固定）。

### 2. 校验（收集全部问题，带 `slot_index` 与 `cell_id`）

| # | 检查 | 问题码 |
| --- | --- | --- |
| 1 | 每格是关卡件 | `BEAD_BUS2_EXPORT_NOT_LEVEL` |
| 2 | 原件可读、见证有效（读取器问题原样并入） | `BEAD_BUS2_EXPORT_LEVEL_INVALID` |
| 3 | 件属性中的量与原件一致（[B2-0003](0003-level-format-and-witness.md) §4 ★ 项） | `BEAD_BUS2_EXPORT_ATTRIBUTES_MISMATCH` |
| 4 | 曲线：第 k 个关卡满足曲线第 k 行（档位与属性区间），SDK 曲线纯函数判定 | `BEAD_BUS2_EXPORT_CURVE_MISMATCH` |
| 5 | 内嵌画作与来源画作件逐格一致 | `BEAD_BUS2_EXPORT_ARTWORK_MISMATCH` |
| 6 | 同册不重复（发布文件指纹） | `BEAD_BUS2_EXPORT_DUPLICATE` |
| 7 | 先教后用：每种机制第一次出现的关是该机制的教学档关，之前的关该机制数为 0 | `BEAD_BUS2_EXPORT_TEACH_ORDER` |
| 8 | 教学构成：教学档关只一种、一个机制；冰冻教学摆在它那种颜色唯一的车上（与属性 `teach_ok` 同口径，S8） | `BEAD_BUS2_EXPORT_TEACH_COMPOSITION` |
| 9 | 机制出场与有效（[B2-0002](0002-rules.md) §5，在见证回放上复判；见证取自关卡件原件，发布文件不含见证，F6） | `BEAD_BUS2_EXPORT_MECHANISM_INEFFECTIVE` |
| 10 | 节奏（D3-55）：首个挑战不早于第 9 关；挑战后下一关是入门或教学；教学后至少一关休闲再出挑战 | `BEAD_BUS2_EXPORT_RHYTHM` |

任一问题 → 平台记 `ALBUM_EXPORT_REJECTED`，`problems[]` 列出全部，册编辑页按问题定位到格。

### 3. 首版不做

| 不做 | 何时做 |
| --- | --- |
| 会话核对向量（逐 tick） | 引擎移植启动时（会话已在 `src/shared/play/`，届时只加生成函数） |
| 呈现表（参考版面与时序） | 同上 |
| `current.json`、内容寻址目录、指针切换 | 平台支持写盘交付时 |

## 理由

- 规则核对向量是引擎移植的硬证据，也是「规则未变」的回归文件；机制的结算时刻（解冻、打开）写进向量，移植方能逐步比对。
- 册级机制检查放在导出：生产时单关只保证自身的有效与出场；「第一次出现即教学」是册的性质，只有导出时能看到整册。曲线已在分配时保证，导出复查防手工改格。

## 备选与放弃理由

| 方案 | 放弃理由 |
| --- | --- |
| 册级机制检查放在分配算子 | 分配只是方案，册可以被手工改；导出是发布前最后一道 |
| 发布文件带见证 | 交付给玩家的包里不放解法 |

## 后果与风险

- 第 9 项在导出时重放并复判每关的机制，册 50 关时仍是毫秒到秒级。
- 曲线与第 7、10 项有重叠：曲线改了而节奏规则没改时会出现「分配通过、导出拒绝」，问题清单会写明。

## 待讨论

| # | 问题 | 推荐 | 依据 |
| --- | --- | --- | --- |
| Q13-1 | 先教后用、教学构成、机制有效、节奏都作导出硬校验 | 采用 | 旧版 D3-31、37、16、55 都是发布前置 |
| Q13-2 | 节奏规则是否只用曲线保证、导出不另查 | 导出另查 | 册可以手工改格，曲线只约束自动分配 |
