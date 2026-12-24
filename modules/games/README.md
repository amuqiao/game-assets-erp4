# @erp4/mod-games

游戏注册数据的只读投影、游戏工具的列出与调用、启动时的产品同步（细节层）。规则与理由以 [ADR-0011](../../docs/adr/0011-words-and-registry-data.md)（注册数据是普通资源）、[ADR-0012](../../docs/adr/0012-module-map.md)、[ADR-0023](../../docs/adr/0023-products-attributes-grades.md) §1–2 与 [ADR-0040](../../docs/adr/0040-api-inventory.md) §2.1 为准。

## 入口

| 子路径 | 内容 | 谁能用 |
| --- | --- | --- |
| `@erp4/mod-games` | `GamesService`（`syncProducts(tx)`、`deactivatedProducts(tx, game_id)`、`declaredProduct(game_id, product_id)`：代码里声明的产品按 G2 的 `Product` 投影，W1 用它）、`ProductSyncReport`、`DeactivatedProduct` | host、其他模块（`items` 读已停用产品的最后声明，以便其件仍能显示标题、按属性类型读取） |
| `@erp4/mod-games/module` | `gamesModule`（`depends: ["jobs"]`） | 只有 host |
| `@erp4/mod-games/tables` | `games.products` | 只有迁移 |

## 接口

| # | 路径 | 数据来源 |
| --- | --- | --- |
| G1 | `GET /api/games` | 冻结注册表，按声明顺序 |
| G2 | `GET /api/games/{game_id}/products` | 先列代码中声明的产品（`deactivated_at = null`），再列已离开代码的登记行（最后一次同步的声明快照 + 停用时间） |
| G3 | `GET /api/games/{game_id}/job-types` | 本游戏的类型按声明顺序，再列平台模块的类型；队列、重试、超时、错误码、参数与结果 schema 取引擎实际运行的类型（host 装配后由 `jobs` 服务给出），产品、来源、单张与批量偏好取游戏声明。可选的生产方式由游戏登记，投影为同组任务共享的 `production_method`（入口、批量任务、主产品、用途），未登记返回 null，仍单独列出公开任务；参数 schema 是 zod 生成的 JSON Schema 2020-12，引用带 `x-ref`，可用 `x-parameter-role` 声明调参字段（`TUNING`）或百分比控件（`PERCENT`），在一个顶层属性用 `x-draft-preview` 声明生产预览播放器和字段（[ADR-0033](../../docs/adr/0033-forms.md)） |
| G4 | `GET /api/games/{game_id}/presets` | 游戏声明的预设，按声明顺序；`fill` 缺省为 `[]` |
| G9 | `GET /api/games/{game_id}/error-codes` | 平台、模块与本游戏的错误码，按登记顺序；本游戏前缀的 `origin = GAME`，其余 `PLATFORM`；别的游戏的码不列 |
| G10 | `GET /api/games/{game_id}/tools` | 游戏声明的工具，按声明顺序；`input_schema` / `output_schema` 在装配后由 zod 生成一次（ADR-0027 §8） |
| G11 | `POST /api/games/{game_id}/tools/{tool_name}:call` | 同步执行工具（SDK `invokeTool`：入参解析 → `run` → 出参解析），不开事务、不写库、不审计；入参不合 422 `VALIDATION_FAILED`（指针在 `/input` 下），未知工具 404 `TOOL_NOT_FOUND`，工具抛错 500 `TOOL_FAILED`、结果不合 500 `TOOL_OUTPUT_INVALID`（带 `detail`，错误进日志）；每次调用记 `games.tool_called`（耗时、结果，不记入参出参） |

列表只接受 `page` / `page_size`，不接受筛选、搜索与排序（ADR-0040 §1.2）；未知游戏 404 `GAME_NOT_FOUND`。产件与批量类型的参数含平台保留参数 `preference` / `target_grade`，`result_schema` 是平台固定外壳（`items[]` / `entries[]`），都由 `production` 模块把游戏声明转成引擎类型时给出（`modules/production/contract/shapes.ts`），本模块原样投影。

## 表 `games.products`

| 列 | 说明 |
| --- | --- |
| `game_id`、`product_id` | 主键 |
| `declaration` | G2 发布的产品表示（不含 `deactivated_at`），每次同步时刷新 |
| `position` | 最后一次同步时在声明中的序号 |
| `registered_at` | 首次登记时间，之后不变 |
| `deactivated_at` | 离开代码的时间；回到代码时清空 |

## 产品同步

api 与 worker 启动时各跑一次（`source = STARTUP`，独立事务）：代码里新增的登记、仍在的刷新声明与序号；代码里消失的产品进入产品计划等用户确认（ADR-0043 §3）。整个游戏从代码消失时，它的产品不进产品计划，改由下线计划处理（ADR-0043 §8）。

## 游戏级生命周期

api 启动依次：登记游戏 → 同步产品 → 导出器曾用名 → 档位 → 提交升级 → 系统定时（`apps/server/host/api.ts`）。

- 登记与下线：[登记](application/register-games.ts)、[下线计划与执行](application/retirement.ts)、[接口 G16–G17](interface/retirement-routes.ts)、[平台 Job](interface/lifecycle-jobs.ts)；各模块的清点与清除登记在 `gameData`（各模块 `infrastructure/game-data.ts`），残留扫描在 [residue.ts](infrastructure/residue.ts)。
- 升级：[提交规则](application/upgrades.ts)，模块合同见 albums、items 的 `upgrade-contract.ts`。
- 验证：`TEST_WORKERS=2 pnpm exec vitest run --project unit modules/games`；端到端 `--project integration apps/server/test/integration/game-retirement.test.ts`。并发同步用事务级 advisory lock 串行。纯比较逻辑在 `domain/sync-plan.ts`。

## 测试

- `test/unit`：同步计划、投影（JSON Schema 与 `x-ref`、平台 / 游戏类型的合并）。
- `test/http`：G1–G3 的分页、顺序、停用产品、未知游戏、拒绝排序参数（伪造数据库与类型目录）；G10–G11 的列出、调用、三种失败与 `X-Client`。
- `test/integration`：同步在 PostgreSQL 上的登记、刷新、停用、恢复、首次登记时间不变、并发串行。

游戏登记会先锁定登记行并核对下线 Job。排队或运行中的下线阻止同 ID 重新登记。分段清理、证据清扫和最后提交均核对原登记的计划摘要，证据清扫期间保留执行租约与行锁，进程取消后重新登记也不会被迟到的清理覆盖。并发回归位于 `apps/server/test/integration/game-retirement.test.ts`。

升级声明须填写正整数 `revision`。更改升级函数、它引用的函数或常量时递增修订，失败的旧修订会按新摘要重新提交。已经成功的升级 id 不重复执行，后续动作使用新的 id。没有游戏数据需要升级时不声明空步骤。
