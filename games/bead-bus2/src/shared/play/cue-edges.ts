// 谓词边沿检测与可见性判断（B2-0018 §1 约定 2、5）：由多个状态共同决定的谓词（`pair.armed / disarmed`、`tunnel.revealed`、
// `dock.free`），在本步 ③ 段结束时对比上一步的值给出变化。共享模块里的确定性计算，不是视图做快照差分。
import type { CueSink } from "./cues.ts";
import type { Session } from "./session.ts";

/** 一辆车的 id 的玩家可见性：剪影与被遮的车不出现在 cue 里。 */
export function visibleToPlayer(session: Session, carId: string): boolean {
  const kind = session.display(carId).kind;
  return kind !== "silhouette" && kind !== "tunnel";
}

/** 谓词边沿检测：对比上一步的谓词值，给出变化。 */
export class CueEdges {
  private free = 0;
  private open = 0;
  /** 已亮起的双车：标签 → 两辆车（列号升序）。 */
  private armed = new Map<string, string[]>();
  /** 每列上一步被遮罩盖住的位置 1 的车（没有为 null）。 */
  private covered: (string | null)[] = [];

  /** 开局（或重新开始）时记下谓词初值，不产生 cue。 */
  reset(session: Session): void {
    this.free = session.freeDocks().length;
    this.open = session.open.filter(Boolean).length;
    this.armed = this.armedPairs(session);
    this.covered = this.coveredCars(session);
  }

  /** 对比上一步，按 `dock.free`、`pair.armed`、`pair.disarmed`、`tunnel.revealed` 的顺序产生变化的 cue。 */
  detect(session: Session, sink: CueSink): void {
    const free = session.freeDocks().length;
    const open = session.open.filter(Boolean).length;
    if (free !== this.free || open !== this.open) sink("dock.free", { free, open });
    this.free = free;
    this.open = open;
    const armed = this.armedPairs(session);
    for (const [label, carIds] of armed) if (!this.armed.has(label)) sink("pair.armed", { carIds });
    for (const [label, carIds] of this.armed) if (!armed.has(label)) sink("pair.disarmed", { carIds });
    this.armed = armed;
    this.covered.forEach((carId, col) => {
      // 被遮的车进入本列的第一排（重排换到别的列不算）。
      if (carId !== null && session.position(carId) === 0 && session.car(carId).col === col)
        sink("tunnel.revealed", { col, carId });
    });
    this.covered = this.coveredCars(session);
  }

  /** 两辆都在队首且停稳的双车。 */
  private armedPairs(session: Session): Map<string, string[]> {
    const byLabel = new Map<string, string[]>();
    session.columns.forEach((column) => {
      const front = column[0];
      if (front === undefined) return;
      const car = session.car(front);
      if (car.spec.pair === undefined || car.phase !== "column") return;
      byLabel.set(car.spec.pair, [...(byLabel.get(car.spec.pair) ?? []), front]);
    });
    const armed = new Map<string, string[]>();
    for (const label of [...byLabel.keys()].sort()) {
      const cars = byLabel.get(label) as string[];
      if (cars.length === 2) armed.set(label, cars);
    }
    return armed;
  }

  private coveredCars(session: Session): (string | null)[] {
    return session.columns.map((column) => {
      const second = column[1];
      return second !== undefined && session.display(second).kind === "tunnel" ? second : null;
    });
  }
}
