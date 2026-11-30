// 加难过程中的关卡排布：各列的车（车编号）与发车顺序 S（车编号）。见证 = S 中每辆车所在的列。
// 不变量：每列都是 S 的子序列（O1–O4 的修补都保持它），于是 S 的第 i 辆在第 i 步时位于队首；S 能否赢由重放判定。
import type { CarSpec } from "../rules/board.ts";

export class Arrangement {
  /** 车编号 → 车。 */
  readonly cars: readonly CarSpec[];
  /** 每列的车编号，从队首往后。 */
  readonly cols: number[][];
  /** 发车顺序 S（车编号）。 */
  readonly order: number[];

  constructor(cars: readonly CarSpec[], cols: number[][], order: number[]) {
    this.cars = cars;
    this.cols = cols;
    this.order = order;
  }

  /** 从各列与见证（列号序列）建立：车编号按列优先编号，S 由见证模拟各列指针得到。 */
  static of(columns: readonly (readonly CarSpec[])[], witness: readonly number[]): Arrangement {
    const cars: CarSpec[] = [];
    const cols = columns.map((column) =>
      column.map((car) => {
        cars.push(car);
        return cars.length - 1;
      }),
    );
    return new Arrangement(cars, cols, orderOf(cols, witness));
  }

  clone(): Arrangement {
    return new Arrangement(
      this.cars,
      this.cols.map((c) => [...c]),
      [...this.order],
    );
  }

  /** 换成新的见证（求解器复核给出的）。 */
  withWitness(witness: readonly number[]): Arrangement {
    return new Arrangement(this.cars, this.cols, orderOf(this.cols, witness));
  }

  columnOf(car: number): number {
    const col = this.cols.findIndex((c) => c.includes(car));
    if (col < 0) throw new Error(`car ${car} is in no column`);
    return col;
  }

  positionOf(car: number): number {
    return (this.cols[this.columnOf(car)] as number[]).indexOf(car);
  }

  witness(): number[] {
    const colOf = new Map<number, number>();
    this.cols.forEach((c, k) => {
      for (const car of c) colOf.set(car, k);
    });
    return this.order.map((car) => colOf.get(car) as number);
  }

  columns(): CarSpec[][] {
    return this.cols.map((c) => c.map((car) => this.cars[car] as CarSpec));
  }
}

/** 按见证模拟各列指针，得到 S（车编号）。见证点到空列是调用方的错误。 */
function orderOf(cols: readonly (readonly number[])[], witness: readonly number[]): number[] {
  const ptr = cols.map(() => 0);
  return witness.map((col, i) => {
    const column = cols[col];
    const p = ptr[col];
    if (column === undefined || p === undefined || p >= column.length)
      throw new Error(`witness step ${i} dispatches an empty column ${col}`);
    ptr[col] = p + 1;
    return column[p] as number;
  });
}
