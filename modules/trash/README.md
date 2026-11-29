# @erp4/mod-trash

统一回收站（细节层）：件、册等登记种类的已删除对象，按删除时间归并列出；批量恢复与永久清除按种类顺序、逐项保存点执行。规则与理由以 [ADR-0020](../../docs/adr/0020-delete-and-trash.md)、[ADR-0012](../../docs/adr/0012-module-map.md)、[ADR-0013](../../docs/adr/0013-layering-and-assembly.md) §2–§3 与 [ADR-0040](../../docs/adr/0040-api-inventory.md) §2.8 为准。

> 状态：M5 第 1 步（合同先行，仅 `m5` 分支）。合同与路由声明已写；T1–T3 的处理函数抛 `Not implemented: M5 2B`，由 2B 实现。

## 入口

| 子路径 | 内容 | 谁能用 |
| --- | --- | --- |
| `@erp4/mod-trash` | 模块 id、`TRASH_ERRORS`、资源 schema（`TrashEntry`、`TrashBatch`、`RestoreOutput`、`RestoreBatchResult`）、枚举 `TrashKind` | host |
| `@erp4/mod-trash/module` | `trashModule`（`depends: []`） | 只有 host |

无表、无服务；不依赖 `items`、`albums` 包。回收站种类经平台服务 `ctx.platform.trash` 读取（装配前建、冻结后可调用）：`all()` 按登记顺序、`get(kind)`。

## 回收站种类（`TrashKind`，登记方实现）

| 成员 | 说明 |
| --- | --- |
| `kind`、`restoreAfter` | 种类名与同批先于它恢复的种类（清除顺序相反；装配校验无环） |
| `list(tx, { game_id, q?, deleted_at_from?, deleted_at_to?, order, limit })` | 至多 `limit` 条与总数；T1 向每个种类取前 `page × page_size` 条后归并切页 |
| `order(tx, game_id, ids, action)` | 同种类内的执行顺序（恢复先来源后产物，清除相反），并按全平台锁序一次锁全 |
| `restore(tx, game_id, { id, deletion_generation })` | 代次不符 `TRASH_GENERATION_MISMATCH`；返回 `RestoreOutput` 或 `null` |
| `purge(tx, game_id, { id, deletion_generation })` | 同上，无输出 |

登记：`items` 的 `ITEM`（`restoreAfter: []`）、`albums` 的 `ALBUM`（`restoreAfter: ["ITEM"]`），实现都在 2B。

## 接口

T1 `GET /trash-entries`（`kind[]`、`q`、`deleted_at_from/to`；sort ∈ `deleted_at`）、T2 `POST /trash-entries:batch-restore`（207 `RestoreBatchResult`）、T3 `POST /trash-entries:batch-purge`（207 `BatchResult`）。批量体 1–100 项，超出 400 `BATCH_LIMIT_EXCEEDED`（处理函数用 `checkBatchLimit`）；逐项结果用平台的 `batchResults`。
