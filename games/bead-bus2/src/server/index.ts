// 只在服务端跑的游戏代码（可用 Node 内置模块与 @erp4/sdk，碰不到数据库）。合同先行阶段只有 Job 合同与曲线 / 阶梯
// 声明；画作管线 `art/`（2B）、出关编排与搜索 `search/`（2A、3C）、导出器（3C）由后续块填充。
export * from "./curve.ts";
export * from "./job-schemas.ts";
