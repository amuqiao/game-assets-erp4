// cue → 动画槽（B2-0018 §4，T5）。编译器保证覆盖全部 `CueKind`；没有动画的写 `[]`。槽只做装饰：位置读快照，
// 所以这里没有「行驶多久」之类与时长方案重复的数。主题只提供槽参数（时长、延迟、缓动、槽自己的参数）。
import type { CueKind } from "../../../src/shared/index.ts";
import type { CueTable } from "./cue-table.ts";
import { type SlotCall, type SlotCtx, slotParam } from "./fx.ts";

/** 双车的键：两辆车 id 排序后连起来。 */
export const pairKey = (ids: readonly string[]): string => [...ids].sort().join("|");

export const CUE_SLOTS: CueTable<SlotCall, SlotCtx> = {
  // 清场：Fx 收到 level.transition 就清掉全部记录（直接切换，没有过渡）。
  "level.restarted": [{ slot: "level.transition", target: "stage", state: "clear" }],
  "level.started": [{ slot: "level.transition", target: "stage", state: "start" }],
  "column.settled": [],
  // 门开；行驶尾迹到此为止（已有的点继续淡出）。
  "car.arrived": (cue) => [
    { slot: "car.doors", target: cue.carId, state: "open" },
    { slot: "car.trail", target: cue.carId, state: "off" },
  ],
  "bead.lifted": (cue) => cue.seqs.map((seq) => ({ slot: "bead.pop", target: String(seq) })),
  // 座位数字直接跳变，没有动画（badge.bump 的 seat 分支）。
  "bead.boarded": [],
  "car.full": (cue, { theme, plan }) => [
    { slot: "car.full", target: cue.carId, n: cue.dock },
    {
      slot: "car.doors",
      target: cue.carId,
      state: "close",
      delayTicks: Math.max(0, plan.doorTicks - slotParam(theme, "car.doors", "leadTicks")),
      durTicks: slotParam(theme, "car.doors", "closeTicks"),
    },
  ],
  "dock.released": (cue) => [
    { slot: "car.trail", target: cue.carId, state: "depart" },
    { slot: "dock.tick_linger", target: String(cue.dock) },
  ],
  "sixth.opened": [],
  "tap.accepted": (cue) =>
    cue.carIds.flatMap((id): SlotCall[] => [
      { slot: "car.lift", target: id },
      { slot: "car.trail", target: id, state: "drive" },
    ]),
  "tap.rejected": (cue) => {
    const ids = [cue.carId, cue.partnerId].filter((id): id is string => id !== undefined);
    return ids.map((id): SlotCall => ({ slot: "car.reject", target: id, state: cue.reason }));
  },
  "mystery.revealed": (cue) => [{ slot: "reveal", target: cue.carId }],
  "freeze.ticked": (cue) => [
    { slot: "badge.bump", target: `freeze:${cue.carId}` },
    { slot: "freeze.crack", target: cue.carId, n: cue.left },
  ],
  "freeze.thawed": (cue) => [
    { slot: "freeze.shatter", target: cue.carId, state: cue.atFront ? "front" : "back" },
    { slot: "freeze.crack", target: cue.carId, n: 0 },
  ],
  "tunnel.ticked": (cue) => [{ slot: "badge.bump", target: `tunnel:${cue.col}` }],
  "tunnel.opened": (cue) => [{ slot: "tunnel.open", target: String(cue.col) }],
  "pick.entered": [{ slot: "pick.mode", target: "stage", state: "in" }],
  "pick.exited": (_, { theme }) => [
    { slot: "pick.mode", target: "stage", state: "out", durTicks: slotParam(theme, "pick.mode", "exitTicks") },
  ],
  // 换位的车位置读快照，演出期间没有额外装饰。
  "shuffle.done": [],
  "tool.refused": (cue) => [{ slot: "tool.deny", target: cue.tool }],
  "sixth.claimed": (_, { plan }) => [{ slot: "sixth.open", target: "dock", durTicks: plan.sixthTicks }],
  // 锁满之后走常规满载（car.full），这里只关弹窗。
  "revive.applied": (_, { theme }) => [popupClose(theme)],
  "revive.declined": (_, { theme }) => [popupClose(theme)],
  // 空位警告是视图的判断：拿 free 和主题阈值比较，决定车位框是否变红。
  "dock.free": (cue, { theme }) => [
    { slot: "dock.warn", target: "docks", state: cue.free <= theme.warnFreeMax ? "on" : "off" },
  ],
  "pair.armed": (cue) => [{ slot: "pair.link", target: pairKey(cue.carIds), state: "lit" }],
  "pair.disarmed": (cue) => [{ slot: "pair.link", target: pairKey(cue.carIds), state: "dim" }],
  "tunnel.revealed": (cue) => [{ slot: "reveal", target: cue.carId }],
  "reaction.started": [],
  "reaction.ended": [],
  // 全部车位对勾闪一轮（flash，时长取槽的 durTicks）→ 标题弹出（title，延迟一轮）→ 出现「重新开始」。
  "level.won": (_, { theme }) => [
    { slot: "level.win", target: "flash" },
    {
      slot: "level.win",
      target: "title",
      delayTicks: theme.slots["level.win"].durTicks,
      durTicks: slotParam(theme, "level.win", "titleTicks"),
    },
  ],
  "revive.offered": [{ slot: "popup", target: "revive", state: "open" }],
  "level.failed": (_, { theme }) => [
    { slot: "popup", target: "failed", state: "open" },
    {
      slot: "popup",
      target: "failTitle",
      state: "open",
      durTicks: slotParam(theme, "popup", "failTitleTicks"),
      ease: "bounce-out",
    },
  ],
};

function popupClose(theme: SlotCtx["theme"]): SlotCall {
  return { slot: "popup", target: "revive", state: "close", durTicks: slotParam(theme, "popup", "closeTicks") };
}

/** 编译期检查用：键集合就是全部 CueKind（`CueTable` 的映射类型已保证，这里导出给运行期断言）。 */
export const SLOT_TABLE_KINDS = Object.keys(CUE_SLOTS) as CueKind[];
