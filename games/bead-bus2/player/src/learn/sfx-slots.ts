// cue → 音效槽（B2-0018 §5）。同样写成覆盖全部 `CueKind` 的表；没有声音的写 `[]`。
// 「drive」是持续音：所有在途的车共用一路，第一辆发出时开，最后一辆在途车到位时关——这个计数放在 `SfxRouter` 里。
import type { Cue, CueKind, SfxId } from "../../../src/shared/index.ts";
import { type CueTable, resolve } from "./cue-table.ts";

export interface SfxCall {
  readonly id: SfxId;
  readonly variant?: string;
  /** 覆盖槽的优先级（同一个槽的不同变体）。 */
  readonly priority?: number;
  /** 停掉本槽的持续音。 */
  readonly stop?: true;
}

export interface SfxState {
  /** 在途的车数（已发出、还没到位）。 */
  readonly inFlight: number;
}

const call = (id: SfxId, variant?: string, priority?: number): SfxCall => ({
  id,
  ...(variant === undefined ? {} : { variant }),
  ...(priority === undefined ? {} : { priority }),
});

export const SFX_SLOTS: CueTable<SfxCall, SfxState> = {
  "level.restarted": [{ id: "sfx.drive", stop: true }],
  "level.started": [],
  "column.settled": [],
  // 最后一辆在途车到位：持续的行驶声结束。
  "car.arrived": (_, state) => (state.inFlight === 1 ? [{ id: "sfx.drive", stop: true }] : []),
  "bead.lifted": [],
  "bead.boarded": [call("sfx.board")],
  "car.full": [call("sfx.full")],
  "dock.released": [call("sfx.depart")],
  "sixth.opened": [],
  "tap.accepted": (cue, state) => [
    call("sfx.tap"),
    ...(state.inFlight === 0 ? [call("sfx.drive")] : []),
    ...(cue.carIds.length === 2 ? [call("sfx.pair_link")] : []),
  ],
  // 「车还没停稳」不出声（竞品里车在路上也能继续点，B2-0018 §10 #10）。
  "tap.rejected": (cue) => (cue.reason === "notSettled" ? [] : [call("sfx.reject")]),
  "mystery.revealed": [call("sfx.reveal")],
  "freeze.ticked": [call("sfx.counter", "freeze")],
  "freeze.thawed": [call("sfx.break", "freeze")],
  "tunnel.ticked": [call("sfx.counter", "tunnel")],
  "tunnel.opened": [call("sfx.break", "tunnel")],
  "pick.entered": [call("sfx.tool", "pick-in")],
  "pick.exited": (cue) => (cue.reason === "cancel" ? [call("sfx.tool", "pick-out")] : []),
  "shuffle.done": [call("sfx.tool", "shuffle")],
  "tool.refused": [call("sfx.reject")],
  "sixth.claimed": [call("sfx.tool", "sixth")],
  "revive.applied": [call("sfx.popup", "applied", 4)],
  "revive.declined": [],
  "dock.free": [],
  "pair.armed": [],
  "pair.disarmed": [],
  "tunnel.revealed": [call("sfx.reveal")],
  "reaction.started": [],
  "reaction.ended": [],
  "level.won": [call("sfx.end", "win")],
  "revive.offered": [call("sfx.popup", "offer", 6)],
  "level.failed": [call("sfx.end", "fail")],
};

/** 带「在途车数」状态的路由：cue → 这一刻要发的声音。 */
export class SfxRouter {
  private inFlight = 0;

  route(cue: Cue): readonly SfxCall[] {
    const calls = resolve(SFX_SLOTS, cue, { inFlight: this.inFlight });
    if (cue.kind === "tap.accepted") this.inFlight += cue.carIds.length;
    else if (cue.kind === "car.arrived") this.inFlight = Math.max(0, this.inFlight - 1);
    else if (cue.kind === "level.started") this.inFlight = 0;
    return calls;
  }
}

export const SFX_TABLE_KINDS = Object.keys(SFX_SLOTS) as CueKind[];
