# @erp4/server

后端进程（api、worker）与组合根 `host/`（细节层，ADR-0013）。

## host/assembly

| 文件 | 内容 |
| --- | --- |
| `assemble.ts` | 两段装配：`collect`（收集模块静态声明与全部 `defineGame`，校验后冻结注册表并按 `depends` 拓扑排序）→ `build`（按序 `build(ctx)`，`ctx.use` 只给 `depends` 里的服务，再校验登记结果） |
| `validate-game.ts`、`validate-products.ts` | 游戏声明校验：id 与错误前缀、注册数据上限 200、重名、内部引用、属性类型与约束、档位条件、保留参数键 `preference` / `target_grade`、参数能转 JSON Schema 且 `x-ref` 指向本游戏产品、预设参数合 schema |
| `host-module.ts` | 从模块包的 `package.json` 读依赖，供 `depends` 一致性比对（`@erp4/platform` 作为底座不参与反向比对） |
| `problems.ts` | `Problems` 收集器与 `AssemblyError`：每段一次报全；第二段只在第一段通过后运行 |

进程入口（`src/api.ts`、`src/worker.ts`）与 `MODULES` / `GAMES` 清单在 M1 第 5 步接入。
