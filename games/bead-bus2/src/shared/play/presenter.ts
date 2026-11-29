// 呈现时间线（B2-0009 §2、D2「结算与呈现」）：把会话的结算变化变成可画的动画，并在动画播完时让「归还画面播到才
// 生效」的归还生效（前移停稳 `settleColumn`、到达 `arrive`、门合上 `depart`、第六车位开放 `completeSixth`）。
// 只产出可画的数据，不参与锁定；整数 tick、整数路程（单位 du = 参考像素的 1/10），路程按参考舞台算、与真实屏幕无关
// （D2-41）。照搬 ERP3 `presenter.ts` 的做法：车走曼哈顿距离；豆子先沿 A1 路线逐格、出框半格，再走一段二次贝塞尔
// 曲线奔向所乘车，中段按锁定序号左右错开成人流；前一颗起身的同一 tick 后一颗即可起身（连锁起跑）。
// 曲线与人流错开是 ERP3 自定、D2 未写的呈现细节（B2-0009「后果与风险」），不进规则。
import type { LockRecord, Session } from "./session.ts";
import {
  CAR_SIZE,
  cellCentre,
  cellSize,
  centreOf,
  DOCK_RECTS,
  LANE,
  type Point,
  STAGE_PITCH,
  slotRect,
} from "./stage.ts";

/** 规则时钟：60 tps（D2-48）。 */
export const TICKS_PER_SECOND = 60;

/** 呈现时长与速度（D2-46：一项只管一类对象的一段动作）。速度单位 du / tick。 */
export const TIMING = {
  /** 车速（前移、驶入），约 290 参考像素 / 秒。 */
  carSpeed: 48,
  /** 豆子基础跑速，约 130 参考像素 / 秒。 */
  beadSpeed: 22,
  /** 收尾加速倍数（`endgame`：所有列都没有车了，D2-44）。 */
  endgameBoost: 2,
  /** 人流错开的幅度（相对车位间距）。 */
  crowdSpread: 0.15,
  /** 最后一颗豆子上车到门合上。 */
  doorTicks: 14,
  /** 满载驶离的动画。 */
  driveAwayTicks: 30,
  /** 第六车位开放演出。 */
  sixthTicks: 30,
} as const;

interface Move {
  readonly from: Point;
  readonly to: Point;
  readonly start: number;
  readonly end: number;
}

export interface BeadRun {
  readonly lock: LockRecord;
  /** 路线上的点（du）。 */
  readonly points: readonly Point[];
  /** 路线总长与已走的路程（du）。 */
  readonly length: number;
  covered: number;
  done: boolean;
}

/** 参考像素 → du（取整，路程保持整数）。 */
const du = (px: number): number => Math.round(px * 10);
const duPoint = (p: Point): Point => ({ x: du(p.x), y: du(p.y) });
const manhattan = (a: Point, b: Point): number => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
/** 一段直线的长度：整数输入的 `Math.sqrt` 是正确舍入的，两端结果一致。 */
const segment = (a: Point, b: Point): number => Math.round(Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2));
/** 出框后的曲线用几个点画。 */
const CURVE_SAMPLES = 12;

const dockPoint = (d: number): Point => duPoint(centreOf(DOCK_RECTS[d] as (typeof DOCK_RECTS)[number]));
const LANE_Y = du(LANE.y + LANE.h / 2);
const DRIVE_AWAY = du(240);

export class Presenter {
  readonly session: Session;
  private readonly W: number;
  private readonly H: number;
  tick = 0;
  /** 到这一 tick 为止有道具演出在播（反应时间的时钟停走，D2 时钟判定表）。 */
  itemAnimationUntil = 0;
  readonly runs = new Map<number, BeadRun>();
  /** 每辆车已上车的豆子数。 */
  readonly boarded = new Map<string, number>();
  private readonly moves = new Map<string, Move>();
  private readonly resting = new Map<string, Point>();
  private readonly departedAt = new Map<string, number>();
  private pending: { at: number; run: () => void }[] = [];
  private readonly columnSettleAt = new Map<number, number>();
  private sixthScheduled = false;
  /** 格子 → 锁定在这格的豆子的锁定序号（判断路线上谁挡着谁）。 */
  private readonly lockAt = new Map<number, number>();
  private locksSeen = 0;

  constructor(session: Session, artwork: { readonly width: number; readonly height: number }) {
    this.session = session;
    this.W = artwork.width;
    this.H = artwork.height;
    this.sync();
  }

  /** 车在队列里的停车点（du）；不在队列里为 null。 */
  slot(id: string): Point | null {
    const p = this.session.position(id);
    return p === null ? null : duPoint(centreOf(slotRect(this.session.car(id).col, this.session.n, p)));
  }

