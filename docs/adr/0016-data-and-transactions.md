# ADR-0016：数据访问、事务与迁移

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

ERP3 用 Drizzle + 每模块一个 schema，事务只在入口开（AGENTS 规则 5），这些有效。Kiln 把事务拆成三件：不透明的 `Tx`、只给仓储的 `conn_of`、只给入口的 `transactions`，由依赖检查强制。对抗审查指出：DBOS 事务内入队要求拿到同库上已开事务的 `pg` client。

## 决定

### 1. 数据库

- 一个 PostgreSQL 数据库；每个模块一个 schema（`items`、`albums`…）；平台表在 `jobs`、`audit` schema；DBOS 系统表在它自己的 schema。
- 驱动 node-postgres（`pg`）；Drizzle ORM 只用查询构建器（`select / insert / update / delete` 与 `sql` 模板），不用关系查询 API。
- 每个模块的表定义在 `infrastructure/tables.ts`，经包入口 `./tables` 只开放给迁移。

### 2. 事务

| 件 | 是什么 | 谁能用 |
| --- | --- | --- |
| `Tx` | 不透明的品牌类型 | 用例、仓储的参数 |
| `connOf(tx)` | 取出 Drizzle 实例与底层 `pg.ClientBase` | 只有模块 `infrastructure/` 与 `packages/jobs` |
| `transaction(fn)` | 开事务 | 只有入口：HTTP 处理、Job 步骤、启动任务（CLI 业务操作经 HTTP，不直接开启数据库事务） |

- 用例与仓储只接收 `Tx`，不自己开事务；一次请求一个事务，响应前提交。唯一例外是操作记录导出（ADR-0040 U2）：在只读快照事务里边取边写响应，出错时销毁连接并回滚，不正常结束响应（ADR-0021 §3，M5 审查）。逐项独立的批量也在这一个事务里，每项一个 `SAVEPOINT`，失败项回滚到保存点（ADR-0009 §4）。
- 隔离级别默认 READ COMMITTED；需要防并发的写用条件更新或 `SELECT … FOR SHARE / FOR UPDATE`，在仓储里显式写；跨模块的存在校验经对方合同加锁（如 `items.lockAlive`，ADR-0012）。

### 3. 迁移

- drizzle-kit 用单一 `migrations/` 目录，`schemaFilter` 覆盖全部模块 schema；生成 SQL 后人工审阅提交。
- DBOS 系统表由 DBOS 自己迁移。
- 平台迁移只改结构和平台语义，不写具体游戏；游戏数据的修正走游戏声明的升级步骤（ADR-0043 §8）。单元测试按结构检查：迁移 SQL 里不得拿字符串字面量去比较或赋值给 `game_id`、`exporter`、`type`、`format` 这类游戏命名的列。0028、0029、0032 是此前写下的例外，按文件内容摘要列入白名单，文件一改即失效。
- 开发期从简：可以直接改迁移并重建开发库，不写兼容；种子脚本补数据。

### 4. 标识与时间

- id：UUIDv7（应用生成，按时间有序）；对外是不透明字符串；短码 = id 末 6 位，只用于显示。
- 时间：`timestamptz`，接口 RFC 3339 UTC；定时任务另存 IANA 时区名。
- 金额：整数微单位（`micros`），按币种分开存（ADR-0019）。

### 5. 约束兜底

本模块内的规则尽量用数据库约束兜底（唯一、检查、外键仅限模块内）；跨模块不建外键。

### 6. 仓储测试

仓储只在真实 PostgreSQL（Testcontainers）上测；业务规则在 domain 纯函数单测，不再为每个仓储写内存实现与合同测试（对抗审查 follow-up 7：降低非全栈维护者的负担）。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| Kysely | 与 Drizzle 相近；Drizzle 另有 schema 与迁移生成 |
| Prisma | 引擎二进制、事务与 DBOS 共用 client 不便 |
| postgres.js 驱动 | DBOS 入队要 `pg` client |
| 内存仓储 + 合同测试（Kiln） | 两套实现维护成本高；Testcontainers 足够快 |

## 后果

- 受理事务可以把同一个连接交给 DBOS 入队。
- 测试需要 Docker；纯业务规则仍可无库单测。

## 依据

- Kiln：ADR-FA-0005；ERP3：AGENTS 规则 4–5、`packages/kernel` 事务实现；DBOS `client.d.ts`。
