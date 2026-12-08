// 界面文案：拒绝原因与道具反馈的中文（规则与会话只给原因码，D5 的措辞在这里）。
import type { Cue, GameTool } from "../../src/shared/index.ts";

export const TOOL_TITLES: Record<GameTool, string> = { pick: "任选", shuffle: "重排", sixth: "第六车位" };

/** 「本关可用车位 N」（开局 5，开第六车位后 6）。 */
export const usableDocksText = (n: number): string => `本关可用车位 ${n}`;

/** 最近一次「不行」的提示文字：读 `tap.rejected` 与 `tool.refused` 两种 cue（B2-0018 §1 约定 9）。 */
export function feedbackText(feedback: Cue<"tap.rejected"> | Cue<"tool.refused">): string {
  if (feedback.kind === "tap.rejected")
    switch (feedback.reason) {
      case "notFront":
        return "只能点队首的车";
      case "hidden":
        return "这辆车还看不见";
      case "notSettled":
        return "车还没停稳";
      case "frozen":
        return "还冻着，再发几辆车才解冻";
      case "partnerNotFront":
        return "双车要两辆都到队首才能一起发";
      case "noDock":
        return "没有空车位";
    }
  if (feedback.reason === "used") return `${TOOL_TITLES[feedback.tool]}次数用完了`;
  return `${TOOL_TITLES[feedback.tool]}现在用不上`;
}