  /** 每次结算变化后调用：给进入新阶段的车起动画、给第六车位排开放演出。 */
  sync(): void {
    const s = this.session;
    for (const id of s.carIds()) {
      const c = s.car(id);
      if (this.moves.has(id)) continue;
      if (c.phase === "column") this.resting.set(id, this.slot(id) as Point);
      else if (c.phase === "moving") {
        const to = this.slot(id) as Point;
        const from = this.resting.get(id) ?? to;
        // 已经站在目标上：只等本列放行。
        if (this.resting.has(id) && from.x === to.x && from.y === to.y && this.columnSettleAt.has(c.col)) continue;
        const end = this.tick + Math.max(1, Math.ceil(manhattan(from, to) / TIMING.carSpeed));
        this.moves.set(id, { from, to, start: this.tick, end });
        this.columnSettleAt.set(c.col, Math.max(this.columnSettleAt.get(c.col) ?? 0, end));
      } else if (c.phase === "driving") {
        const from = this.resting.get(id) ?? duPoint(centreOf(slotRect(c.col, s.n, 0)));
        const to = dockPoint(c.dock as number);
        const end = this.tick + Math.max(1, Math.ceil(manhattan(from, to) / TIMING.carSpeed));
        this.moves.set(id, { from, to, start: this.tick, end });
        this.resting.delete(id);
        this.pending.push({ at: end, run: () => s.arrive(id) });
      }
    }
    if (s.sixthOpened && !this.sixthScheduled) {
      this.sixthScheduled = true;
      this.pending.push({ at: this.tick + TIMING.sixthTicks, run: () => s.completeSixth() });
      this.itemAnimationUntil = Math.max(this.itemAnimationUntil, this.tick + TIMING.sixthTicks);
    }
    for (; this.locksSeen < s.locks.length; this.locksSeen++) {
      const lock = s.locks[this.locksSeen] as LockRecord;
      this.lockAt.set(lock.r * this.W + lock.c, lock.seq);
    }
  }

  /** 把当前的车移动记为道具演出（重排换位）。 */
  markItemAnimation(): void {
    for (const move of this.moves.values()) this.itemAnimationUntil = Math.max(this.itemAnimationUntil, move.end);
  }

  /** `endgame`（D2）：所有列都没有车了。 */
  endgame(): boolean {
    return this.session.columns.every((column) => column.length === 0);
  }

  /** onTick 第 1 步：推进动画，让本 tick 到期的归还依次生效。 */
  step(): void {
    const s = this.session;
    // 收尾加速按本步开始时的局面判（D2 `beadSpeed`：endgame 为真时在途豆子从当前位置起按新倍数跑完余程）。
    const speed = TIMING.beadSpeed * (this.endgame() ? TIMING.endgameBoost : 1);
    this.tick += 1;
    const due = this.pending.filter((p) => p.at <= this.tick);
    this.pending = this.pending.filter((p) => p.at > this.tick);
    for (const p of due) p.run();
    for (const [id, move] of this.moves) {
      if (move.end > this.tick) continue;
      const phase = s.car(id).phase;
      if (phase === "moving" || phase === "column") this.resting.set(id, move.to);
      if (phase !== "driving") this.moves.delete(id);
    }
    this.sync();
    for (const [col, at] of this.columnSettleAt) {
      // 一列只有在它的车都到位后才放行（停稳）。
      if (at > this.tick || (s.columns[col] as string[]).some((id) => this.moves.has(id))) continue;
      s.settleColumn(col);
      this.columnSettleAt.delete(col);
    }
    for (let started = true; started; ) {
      started = false;
      for (const lock of s.locks) {
        if (this.runs.has(lock.seq) || !this.canDepart(lock)) continue;
        this.startRun(lock);
        started = true;
      }
    }
    for (const run of this.runs.values()) {
      if (run.done) continue;
      run.covered = Math.min(run.length, run.covered + speed);
      if (run.covered < run.length) continue;
      run.done = true;
      const id = run.lock.carId;
      const boarded = (this.boarded.get(id) ?? 0) + 1;
      this.boarded.set(id, boarded);
      if (boarded === s.car(id).seats)
        this.pending.push({ at: this.tick + TIMING.doorTicks, run: () => this.depart(id) });
    }
    this.sync();
    this.assertNoBlockingCycle();
  }

  /**
   * canDepart（D2）：所乘车已停靠，路线上尚未走过的格子里没有已锁定、还没起身的豆子（未锁定的豆子不算：复活锁定的
   * 豆子穿过它们）。
   */
  canDepart(lock: LockRecord): boolean {
    if (this.session.car(lock.carId).phase !== "docked") return false;
    for (const [r, c] of lock.route.path.slice(1)) {
      const blocking = this.lockAt.get(r * this.W + c);
      if (blocking !== undefined && blocking !== lock.seq && !this.runs.has(blocking)) return false;
    }
    return true;
  }

