// 呈现事件流（B2-0018 §1、§3）：每一步产生的带类型事件，纯数据、确定，在状态变更处同步产生，不靠视图做快照差分。
// 做法借自成熟的确定性事件流：Redux 的 action log（事件只描述发生了什么、不带坐标与颜色，状态由快照给）、ECS 的事件队列
// （每步先排空再产生、同一步内顺序固定）、确定性锁步回放（同一份输入记录 → 同一份事件序列，所以可以录成金样本逐行对拍）。
//
// 一步内的段落：① 呈现与归还 → ② 输入（按到达先后）→ ③ 判定，再接谓词边沿 → ④ 时钟。① 段内的事件按「kind 序（§3 表的
// 行序），再按对象键升序」排好；对象键依次是车的开局序号、列号。不依赖 `Map` 等容器的迭代次序。

/**
 * 拒绝原因（P2-5 的判定顺序）：不是队首（或不可选的后排车）、还没停稳、冰冻未解、双车另一辆不在队首或未停稳、
 * 没有足够的空车位（双车要 2 个）。
 */
export type RejectReason = "notFront" | "notSettled" | "frozen" | "partnerNotFront" | "noDock";

/** 去掉信封后每个 cue 的字段（§3 表）。字段只含整数、字符串、布尔值，以及它们组成的数组和扁平对象。 */
export interface CueFields {
  "level.restarted": Record<never, never>;
  "level.started": { cars: number; columns: number };
  "column.settled": { col: number };
  "car.arrived": { carId: string; dock: number };
  "bead.lifted": { carId: string; seqs: number[] };
  "bead.boarded": { carId: string; count: number; left: number };
  "car.full": { carId: string; dock: number };
  "dock.released": { dock: number; carId: string };
  "sixth.opened": Record<never, never>;
  "tap.accepted": { carIds: string[]; docks: number[]; via: "column" | "pick"; dispatched: number };
  "tap.rejected": { carId?: string; reason: RejectReason | "hidden"; left?: number; partnerId?: string };
  "mystery.revealed": { carId: string; color: string; seats: number };
  "freeze.ticked": { carId: string; left: number; by: number };
  "freeze.thawed": { carId: string; atFront: boolean };
  "tunnel.ticked": { col: number; left: number };
  "tunnel.opened": { col: number };
  "pick.entered": { left: number };
  "pick.exited": { reason: "chosen" | "front" | "empty" | "cancel" };
  "shuffle.done": { moved: number };
  "tool.refused": { tool: "pick" | "shuffle" | "sixth"; reason: "noTarget" | "used" };
  "sixth.claimed": Record<never, never>;
  "revive.applied": { carIds: string[] };
  "revive.declined": Record<never, never>;
  "dock.free": { free: number; open: number };
  "pair.armed": { carIds: string[] };
  "pair.disarmed": { carIds: string[] };
  "tunnel.revealed": { col: number; carId: string };
  "reaction.started": Record<never, never>;
  "level.won": { dispatched: number; ticks: number; revives: number };
  "reaction.ended": { to: "playing" | "revive" | "failed" };
  "revive.offered": { progress: number; cause: ReviveCause };
  "level.failed": { dispatched: number; ticks: number; revives: number; progress: number };
}

export type CueKind = keyof CueFields;

/** 复活弹窗的原因：由卡住时各列可见队首的拒绝原因汇总得出，优先级 noDock > frozen > partnerNotFront，否则 stuck。 */
export type ReviveCause = "noDock" | "frozen" | "partnerNotFront" | "stuck";

/** 全部 cue 的 kind，按 §3 表的行序（同一段内的 kind 序）。 */
export const CUE_KINDS = [
  "level.restarted",
  "level.started",
  "column.settled",
  "car.arrived",
  "bead.lifted",
  "bead.boarded",
  "car.full",
  "dock.released",
  "sixth.opened",
  "tap.accepted",
  "tap.rejected",
  "mystery.revealed",
  "freeze.ticked",
  "freeze.thawed",
  "tunnel.ticked",
  "tunnel.opened",
  "pick.entered",
  "pick.exited",
  "shuffle.done",
  "tool.refused",
  "sixth.claimed",
  "revive.applied",
  "revive.declined",
  "dock.free",
  "pair.armed",
  "pair.disarmed",
  "tunnel.revealed",
  "reaction.started",
  "level.won",
  "reaction.ended",
  "revive.offered",
  "level.failed",
] as const satisfies readonly CueKind[];

