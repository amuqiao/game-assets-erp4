// 加难过程中的关卡排布：各列的车（车编号）、发车顺序 S（车编号）与机制意图。见证 = S 中每个发车组所在的列。
// 不变量：每列都是 S 的子序列（O1–O4 的修补都保持它），于是 S 的第 i 辆在第 i 步时位于队首；S 能否赢由重放判定。
// 双车（P2-11）：一对是一个发车组，在 S 里相邻（列号小的在前）、占见证的一步；修补后不相邻时见证在先出现的那辆处
// 成组发车，重放不赢交求解器，求解器的见证再展开回 S。
// 机制按「意图」存（P2-11）：冰冻存封锁窗口 w，`columns()` 按当前 S 重算 f = 到达队首时已发数 + min(w, 发出前已发数 −
// 到达时已发数)，差为 0（一到队首就发）时没有合法的 f，这一步不可行；双车存同伴与标签；隧道存 T（位置由载车当前的开局序号推出）；神秘无参数。O1–O4 不移动机制车。
import type { CarSpec } from "../core/rules/board.ts";
import { tunnelRange } from "../core/rules/mechanisms.ts";

export type Intent =
  | { readonly kind: "freeze"; readonly w: number }
  | { readonly kind: "pair"; readonly mate: number; readonly label: string }
  | { readonly kind: "mystery" }
  | { readonly kind: "tunnel"; readonly t: number };

export class Arrangement {
  /** 车编号 → 车（颜色、座位；机制字段由 `mech` 给）。 */
  readonly cars: readonly CarSpec[];
  /** 每列的车编号，从队首往后。 */
  readonly cols: number[][];
  /** 发车顺序 S（车编号；双车两辆相邻）。 */
  readonly order: number[];
  /** 车编号 → 机制意图。 */
  readonly mech: ReadonlyMap<number, Intent>;

  constructor(cars: readonly CarSpec[], cols: number[][], order: number[], mech: ReadonlyMap<number, Intent> = NONE) {
    this.cars = cars;
    this.cols = cols;
    this.order = order;
    this.mech = mech;
  }

  /** 从各列与见证（列号序列）建立：车编号按列优先编号，S 由见证模拟各列指针得到。基础关没有机制。 */
  static of(columns: readonly (readonly CarSpec[])[], witness: readonly number[]): Arrangement {
    const cars: CarSpec[] = [];
    const cols = columns.map((column) =>
      column.map((car) => {
        cars.push(car);
        return cars.length - 1;
      }),
    );
    return new Arrangement(cars, cols, orderOf(cols, witness, NONE));
  }

  clone(): Arrangement {
    return new Arrangement(
      this.cars,
      this.cols.map((c) => [...c]),
      [...this.order],
      this.mech,
    );
  }

  /** 换成新的见证（求解器复核给出的）。 */
  withWitness(witness: readonly number[]): Arrangement {
    return new Arrangement(this.cars, this.cols, orderOf(this.cols, witness, this.mech), this.mech);
  }

  /** 换成新的机制意图（S 须已满足双车相邻，由调用方保证）。 */
  withMech(mech: ReadonlyMap<number, Intent>): Arrangement {
    return new Arrangement(this.cars, this.cols, this.order, mech);
  }

  columnOf(car: number): number {
    const col = this.cols.findIndex((c) => c.includes(car));
    if (col < 0) throw new Error(`car ${car} is in no column`);
    return col;
  }

  positionOf(car: number): number {
    return (this.cols[this.columnOf(car)] as number[]).indexOf(car);
  }

  /** 见证：S 按发车组折叠，双车在先出现的那辆处写它的列。 */
  witness(): number[] {
    const colOf = this.columnMap();
    const out: number[] = [];
    const done = new Set<number>();
    for (const car of this.order) {
      if (done.has(car)) continue;
      const intent = this.mech.get(car);
      if (intent?.kind === "pair") done.add(intent.mate);
      out.push(colOf.get(car) as number);
    }
    return out;
  }

