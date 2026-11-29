# ADR-0013：模块分层与注册装配

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

ERP3：五层 + 轻量 CQRS 四目录（commands / queries / repositories / queries 实现），规则多；`ModuleBuild` 26 个槽、`PlatformModule` 13 个，靠 `late()` 延迟取值撑循环初始化；扩展机制 5 种。Kiln：五层**按需创建**、模块只开三个入口；`ModuleDef` + `build(ctx)` 的 Pure DI，注册表冻结后统一校验；注册判据「只有需要启动前校验、持有资源或要对外公布的东西才注册」（FA-0012）。用户另裁定「不做运行时切换」算子（需求 §9）。

## 决定

### 1. 模块内分层（按需创建）

```text
modules/<模块>/
  contract/        对外合同：服务接口、DTO 类型、错误码声明（纯声明），由 index.ts 重导出
  domain/          业务规则、实体、值对象（纯 TS，不依赖框架）
  application/     用例（一个写操作一个文件，接收 Tx，不自己开事务）、查询函数、端口（ports.ts）
  infrastructure/  表定义、仓储与查询实现、外部适配
  interface/       路由（zod schema）、Job 类型、队列、定时声明；入口在这里开事务
  module.ts        defineModule（只被 host 引用）
  README.md        细节层
```

- 没有表的模块只需 `contract/`、`interface/`、`module.ts`。
- 读写不拆目录：查询函数放 `application/`，SQL 放 `infrastructure/`。
- 依赖：`interface → application → domain`；`infrastructure` 实现 `application/ports.ts`；`domain` 只依赖本模块 `contract/`。

### 2. `defineModule`

```ts
export default defineModule({
  name: "albums",
  depends: ["items", "jobs"],
  settings: AlbumsSettings,          // zod，可选
  errors: [ALBUM_NOT_FULL, …],       // 静态声明
  build(ctx) {
    return { routes, jobs, queues, schedules, referenceCheckers, trashKinds, configCheckers };
  },
});
```

- 返回的全是不可变值；`ctx` 提供：冻结的注册表（游戏声明、错误码、Job 类型）、平台服务（数据库、对象存储、Job 提交、操作记录、日志）、本模块配置、所依赖模块的服务实例。
- **两段装配**：① 收集全部模块的静态声明与全部游戏的 `defineGame`，冻结；② 按 `depends` 拓扑序依次 `build`，后者拿到前者的服务。禁止延迟取值；需要循环时说明边界划错了。
- host 的 `MODULES = [...]`、`GAMES = [...]` 显式列出；平台 `jobs`、`audit` 也是 `defineModule`，与业务模块走同一装配。
- host 是唯一的接线处：把 `schedules` 的 `scan(tx)` 注入 `jobs` 的定时（ADR-0014 §7），这是显式接线，不是新的扩展机制。

### 3. 登记项（只有这些）

| 登记项 | 为什么要登记 |
| --- | --- |
| 路由 | 对外公布（OpenAPI）；可带分组（如 `group: "play-gateway"`），见下文 |
| Job 类型、队列 | 启动前校验、引擎持有 |
| 系统定时 | 写入定时表（ADR-0017） |
| 错误码 | 对外公布、校验唯一与前缀 |
| 引用检查器 `{ kind, check(tx, ids) → holders[] }` | 删除前列出持有者（id、种类、名称） |
| 回收站种类 `{ kind, restoreAfter[], list, restore, purge }` | 统一回收站与恢复顺序（ADR-0020） |
| 配置检查器 `{ code, check(tx, game) → issues[] }` | 读时汇总运行时配置问题（未设生图供应商、阶梯失效、定时定义失效），驱动 `GET /config-issues` |

路由分组（agent 裁决，M4 审查）：
- `build` 返回的路由可带 `group`；同一组的路由由 host 放进一个带专用 prefix 的 Fastify 封装作用域注册，组需要的插件（如试玩网关的 `@fastify/cors`）只在这个作用域里注册（ADR-0029 §3）。没有 `group` 的路由照旧注册在根作用域。
- 组的 prefix 不得是任何其他路由路径的字符串前缀：`@fastify/cors` 的预检路由 `OPTIONS <prefix>*` 按字符串前缀匹配（M4 调研：`/play` 会匹配到 `/playground`），由装配校验与测试守住。
- 一组路由可被 host 单独装配进另一个 Fastify 实例（如局域网试玩监听，ADR-0029 §4），该实例只注册这一组与它的静态资源。

### 4. 装配校验（一次报全）

重名；引用不存在（预设指向的 Job 类型、曲线所引用的档位须在该产品的 `default_grades` 中……）；游戏 Job 参数不得使用平台保留键（ADR-0025）；Job 类型命名 `<模块或游戏>.<名称>`；队列已声明；错误码唯一且游戏码带前缀；`restoreAfter` 无环；`depends` 与 `package.json` 一致。

补充（M1 实施）：Job 类型命名为 `<命名空间>.<名称>`；平台模块的命名空间是模块名，游戏的命名空间由游戏自定（如 `card.draw`、`notes.make`），但不得与任何平台模块同名；类型名在「本游戏 + 平台」范围内唯一。


### 5. 扩展机制只有两种

游戏声明（ADR-0027）与平台服务注入。不做运行时选用实现、试算、广播登记。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 装饰器 / 导入即注册 | 注册依赖导入顺序，测试与卸载难 |
| DI 容器（如 tsyringe、inversify） | 多一套绑定与作用域规则；Pure DI 足够 |
| 按读写拆目录 | 原型期没有收益，多一套规则 |

## 后果

- 删除一个模块 = 删目录 + host 去掉一行 + 删迁移里的 schema。
- 跨模块循环会在装配时暴露，逼着修正边界。

## 依据

- Kiln：ADR-FA-0001、FA-0012，`ARCHITECTURE.md` §3–§4。
- ERP3：`packages/registry/src/index.ts`、`runtime/late.ts`、ADR-0020 §1、ADR-0031 ⑦。
