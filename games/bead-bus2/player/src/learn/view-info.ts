// 视图要记住的、不属于位置也不属于动画的几项：第几局、最近一次拒绝（给底部文字）、弹窗里的数字。
// 都来自 cue（B2-0018 §1 约定 1、9），不读会话的内部字段。
import type { Cue, ReviveCause } from "../../../src/shared/index.ts";

export type Refusal = Cue<"tap.rejected"> | Cue<"tool.refused">;

export class ViewInfo {
  attempt = 0;
  /** 最近一次拒绝与它出现的视图 tick。 */
  refusal: { readonly cue: Refusal; readonly at: number } | null = null;
  revive: { readonly progress: number; readonly cause: ReviveCause } | null = null;
  failed: { readonly progress: number } | null = null;
  won: { readonly dispatched: number; readonly revives: number } | null = null;

  observe(cue: Cue, now: number): void {
    switch (cue.kind) {
      case "level.started":
        this.attempt = cue.attempt;
        this.refusal = null;
        this.revive = null;
        this.failed = null;
        this.won = null;
        return;
      case "tap.rejected":
      case "tool.refused":
        this.refusal = { cue, at: now };
        return;
      case "tap.accepted":
      case "sixth.claimed":
      case "shuffle.done":
      case "pick.entered":
        this.refusal = null;
        return;
      case "revive.offered":
        this.revive = { progress: cue.progress, cause: cue.cause };
        return;
      case "level.failed":
        this.failed = { progress: cue.progress };
        return;
      case "level.won":
        this.won = { dispatched: cue.dispatched, revives: cue.revives };
        return;
      default:
        return;
    }
  }
}