/** 优先级（§3，从高到低 6 → 0 之外）：6 局终与弹窗 > 5 满载 > 4 机制解除 > 3 揭晓 / 道具 > 2 计数 > 1 点击。 */
export const CUE_PRIORITY: Readonly<Record<CueKind, number>> = {
  "level.restarted": 6,
  "level.started": 6,
  "column.settled": 1,
  "car.arrived": 1,
  "bead.lifted": 1,
  "bead.boarded": 2,
  "car.full": 5,
  "dock.released": 2,
  "sixth.opened": 2,
  "tap.accepted": 1,
  "tap.rejected": 1,
  "mystery.revealed": 3,
  "freeze.ticked": 2,
  "freeze.thawed": 4,
  "tunnel.ticked": 2,
  "tunnel.opened": 4,
  "pick.entered": 3,
  "pick.exited": 3,
  "shuffle.done": 3,
  "tool.refused": 1,
  "sixth.claimed": 3,
  "revive.applied": 4,
  "revive.declined": 6,
  "dock.free": 2,
  "pair.armed": 1,
  "pair.disarmed": 1,
  "tunnel.revealed": 3,
  "reaction.started": 0,
  "level.won": 6,
  "reaction.ended": 0,
  "revive.offered": 6,
  "level.failed": 6,
};

/** 信封：第几次尝试（0 起）、`Game` 生命周期内的全局步数、本次尝试内的 tick、kind。 */
export interface CueEnvelope<K extends CueKind> {
  readonly attempt: number;
  readonly step: number;
  readonly tick: number;
  readonly kind: K;
}

/** 一个 cue：信封加字段；按 `kind` 区分。 */
export type Cue<K extends CueKind = CueKind> = K extends CueKind ? CueEnvelope<K> & Readonly<CueFields[K]> : never;

/** 产生 cue 的出口（会话与呈现时间线在状态变更处调用）。 */
export type CueSink = <K extends CueKind>(kind: K, fields: CueFields[K]) => void;

const KIND_ORDER = new Map<CueKind, number>(CUE_KINDS.map((kind, index) => [kind, index]));

/**
 * cue 的记录器：给 cue 盖上信封、按 ① 段规则排序合并、交给 `onCue`（宿主事件投影）并累积到被取走为止。
 * ① 段（呈现与归还）里产生的 cue 先暂存，段末按 kind 序与对象键排好再放出；其余段按产生先后直接放出。
 */
export class CueLog {
  attempt = 0;
  step = 0;
  private presenting = false;
  private held: Cue[] = [];
  private out: Cue[] = [];
  private readonly tickOf: () => number;
  private readonly onCue: (cue: Cue) => void;

  constructor(tickOf: () => number, onCue: (cue: Cue) => void) {
    this.tickOf = tickOf;
    this.onCue = onCue;
  }

  readonly sink: CueSink = (kind, fields) => {
    const cue = { attempt: this.attempt, step: this.step, tick: this.tickOf(), kind, ...fields } as Cue;
    if (this.presenting) this.held.push(cue);
    else this.release(cue);
  };

  /** ① 段开始。 */
  beginPresentation(): void {
    this.presenting = true;
  }

  /** ① 段结束：同一步同一辆车的 `bead.lifted` / `bead.boarded` 各合并为一条，再按（kind 序，对象键）稳定排序放出。 */
  endPresentation(carIndex: (carId: string) => number): void {
    this.presenting = false;
    const merged: Cue[] = [];
    const lifted = new Map<string, Cue<"bead.lifted">>();
    const boarded = new Map<string, Cue<"bead.boarded">>();
    for (const cue of this.held) {
      if (cue.kind === "bead.lifted") {
        const seen = lifted.get(cue.carId);
        if (seen === undefined) {
          const copy = { ...cue, seqs: [...cue.seqs] };
          lifted.set(cue.carId, copy);
          merged.push(copy);
        } else seen.seqs.push(...cue.seqs);
      } else if (cue.kind === "bead.boarded") {
        const seen = boarded.get(cue.carId);
        if (seen === undefined) {
          const copy = { ...cue };
          boarded.set(cue.carId, copy);
          merged.push(copy);
        } else Object.assign(seen, { count: seen.count + cue.count, left: cue.left });
      } else merged.push(cue);
    }
    for (const cue of lifted.values()) cue.seqs.sort((a, b) => a - b);
    this.held = [];
    const key = (cue: Cue): number => {
      switch (cue.kind) {
        case "column.settled":
          return cue.col;
        case "car.arrived":
        case "bead.lifted":
        case "bead.boarded":
        case "car.full":
        case "dock.released":
          return carIndex(cue.carId);
        default:
          return 0;
      }
    };
    merged.sort((a, b) => (KIND_ORDER.get(a.kind) as number) - (KIND_ORDER.get(b.kind) as number) || key(a) - key(b));
    for (const cue of merged) this.release(cue);
  }

  private release(cue: Cue): void {
    this.out.push(cue);
    this.onCue(cue);
  }

  /** 取走自上次以来的 cue。 */
  drain(): Cue[] {
    const out = this.out;
    this.out = [];
    return out;
  }
}
