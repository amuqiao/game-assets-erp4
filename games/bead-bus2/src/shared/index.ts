// 两端共用的规则与数据（服务端与试玩器都用）。纯、确定：不用 node:*、Math.random、Date.now（ADR-0028）。
// 档位表、曲线、上限与随机流（合同先行）；结算核心 `rules/`、关卡读取器 `level/`、会话 `play/`、求解器与读数
// `solver/`、车队派生（2A）；tick 循环、呈现时间线与参考舞台 `play/`（3D）。
export * from "./curve.ts";
export * from "./derive.ts";
export * from "./exposure.ts";
export * from "./fleet.ts";
export * from "./grading.ts";
export * from "./level/format.ts";
export * from "./limits.ts";
export * from "./palette.ts";
export * from "./play/game.ts";
export * from "./play/presenter.ts";
export * from "./play/session.ts";
export * from "./play/stage.ts";
export * from "./random.ts";
export * from "./rules/algorithms.ts";
export * from "./rules/board.ts";
export * from "./rules/core.ts";
export * from "./solver/readings.ts";
export * from "./solver/solve.ts";
export * from "./solver/table.ts";
export * from "./tiers.ts";
