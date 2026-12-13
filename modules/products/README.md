# @erp4/mod-products

产品生命周期的编排（细节层）：代码里的产品声明与登记表里已生效的声明之间的变更计划，确认后执行。规则与理由以 [ADR-0043](../../docs/adr/0043-product-lifecycle.md)、[ADR-0040](../../docs/adr/0040-api-inventory.md) §2.1（G12–G15）为准。

> 状态：M10 实现中。上层编排模块，依赖 `games`（登记、已生效声明、计划、冻结、变更记录）、`items`（件的判定、写回、删除）、`albums`、`schedules`（对产品的引用）与 `jobs`；不被别的模块依赖，无表。

## 入口

| 子路径 | 内容 | 谁能用 |
| --- | --- | --- |
| `@erp4/mod-products` | 模块 id、`PRODUCTS_ERRORS`、`ProductApplication`、`ProductApplyResult`、`ProductsService` | host |
| `@erp4/mod-products/module` | `productsModule` | 只有 host |

## 结构

| 位置 | 内容 |
| --- | --- |
| `application/admit.ts` | 确认（G13）的受理前检查：登记行排他锁、摘要与 `job_id`、回填值、前置拒绝条件；提交 `products.apply` |
| `application/blockers.ts` | 前置拒绝条件：未结束的 Job、被别的产品的件派生、已发布的册；受理与执行（开头、提交时）各问一次 |
| `application/apply.ts` | `executeApply`：事务外读件分页判定（原件只在重校或新增必填 `MEASURED` 时读），逐页一个事务写回，不合规的先从草稿册摘出再进回收站，页被改动则回滚重判，可续跑；`commitApply`：成功事务内改名跟随、删除清理、`completeEntry` |
| `application/recheck.ts` | 重校（G14）：把产品作为「影响旧件」条目加入计划，写审计 `PRODUCT_RECHECK` |
| `application/impact.ts` | 点计划条目的件数与不合规样例（api 启动同步后调用） |
| `interface/jobs.ts` | `products.apply`（对象动作，队列全局并发 1） |
| `interface/routes.ts` | G12 计划、G13 确认、G14 重校、G15 变更历史 |

## 锁序

登记行（`lockForApply`）→ 阶梯行 → 件 → 册行 → 格（全平台锁序，ADR-0020 §3）：清空册格前先锁件（`lockLifecycleItems`），再动册。
