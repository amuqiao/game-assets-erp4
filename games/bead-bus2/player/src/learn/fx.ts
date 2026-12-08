// 动画槽的运行时（B2-0018 §4）：把「槽调用」记成带起止 tick 的记录，画面按 tick 查询进度。
// 槽只负责装饰；位置一律读快照。记录按（槽，目标）取最近一条，所以数量由实体数封顶，不会无限增长。
// 计时用视图自己的 tick（每调用一次 `game.step()` 加 1）：复活与失败弹窗期间规则的 tick 不走，弹窗动画仍要播。
import type { Cue, EaseName, SlotId, Theme } from "../../../src/shared/index.ts";
import { type CueTable, resolve } from "./cue-table.ts";
import { easeOf } from "./ease.ts";

export interface SlotCall {
  readonly slot: SlotId;
  /** 动画的对象：车 id、车位序号、列号、珠子 seq、`stage` 等。 */
  readonly target: string;
  readonly state?: string;
  readonly n?: number;
  /** 覆盖主题里的时长 / 延迟 / 缓动（槽的子动作、方案给的时长）。 */
  readonly delayTicks?: number;
  readonly durTicks?: number;
  readonly ease?: EaseName;
}

export interface FxRecord {
  readonly slot: SlotId;
  readonly target: string;
  readonly state: string;
  readonly n: number;
  readonly start: number;
  readonly dur: number;
  readonly ease: EaseName;
  /** 方向性动画（任选模式）开始时已有的进度，反向时从这里接着走。 */
  readonly from: number;
}

export interface SlotCtx {
  readonly theme: Theme;
  readonly plan: { readonly sixthTicks: number; readonly doorTicks: number };
}

const keyOf = (slot: SlotId, target: string): string => `${slot}|${target}`;

/** 取槽参数里的数值（缺了是主题写错，直接报错）。 */
export function slotParam(theme: Theme, slot: SlotId, key: string): number {
  const value = theme.slots[slot].params[key];
  if (typeof value !== "number") throw new Error(`theme: slot ${slot} has no numeric param ${key}`);
  return value;
}

export class Fx {
  /** 视图 tick。 */
  now = 0;
  private recs = new Map<string, FxRecord>();
  private readonly theme: Theme;
  private readonly table: CueTable<SlotCall, SlotCtx>;
  private readonly ctx: SlotCtx;

  constructor(theme: Theme, table: CueTable<SlotCall, SlotCtx>, ctx: SlotCtx) {
    this.theme = theme;
    this.table = table;
    this.ctx = ctx;
  }

  /** 一个 cue → 它的槽调用 → 记录。 */
  observe(cue: Cue): void {
    for (const call of resolve(this.table, cue, this.ctx)) this.play(call);
  }

  play(call: SlotCall): void {
    // 开局 / 重来：先清掉全部记录；只有「start」留一条记录（二创的入场演出读它，学习版时长 0 不读）。
    if (call.slot === "level.transition") {
      this.recs.clear();
      if (call.state === "clear") return;
    }
    const params = this.theme.slots[call.slot];
    const state = call.state ?? "";
    const from = call.slot === "pick.mode" ? this.pickProgress() : 0;
    this.recs.set(keyOf(call.slot, call.target), {
      slot: call.slot,
      target: call.target,
      state,
      n: call.n ?? 0,
      start: this.now + (call.delayTicks ?? params.delayTicks),
      dur: call.durTicks ?? params.durTicks,
      ease: call.ease ?? params.ease,
      from,
    });
  }

  get(slot: SlotId, target: string): FxRecord | undefined {
    return this.recs.get(keyOf(slot, target));
  }

  /** 线性进度 0..1：还没开始或没有记录为 null；时长 0 的槽一开始就是 1。 */
  t(slot: SlotId, target: string): number | null {
    const rec = this.get(slot, target);
    if (rec === undefined || this.now < rec.start) return null;
    return rec.dur === 0 ? 1 : Math.min(1, (this.now - rec.start) / rec.dur);
  }

  /** 缓动后的进度；没有记录或还没开始为 null。 */
  e(slot: SlotId, target: string): number | null {
    const t = this.t(slot, target);
    const rec = this.get(slot, target);
    return t === null || rec === undefined ? null : easeOf(rec.ease, t);
  }

  /** 正在播（已开始、未播完）。 */
  playing(slot: SlotId, target: string): boolean {
    const t = this.t(slot, target);
    return t !== null && t < 1;
  }

  /** 任选模式的进度 0..1（0 = 平时，1 = 完全进入）。 */
  pickProgress(): number {
    const rec = this.get("pick.mode", "stage");
    if (rec === undefined) return 0;
    const e = this.e("pick.mode", "stage");
    if (e === null) return rec.from;
    const clamped = Math.max(0, Math.min(1, e));
    return rec.state === "in" ? rec.from + (1 - rec.from) * clamped : rec.from * (1 - clamped);
  }
}