  /**
   * 复活后「锁定豆子穿过未锁定豆子、与之后锁定的豆子互等」的理论死锁（B2-0002「后果与风险」）：画面里别的都停了、
   * 还有停靠车的豆子起不了身，就是阻挡关系成环，直接报错，不让画面静默卡住。
   */
  private assertNoBlockingCycle(): void {
    if (this.pending.length > 0 || this.moves.size > 0 || this.columnSettleAt.size > 0) return;
    for (const run of this.runs.values()) if (!run.done) return;
    const stuck = this.session.locks.filter(
      (lock) => !this.runs.has(lock.seq) && this.session.car(lock.carId).phase === "docked",
    );
    if (stuck.length > 0)
      throw new Error(`presenter: beads ${stuck.map((l) => l.seq).join(",")} block each other in a cycle`);
  }

  /** 豆子的路线：框内逐格走 A1 路线，出框半格，再一段二次贝塞尔曲线奔向所乘车；全程同一速度。 */
  private startRun(lock: LockRecord): void {
    const { W, H } = this;
    const points = lock.route.path.map(([r, c]) => duPoint(cellCentre(r, c, W, H)));
    const exit = points[points.length - 1] as Point;
    const exitPoint = { x: exit.x, y: exit.y + du(cellSize(W, H)) };
    const end = dockPoint(this.session.car(lock.carId).dock as number);
    const spread = Math.round(((lock.seq % 3) - 1) * TIMING.crowdSpread * du(STAGE_PITCH));
    const bend = { x: (exitPoint.x + end.x) / 2 + spread, y: exitPoint.y + (end.y - exitPoint.y) * 0.35 };
    points.push(exitPoint);
    for (let i = 1; i <= CURVE_SAMPLES; i++) {
      const t = i / CURVE_SAMPLES;
      const u = 1 - t;
      points.push({
        x: Math.round(u * u * exitPoint.x + 2 * u * t * bend.x + t * t * end.x),
        y: Math.round(u * u * exitPoint.y + 2 * u * t * bend.y + t * t * end.y),
      });
    }
    let length = 0;
    for (let i = 1; i < points.length; i++) length += segment(points[i - 1] as Point, points[i] as Point);
    this.runs.set(lock.seq, { lock, points, length, covered: 0, done: false });
  }

  private depart(id: string): void {
    this.session.depart(id);
    this.departedAt.set(id, this.tick);
  }

  /** playbackStopped（D2）：画面上没有车或豆子在动，也没有待生效的归还。 */
  playbackStopped(): boolean {
    if (this.pending.length > 0 || this.columnSettleAt.size > 0 || this.moves.size > 0) return false;
    for (const run of this.runs.values()) if (!run.done) return false;
    for (const lock of this.session.locks) {
      if (this.runs.has(lock.seq)) continue;
      const phase = this.session.car(lock.carId).phase;
      if (phase === "driving" || phase === "docked") return false;
    }
    return this.session.playbackStopped();
  }

  /** 豆子已经离开原格（原格画成空）。 */
  beadLeftCell(seq: number): boolean {
    return this.runs.has(seq);
  }

  /** 在途豆子此刻的位置（du）。 */
  beadPoint(run: BeadRun): Point {
    let goal = run.covered;
    for (let i = 1; i < run.points.length; i++) {
      const a = run.points[i - 1] as Point;
      const b = run.points[i] as Point;
      const seg = segment(a, b);
      if (goal <= seg) {
        const k = seg === 0 ? 1 : goal / seg;
        return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
      }
      goal -= seg;
    }
    return run.points[run.points.length - 1] as Point;
  }

  /** 车此刻画在哪里（中心，du）；驶离画面后为 null。 */
  carPoint(id: string): Point | null {
    const move = this.moves.get(id);
    if (move !== undefined) {
      const t = Math.min(1, (this.tick - move.start) / Math.max(1, move.end - move.start));
      const e = t * t * (3 - 2 * t);
      return { x: move.from.x + (move.to.x - move.from.x) * e, y: move.from.y + (move.to.y - move.from.y) * e };
    }
    const c = this.session.car(id);
    if (c.phase === "docked") return dockPoint(c.dock as number);
    if (c.phase === "departed") {
      const at = this.departedAt.get(id);
      if (at === undefined || this.tick - at > TIMING.driveAwayTicks) return null;
      const dock = dockPoint(c.dock as number);
      const k = (this.tick - at) / TIMING.driveAwayTicks;
      return {
        x: dock.x + (dock.x < du(195) ? -1 : 1) * k * DRIVE_AWAY,
        y: dock.y + (LANE_Y - dock.y) * Math.min(1, k * 2),
      };
    }
    return this.resting.get(id) ?? this.slot(id);
  }
}

/** 车的半宽半高（du），场景与命中区用。 */
export const CAR_HALF = { w: du(CAR_SIZE.w / 2), h: du(CAR_SIZE.h / 2) } as const;
