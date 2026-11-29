// 两端共用的规则与数据（服务端与试玩器都用）。纯、确定：不用 node:*、Math.random、Date.now（ADR-0028）。
// 合同先行阶段只有档位表、曲线、上限与随机流；规则核心 `rules/`、关卡格式 `level/`、会话 `play/` 由后续块填充
// （2A 规则与求解、3D 试玩器）。
export * from "./curve.ts";
export * from "./derive.ts";
export * from "./limits.ts";
export * from "./palette.ts";
export * from "./random.ts";
export * from "./tiers.ts";