  /**
   * 带机制字段的各列（按当前 S 重算冰冻数字）。冰冻车在 S 中一到队首就发（封锁窗口为 0，门槛 `freeze ≤ 已发数` 无解）
   * 或隧道超出合法范围（它后面的车被挪走）时返回 null：这一步不可行，由调用方撤回。
   */
  columns(): CarSpec[][] | null {
    const index = new Map<number, number>();
    this.order.forEach((car, i) => {
      index.set(car, i);
    });
    /** 车所在发车组发完后的已发车数。 */
    const after = (car: number): number => {
      const intent = this.mech.get(car);
      const own = index.get(car) as number;
      return (intent?.kind === "pair" ? Math.max(own, index.get(intent.mate) as number) : own) + 1;
    };
    const out: CarSpec[][] = [];
    for (const column of this.cols) {
      const cars: CarSpec[] = [];
      for (let p = 0; p < column.length; p++) {
        const id = column[p] as number;
        const base = this.cars[id] as CarSpec;
        const intent = this.mech.get(id);
        const car: CarSpec = { color: base.color, seats: base.seats };
        if (intent === undefined) cars.push(car);
        else if (intent.kind === "freeze") {
          const arrival = p === 0 ? 0 : after(column[p - 1] as number);
          const room = (index.get(id) as number) - arrival;
          if (room < 1) return null;
          cars.push({ ...car, freeze: arrival + Math.min(intent.w, room) });
        } else if (intent.kind === "pair") cars.push({ ...car, pair: intent.label });
        else if (intent.kind === "mystery") cars.push({ ...car, mystery: true });
        else {
          const range = tunnelRange(p, column.length);
          if (range === null || intent.t > range.max) return null;
          cars.push({ ...car, tunnel: intent.t });
        }
      }
      out.push(cars);
    }
    return out;
  }

  /** 隧道遮挡区间的成员（各隧道：载车起 T 辆的车编号）；O1–O4 不得改变它（P2-11）。 */
  tunnelMembers(): string {
    const parts: string[] = [];
    for (const [car, intent] of this.mech) {
      if (intent.kind !== "tunnel") continue;
      const column = this.cols[this.columnOf(car)] as number[];
      const p = column.indexOf(car);
      parts.push(`${car}:${column.slice(p, p + intent.t).join(",")}`);
    }
    return parts.sort().join("|");
  }

  private columnMap(): Map<number, number> {
    const colOf = new Map<number, number>();
    this.cols.forEach((c, k) => {
      for (const car of c) colOf.set(car, k);
    });
    return colOf;
  }
}

const NONE: ReadonlyMap<number, Intent> = new Map();

/** 按见证模拟各列指针，得到 S（车编号；双车一步发两辆，列号小的在前）。见证点到空列或同伴不在队首是调用方的错误。 */
function orderOf(
  cols: readonly (readonly number[])[],
  witness: readonly number[],
  mech: ReadonlyMap<number, Intent>,
): number[] {
  const ptr = cols.map(() => 0);
  const out: number[] = [];
  const head = (col: number, i: number): number => {
    const column = cols[col];
    const p = ptr[col];
    if (column === undefined || p === undefined || p >= column.length)
      throw new Error(`witness step ${i} dispatches an empty column ${col}`);
    return column[p] as number;
  };
  witness.forEach((col, i) => {
    const car = head(col, i);
    const intent = mech.get(car);
    if (intent?.kind !== "pair") {
      out.push(car);
      ptr[col] = (ptr[col] as number) + 1;
      return;
    }
    const mateCol = cols.findIndex((c) => c.includes(intent.mate));
    if (head(mateCol, i) !== intent.mate) throw new Error(`witness step ${i}: the pair mate is not at its column head`);
    const [first, second] = col < mateCol ? [car, intent.mate] : [intent.mate, car];
    out.push(first, second);
    ptr[col] = (ptr[col] as number) + 1;
    ptr[mateCol] = (ptr[mateCol] as number) + 1;
  });
  return out;
}
