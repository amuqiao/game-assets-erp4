// 时长方案（B2-0018 §6）：呈现时间线读的全部时长与速度，整数 tick（60 tps）与 du / tick（du = 参考像素的 1/10）。
// 归还时序（车到位、前移停稳、珠子起身与速度、满载到车位释放、第六车位开放）决定会话阶段何时切换；`departTicks`
// 只影响离场的位置，不切换任何阶段。同一个被接受的动作序列，在任何方案下结局都相同（T1）。
import { centreOf, LEARN_LAYOUT, type StageLayout } from "./stage.ts";

export interface TimingPlan {
  /** 车速（前移、驶入），du / tick。 */
  readonly carSpeed: number;
  /** 驶向车位的时长 = clamp(driveBaseTicks + ceil(路程 / carSpeed), 1, driveMaxTicks ?? ∞)。 */
  readonly driveBaseTicks: number;
  readonly driveMaxTicks: number | null;
  /** 前车离开到后车起动的延迟；计入 `Move.start`，延迟期间车停在原位。 */
  readonly shiftDelayTicks: number;
  /** 豆子基础跑速，du / tick。 */
  readonly beadSpeed: number;
  /** `canDepart` 首次成立后再等多久起身。 */
  readonly beadStartDelayTicks: number;
  /** 收尾加速倍数（`endgame`：所有列都没有车了，D2-44）。 */
  readonly endgameBoost: number;
  /** 人流错开的幅度（相对列距）。 */
  readonly crowdSpread: number;
  /** 最后一颗豆子上车 → depart（释放车位）。 */
  readonly doorTicks: number;
  /** 离场出屏，只影响位置。 */
  readonly departTicks: number;
  /** 第六车位开放演出。 */
  readonly sixthTicks: number;
}

/** 舍入统一用 floor(x + 0.5)：与 JS 的 `Math.round` 在本游戏的取值域内一致（T6 证明），C# 端用 `Math.Floor(x + 0.5)`。 */
export const roundHalfUp = (x: number): number => Math.floor(x + 0.5);

/** 默认方案：B2-0009 的现值（车速约 290 参考像素 / 秒，豆子约 130 参考像素 / 秒）。 */
export const DEFAULT_PLAN: TimingPlan = {
  carSpeed: 48,
  driveBaseTicks: 0,
  driveMaxTicks: null,
  shiftDelayTicks: 0,
  beadSpeed: 22,
  beadStartDelayTicks: 0,
  endgameBoost: 2,
  crowdSpread: 0.15,
  doorTicks: 14,
  departTicks: 30,
  sixthTicks: 30,
};

/** 学习版版面里相邻车位的平均间距（du）。 */
const learnDockPitch = (layout: StageLayout): number => {
  const first = centreOf(layout.docks[0] as StageLayout["docks"][number]).x;
  const last = centreOf(layout.docks[5] as StageLayout["docks"][number]).x;
  return roundHalfUp(((last - first) / 5) * 10);
};

/** 学习版方案初值（B2-0018 §6；tick = 竞品帧 × 2，量不出的是「补齐」）。 */
export const LEARN_PLAN: TimingPlan = {
  carSpeed: roundHalfUp(learnDockPitch(LEARN_LAYOUT) / 8),
  driveBaseTicks: 14,
  driveMaxTicks: 50,
  shiftDelayTicks: 4,
  beadSpeed: 65,
  beadStartDelayTicks: 5,
  endgameBoost: 1,
  crowdSpread: 0.15,
  doorTicks: 70,
  departTicks: 50,
  sixthTicks: 30,
};

/** 驶入 / 前移的时长（tick）：clamp(base + ceil(路程 / carSpeed), 1, max ?? ∞)。前移用 base = 0、无上限。 */
export function travelTicks(plan: TimingPlan, distance: number, base: number, max: number | null): number {
  const ticks = base + Math.ceil(distance / plan.carSpeed);
  return Math.max(1, max === null ? ticks : Math.min(ticks, max));
}
