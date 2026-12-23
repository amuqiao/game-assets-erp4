// 界面文案：拒绝原因的中文（规则与会话只给原因码，D5 的措辞在这里）。
import type { Cue } from "../../src/shared/index.ts";

/** 最近一次「不行」的提示文字：读 `tap.rejected` cue（B2-0018 §1 约定 9）。 */
export function feedbackText(feedback: Cue<"tap.rejected">): string {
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
}
