# @erp4/mod-production

游戏 Job 类型的执行侧（细节层）：产件、批量、选交、偏好排名，以及组合与普通类型的游戏代码运行。规则与理由以 [ADR-0012](../../docs/adr/0012-module-map.md)、[ADR-0014](../../docs/adr/0014-job-engine-core.md)、[ADR-0015](../../docs/adr/0015-job-tree-retry-cancel.md)、[ADR-0025](../../docs/adr/0025-production-batch-preference.md) 为准。本模块没有表、没有路由：Job 的接口归平台 `packages/jobs`（ADR-0012 §2），结果在 Job 与件上。

## 入口

| 子路径 | 内容 | 谁能用 |
| --- | --- | --- |
| `@erp4/mod-production` | `ProductionService`（`gameJobTypes()`）、`PRODUCTION_ERRORS`；平台参数与结果外壳 `productionParams` / `batchParams` / `PRODUCTION_RESULT` / `BATCH_RESULT`（host 的装配校验用它们校验预设） | host、其他模块 |
| `@erp4/mod-production/module` | `productionModule`（`depends: ["jobs", "items"]`） | 只有 host |

## 游戏类型怎么登记

host 装配完成后向本模块的服务取 `gameJobTypes()`，与模块类型一起登记给引擎并冻结。游戏类型保留游戏自己的名字（如 `card.draw`），以游戏为归属登记，不当作本模块的类型：类型的命名空间、错误码与 G3 的 `origin = GAME` 都属于游戏，本模块只提供执行（受理钩子、步骤、成功钩子）。模块类型 `<模块>.<名称>` 的装配约束因此不涉及游戏类型。

## 参数约定

- 产件：游戏参数 + `preference`（声明了偏好时）+ 可选 `target_grade`（该产品的档位引用）。
- 批量：游戏参数 + 入口产件的 `preference` + `target_grade`（`select: MATCHED` 时必填，否则可选）；两者原样并入每一条子参数。
- 来源角色：产件声明的每个 `inputs` 角色是同名顶层参数，单件角色一个 `itemRef(来源产品)`，多件角色一个 `itemRef` 数组，顺序即来源顺序（不另存）；装配时校验参数存在、引用的产品正确、产品必填的来源是必填参数。

## 执行

| 阶段 | 产件 | 批量 |
| --- | --- | --- |
| 受理钩子（根在防重之后、建行之前；子在锁路径之后） | 产品仍在用；参数里全部件引用（按 `x-ref`）存在、产品匹配（否则 422 `VALIDATION_FAILED` 带 `REF_NOT_FOUND` / `REF_PRODUCT_MISMATCH`）、未删（409 `ITEM_DELETED`），`lockAlive` 加 `FOR SHARE`，登记为 `job_inputs`（角色 = 顶层参数名）；有 `target_grade` 时冻结阶梯快照 `basis.grade_ladder`（批量的子沿用批量冻结的同产品快照） | `plan(params)` 算出 1–50 条，逐条并入平台参数后按入口参数解析，冻结为 `basis.batch_plan`；全部计划原料一并锁住并登记到根的 `job_inputs`（批量期间不能删除）；同样冻结 `grade_ladder` |
| 步骤 | 叶子：游戏 `execute` → 件数、媒体类型、`validate_content` 校验（不过 → `PRODUCTION_OUTPUT_INVALID`，不可重试）→ 独立小事务 `registerBlob` 并提交 → `putBlob`；编排：游戏 `run` 之后，同样的写对象放在检查点步骤 `production.store`。步骤只返回对象引用 | 按冻结计划逐条提交可选子 `entry:<序号>`（一条失败不取消其他条目），等待全部结束；有失败条目时批量失败：都可重试 → `JOB_BATCH_ENTRY_FAILED`，有不可重试的条目 → 用该条目的失败码（批量随之不可重试） |
| 成功钩子 | 偏好排名（未声明偏好时按产出顺序）→ 前 `recommend` 件推荐（默认：有偏好 1、无偏好 0）→ `createItems`（来源按参数）→ 按名次登记 `job_outputs`（`outputs.first` 即第 1 名） → 用冻结快照 `matchGrade` → 结果 `items[]`（按名次） | 选交按计划顺序、再按名次（`MATCHED` 只取 `matched === true`）；`lockAlive` 后已删除的件不登记，记入结果 `unavailable`；`job_outputs` 按 `selected` 的顺序登记；零命中成功、选交为空 |

- 人工重试批量：成功条目由引擎复用，失败条目开新尝试（子的受理钩子重新检查并锁原料）。
- `readInput` / `readOptionalInput`：按角色取参数里的件 id，短读事务读件的属性与原件引用，事务外读字节并按摘要校验；件已不存在、原件已不在或摘要不符 → `JOB_INPUT_MISSING`（不可重试）。

## 测试

- `test/unit`：参数里的引用、排名与推荐、选交与 `unavailable`、来源绑定与位置；游戏声明转成引擎类型（种类、队列、钩子、平台参数、计划校验、组合运行游戏代码）。
- `apps/server/test/integration/production.test.ts`（装配好的 host，PostgreSQL + MinIO）：叶子产件、接续自身、多件来源、编排产件、组合、批量 `MATCHED` 与零命中、失败条目与重试复用、计划原料的持有者、受理与删件竞态、防重、`validate_only` 一致、原件缺失、取消与操作记录、J1 按引用反查、G4 / G9。
- `apps/server/test/integration/production-crash.test.ts`：worker 在结果事务提交前被杀，恢复后不重复建件、写过的原件都在台账里。
