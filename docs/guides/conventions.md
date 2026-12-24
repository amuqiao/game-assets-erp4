# 编码约定

细节层：只列写代码时要查的约定与出处，规则本身以 AGENTS 与所引 ADR 为准，不在此重复理由。

## 通用

- TypeScript strict（含 `exactOptionalPropertyTypes`、`noUncheckedIndexedAccess`）；Node 直接运行 `.ts`，导入带扩展名。格式与 lint 只看 Biome（`pnpm format`）。
- 语言（AGENTS §7）：代码标识符、错误码与日志事件名、测试名、开发者诊断信息（异常消息、日志 `msg`）用英文；代码注释、文档、界面文案与给用户看的错误文字（problem 的 `title`、`detail`）用中文。已有英文注释不批量改写，改到哪段顺手改成中文。注释写「为什么」，文件头一段说明职责与所依 ADR。
- 失败显式：配置与输入严格读取，未知字段报错，不吞异常、不加没有需求的兜底（AGENTS §8）。
- 依赖：新增运行时依赖先改 [ADR-0004](../adr/0004-tech-stack.md) 并经用户确认，锁精确版本。

## 后端

- 请求路径：路由（解析、开事务）→ 用例 → 仓储 / 合同（[ADR-0041](../adr/0041-fullstack-layers-and-contracts.md)）；事务只在入口开（[ADR-0016](../adr/0016-data-and-transactions.md)）。
- 接口形状、命名、分页、`validate_only`、ETag 与偏差：[ADR-0006](../adr/0006-api-guidelines.md)、[ADR-0007](../adr/0007-list-query-count.md)、[ADR-0009](../adr/0009-concurrency-idempotency-batch.md)；错误码与 problem+json：[ADR-0008](../adr/0008-errors-and-validation.md)。
- zod 约定（`z.preprocess` 而非 `z.coerce`、自定义方法路径写法）：ADR-0004「M1 验证结论」。
- 游戏登记表：表名 `<名>_CRAFTS` / `<名>_RULERS`，`kind` 写在合同里、以 `_craft` / `_ruler` 结尾（造表时检查），项用合同的 `define` 定义、本身就是带校验的函数；工序写普通函数、不登记（[ADR-0027 §9](../adr/0027-game-sdk.md)）。
- 日志：pino 结构化字段，不记令牌与完整请求体（[ADR-0022](../adr/0022-config-logging-observability.md)）。

## 工作台（`apps/web`）

| 事项 | 约定 | 出处 |
| --- | --- | --- |
| 目录与依赖 | `pages → components、api、dicts、lib`；`components` 对 `api` 只许类型引用；只有 `api/` 引用 openapi-fetch；`pages/*` 互不引用 | [ADR-0031](../adr/0031-frontend-architecture.md) §1（dependency-cruiser 强制） |
| 路由 | 代码路由 `/games/$gameId/<页>`，搜索参数用 zod 声明，非法值回落默认；抽屉对象是 `open=<种类>:<id>` | ADR-0031 §2 |
| 数据 | 每个资源一个 `api/queries/<资源>.ts`，查询键 `[game_id, 资源, 参数]`；注册数据一次取全、前端本地筛 | ADR-0031 §3–§4 |
| 错误 | 显示 problem 的 `title`（`errorTitle`）；能否操作读 `actions` | AGENTS §3 #12 |
| 组件 | antd 原生 → 准入库 → 四个薄封装（`PageContainer`、`ListTable`、`DetailDrawer`、`StatusTag`，props ≤ 12、单文件 ≤ 300 行）与白名单部件；每页显式写列 | [ADR-0032](../adr/0032-page-paradigm-and-components.md) |
| 滚动 | 页头固定、主体唯一滚动区；表头单元格 CSS sticky；禁止 `Table` 的 `scroll` 与 `sticky` | ADR-0032 §4 |
| 抽屉 | 抽屉内浏览落在路由历史上（`useDrawerHistory`） | [ADR-0034](../adr/0034-list-detail-drawer.md) §4 |
| 视觉与词 | 默认蓝、五类标签只经 `StatusTag`；平台枚举中文只在 `dicts/`，游戏的词来自注册数据；术语表 | [ADR-0035](../adr/0035-visual-tags-terms.md)、[ADR-0011](../adr/0011-words-and-registry-data.md) |
| 本机偏好 | `localStorage` 键前缀 `erp4:`，与游戏相关的键带游戏 id | ADR-0031 §3 |

## CLI（`apps/cli`）

业务命令经 HTTP 调 api，本地 PNG、音频工序直接处理文件，游戏脚手架处理仓库文件；写请求带 `X-Client: CLI`（[ADR-0038](../adr/0038-local-run-cli-seeds.md) §3）。命令与退出码见[命令索引](commands.md)，不在这里重复。每个子命令自己声明选项表（`node:util` 的 `parseArgs`），命令表 `COMMANDS` 同时用于分发、帮助与索引测试。本机用 `pnpm erp4 …`（读 `.env` 的 `ERP4_API_URL`）。
