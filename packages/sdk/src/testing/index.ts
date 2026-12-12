// @erp4/sdk/testing: 游戏单元测试的辅助（ADR-0027 §5、§7）。伪造上下文（ADR-0028 §3）、与引擎同形的 Job 夹具 `runJob`、
// 生成 Job 接入测试的 `describeJobContract`、生成工具接入测试的 `describeToolContract`（§8）、生成策略登记表合同测试的 `describeRegistryContract`（§9）。
export * from "./attributes.ts";
export * from "./contract.ts";
export * from "./fake-context.ts";
export type { TestInputItem } from "./inputs.ts";
export * from "./registry-contract.ts";
export * from "./run-job.ts";
export * from "./tool-contract.ts";
