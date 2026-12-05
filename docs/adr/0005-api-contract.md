# ADR-0005：接口合同与生成链路

- 状态：已采纳（2026-11-29，用户「按建议」）
- 日期：2026-11-28

## 背景

ERP3 前后端对接的病根：

1. **合同不自描述**：列表参数在 OpenAPI 里全是 `string`（逗号拼多值、`none` 表示空、`where` 传 JSON 文本），前端拿不到类型。
2. **旁路合同**：后端另发一份「目录」（`list_queries`、枚举中文 `x-enum-titles`）描述别的接口怎么用，前端写引擎在运行时翻译它（`declarationOf`、`defineObject`）。一份合同两条投影。
3. **约定与组件不合**：令牌分页、自定计数与查询协议，antd 组件无法直接用。

用户诉求：「按照行业规范去写前后端对接,而不是自研前端引擎,数据按照规范给」；「设置前端和后端 2 个角色,一起来商量需求怎么做,重新对接接口文档……然后得到不同模块的接口文档,按照接口文档去对接」；「既然能生成 openapi,为啥还需要手写接口文档」→ 同意以生成的 OpenAPI 对齐、只写一页统一规则并由测试检查。

## 决定

### 1. 合同只有一份：生成的 OpenAPI 3.1

```text
后端路由的 zod schema ──(fastify-zod-openapi)──▶ openapi.json ──(openapi-typescript)──▶ packages/api-types（web 与 cli 共用）
                                                        │
                                                        └──▶ tooling/openapi-rules.test.ts（ADR-0006 规则检查）
```

- 不手写接口说明；不设任何描述「别的接口怎么用」的旁路接口。
- 前端与 CLI 只经生成的类型调用；合同变化导致编译失败，即为对接问题暴露。

### 2. 离线导出与漂移检测

- `build(ctx)` 产出路由时不连库、不启动外部服务，`tooling/export-openapi` 可离线生成 `openapi.json`。
- `openapi.json` 与 `packages/api-types` 的生成文件提交进仓库；`pnpm verify` 重新生成并比对，有差异即失败（提醒同一提交更新前端）。
- 接口变化在代码评审中以这两个文件的 diff 呈现。
- **清单从合同推出，不手抄**（用户 2026-12-06，借鉴 Kiln 的生成基线）：HTTP 路由合同的事实只有两处——提交的 `openapi.json`（路由的唯一快照）与 ADR-0040 的登记行（接口准入记录，规则 2），二者由 `openapi-rules` 双向比对。测试与文档不再另列路径清单、端点数量、按里程碑的分组或枚举全集：测试断言推出的不变量（如模块路由一律不 `schema.hide`、开发端点数 = 0040 §2.11 的行数、`/api/openapi.json` 的响应等于应用生成的文档），文档写「见 0040 表 / openapi.json」。加一个端点只改 0040 行与代码，再跑 `pnpm contract:export`。
- 离线导出的文档 = 提交的文档；运行中的 api 只少 dev tag 的操作（`ERP4_DEV_ENDPOINTS` 未开时，ADR-0040 §2.11）。
- 范围只到 HTTP 路由：Job 参数与结果、错误码目录、游戏工具的入参出参是运行时注册数据（G3、G9、G10），不在 `openapi.json` 里，评审看不到它们的 diff；要不要像 Kiln 那样另存快照见 roadmap §5 待议。

### 3. 前后端角色协商

每个模块的接口在实现前协商一次，结果汇总进 [ADR-0040](README.md#h-接口清单最后写) 接口清单：

| 角色 | 输入 | 产出 |
| --- | --- | --- |
| 前端角色 | 需求基线的页面需求、Ant Design Pro 范式、组件的数据约定（如表格的 `current` / `pageSize` / `total`） | 每页需要的数据、操作、筛选与排序 |
| 后端角色 | 业务规则、模块边界、ADR-0006～0011 的统一规则 | 资源、操作、参数与响应、错误码、能否操作的判定 |
| 主 agent | 两方结论 | 仲裁技术分歧；产品语义分歧交用户 |

协商结论只写到「资源 + 操作 + 主要字段 + 错误码 + `actions` 键 + 对应页面」这一层：这一层在实现前以 ADR-0040 为准，变更先改 0040 并经用户确认；字段细节以实现后的 OpenAPI 为准，二者冲突时修正一方并在同一提交同步（ADR-0002）。

### 4. 适用范围

同一套接口供工作台、CLI、AI 编码助手使用；局域网试玩网关是另一组只读接口，同样生成进 OpenAPI（单独 tag）。

## 备选方案

| 方案 | 不选的理由 |
| --- | --- |
| 先手写 OpenAPI，后端照着实现（design-first） | 两份同样的东西易两张皮；代码生成 + 规则测试同样保证规范 |
| tRPC | 不产出 OpenAPI，CLI 与 AI 助手无法通用 |
| ts-rest | zod 4 下 OpenAPI 输出有已知问题 |
| 运行时目录接口描述列表能力 | ERP3 的病根 |

## 后果

- 前端没有翻译层，数据形状由合同保证。
- 后端每个路由都要写完整的 zod schema；这是合同成本。

## 依据

- ERP3：`apps/board/src/api/schema.ts`（`list_items` 参数全为 string）、`apps/board/src/data/list/catalog-declaration.ts`。
- Kiln：ADR-FA-0003（路由与模型是唯一事实来源，OpenAPI 从实际路由生成）。
