// 学习版的界面文案（自拟，不使用竞品文案）。拒绝与道具反馈沿用试玩器 1 的 `feedbackText`。
import type { ReviveCause } from "../../../src/shared/index.ts";

export const CAUSE_TEXT: Record<ReviveCause, string> = {
  noDock: "车位被占满了",
  frozen: "冰冻的车还没解冻",
  partnerNotFront: "双车没能同时到队首",
  stuck: "眼前没有能发的车",
};

export const TITLE = "学习版";
export const WON_TITLE = "通关";
export const FAILED_TITLE = "失败";
export const REVIVE_TITLE = "卡住了";
export const GIVE_UP_LABEL = "放弃";
export const RESTART_LABEL = "重新开始";
export const UNLOCK_LABEL = "解锁";
export const FAST_LABEL = "×2";
export const CANCEL_LABEL = "取消任选";
export const pickBanner = (left: number): string => `任选：点亮着的车直接发车（剩 ${left} 次）`;
export const progressText = (progress: number): string => `已完成 ${progress}%`;
export const causeText = (cause: ReviveCause): string => `原因：${CAUSE_TEXT[cause]}`;
export const reviveLabel = (left: number): string => `复活（剩 ${left} 次）`;
export const attemptText = (attempt: number): string => `${TITLE} · 第 ${attempt + 1} 局`;
export const dispatchedText = (done: number, total: number): string => `已发 ${done} / ${total}`;
export const winStats = (dispatched: number, revives: number): string => `发车 ${dispatched} 辆 · 复活 ${revives} 次`;
