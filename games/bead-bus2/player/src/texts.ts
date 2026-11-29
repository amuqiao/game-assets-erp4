// 界面文案：拒绝原因与道具反馈的中文（规则与会话只给原因码，D5 的措辞在这里）。
import type { Feedback, GameTool } from "../../src/shared/index.ts";

export const TOOL_TITLES: Record<GameTool, string> = { pick: "任选", shuffle: "重排", sixth: "第六车位" };

/** 「本关可用车位 N」（B2-0002 §5）。 */
export const usableDocksText = (n: number): string => `本关可用车位 ${n}`;

export function feedbackText(feedback: Feedback, usableDocks: number): string {
  if (feedback.kind === "rejected")
    switch (feedback.reason) {
      case "notFront":
        return "只能点队首的车";
      case "hidden":
        return "这辆车还看不见";
      case "notSettled":
        return "车还没停稳";
      case "noDock":
        return "没有空车位";
      case "waitCap":
        return `发出后等待的车会超过上限（${usableDocksText(usableDocks)}）`;
    }
  if (feedback.kind === "used") return `${TOOL_TITLES[feedback.tool]}次数用完了`;
  return `${TOOL_TITLES[feedback.tool]}现在用不上`;
}
