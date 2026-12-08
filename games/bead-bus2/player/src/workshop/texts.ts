// 二创的界面文案（自拟，不使用竞品文案）。拒绝与道具反馈沿用试玩器 1 的 `feedbackText`；原因、进度等与学习版相同的句子
// 直接用学习版的。
export {
  causeText,
  dispatchedText,
  FAST_LABEL,
  GIVE_UP_LABEL,
  progressText,
  RESTART_LABEL,
  reviveLabel,
  winStats,
} from "../learn/texts.ts";

export const TITLE = "拼豆工坊";
export const WON_TITLE = "作品完成";
export const WIN_AGAIN_LABEL = "再做一幅";
export const FAILED_TITLE = "没拼成";
export const REVIVE_TITLE = "卡住啦";
export const UNLOCK_LABEL = "解锁";
export const CANCEL_LABEL = "取消任选";
export const pickBanner = (left: number): string => `镊子任选：点亮的车直接发车（剩 ${left} 次）`;
export const attemptText = (attempt: number): string => `${TITLE} · 第 ${attempt + 1} 局`;
