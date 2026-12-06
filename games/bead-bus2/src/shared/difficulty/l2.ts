// 难度模型 `l2` 的参数（版本 1，B2-0008 §7.1）：L2 普通玩家（k = 2、τ = 0.5、λ = 1），同族玩家 L1；快测 64、加测 192、
// 精测 512 局；38×52 序贯（先 32 局，不显著再补到 64）、评估上限 200，其余尺寸固定局数、评估上限 300；ε = 0.05、
// s = 0.1。难度区间暂定（R42），取自原型分布的粗分段；改写区间或参数即服务端登记项 `l2` 版本 +1。难度区间名避开产品
// 档位 id（intro、casual、challenge、teach）。
import { L2_MODEL } from "../solver/players.ts";
import type { DifficultyMeta, QuickPlan } from "./types.ts";

const GAMES = Object.freeze({ quick: 64, extra: 192, precise: 512 });
const PLAN: QuickPlan = Object.freeze({ quick: GAMES.quick, extra: GAMES.extra, sequential: false, evaluations: 300 });

export const L2_META: DifficultyMeta = Object.freeze({
  player: Object.freeze({ depth: L2_MODEL.depth, temperature: L2_MODEL.tau, free_dock_weight: L2_MODEL.lambda }),
  tiers: Object.freeze({
    starter: Object.freeze([0.9, 1] as const),
    easy: Object.freeze([0.8, 0.95] as const),
    regular: Object.freeze([0.5, 0.75] as const),
    hard: Object.freeze([0.25, 0.45] as const),
    tutorial: Object.freeze([0.85, 1] as const),
  }),
  tolerance: 0.05,
  scale: 0.1,
  games: GAMES,
  plans: Object.freeze({
    default: PLAN,
    sizes: Object.freeze({ s38x52: Object.freeze({ ...PLAN, sequential: true, evaluations: 200 }) }),
  }),
});
