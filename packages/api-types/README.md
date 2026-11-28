# @erp4/api-types

由 `openapi.json` 生成的接口类型（ADR-0005），工作台、CLI 与试玩器（只许 `import type`）共用。只生成，不手改：`pnpm contract:export` 写入 `openapi.json` 与 `src/index.ts`，contract 层的漂移测试比对二者（ADR-0005 §2）。
