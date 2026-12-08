// 两端共用的规则与数据（服务端与试玩器都用）。纯、确定：不用 node:*、Math.random、Date.now（ADR-0028）。
// 尺寸预设与上限、随机流；结算核心 `rules/`、关卡读取器与属性派生 `level/`、会话 `play/`、求解器、模拟玩家与读数 `solver/`、
// 车队、画作特征 `features/`、规格 `spec/`、排布策略 `layouts/`、受控加难 `harden/`。
export * from "./curve.ts";
export * from "./difficulty/index.ts";
export * from "./features/index.ts";
export * from "./fleet.ts";
export * from "./harden/index.ts";
export * from "./layouts/index.ts";
export * from "./level/attributes.ts";
export * from "./level/format.ts";
export * from "./level/mechanism-rules.ts";
export * from "./limits.ts";
export * from "./palette.ts";
export * from "./play/cue-edges.ts";
export * from "./play/cues.ts";
export * from "./play/game.ts";
export * from "./play/presenter.ts";
export * from "./play/session.ts";
export * from "./play/stage.ts";
export * from "./play/themes/learn.ts";
export * from "./play/themes/workshop.ts";
export * from "./play/timing.ts";
export * from "./play/tokens.ts";
export * from "./random.ts";
export * from "./rules/algorithms.ts";
export * from "./rules/board.ts";
export * from "./rules/core.ts";
export * from "./rules/mechanisms.ts";
export * from "./sizes.ts";
export * from "./solver/deep.ts";
export * from "./solver/detmath.ts";
export * from "./solver/players.ts";
export * from "./solver/readings.ts";
export * from "./solver/solve.ts";
export * from "./solver/table.ts";
export * from "./spec/index.ts";
export * from "./tiers.ts";
