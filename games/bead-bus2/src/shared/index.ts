// 两端共用的规则与数据（服务端与试玩器都用）。纯、确定：不用 node:*、Math.random、Date.now（ADR-0028）。
// 规则核心 `core/`（零依赖子包：结算核心、关卡读取器、随机流、规则上限与调色板）；属性派生与出题约束 `level/`、会话 `play/`、求解器、模拟玩家与读数 `solver/`、
// 车队、画作特征 `features/`、规格 `spec/`、排布策略 `layouts/`、受控加难 `harden/`。
export * from "./core/index.ts";
export * from "./curve.ts";
export * from "./difficulty/index.ts";
export * from "./features/index.ts";
export * from "./fleet.ts";
export * from "./harden/index.ts";
export * from "./layouts/index.ts";
export * from "./level/attributes.ts";
export * from "./level/mechanism-rules.ts";
export * from "./limits.ts";
export * from "./play/cue-edges.ts";
export * from "./play/cues.ts";
export * from "./play/game.ts";
export * from "./play/presenter.ts";
export * from "./play/session.ts";
export * from "./play/stage.ts";
export * from "./play/themes/learn.ts";
export * from "./play/timing.ts";
export * from "./play/tokens.ts";
export * from "./sizes.ts";
export * from "./solver/deep.ts";
export * from "./solver/detmath.ts";
export * from "./solver/players.ts";
export * from "./solver/readings.ts";
export * from "./solver/solve.ts";
export * from "./solver/table.ts";
export * from "./spec/index.ts";
export * from "./tiers.ts";
