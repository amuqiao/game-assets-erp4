// 关卡的编译形态（B2-0007 §6）：画作格网与车队预先摊平成类型化数组，结算核心与求解器的热路径只读它们。
// 颜色按键的字母序编号；豆子按行优先编号，状态的占用位集只给有珠格编号（空格永远可通行，不占位）。
// 输入必须已经过读取器或 Job 合同校验；这里遇到不一致直接抛错（是调用方的缺陷）。
import type { CarSpec } from "./car.ts";
import { mechanismOf, pairsOf } from "./mechanisms.ts";

export type { CarSpec } from "./car.ts";

/** 规则要用的关卡部分：格网与各列车队（从队首往后）。 */
export interface Layout {
  readonly width: number;
  readonly height: number;
  /** `height` 行、每行 `width` 个字符；`.` 为空格，其余是颜色键。 */
  readonly rows: readonly string[];
  readonly columns: readonly (readonly CarSpec[])[];
}

export const EMPTY = ".";

/** 画作格网的编译形态：与车队无关，搜索里交换车时复用。 */
export class Geometry {
  readonly width: number;
  readonly height: number;
  readonly cells: number;
  /** 颜色编号 → 键（字母序）。 */
  readonly colorKeys: readonly string[];
  /** 每格的颜色编号，-1 为空格。 */
  readonly cellColor: Int8Array;
  readonly cellRow: Int32Array;
  readonly cellCol: Int32Array;
  /** 豆子编号 → 格子（行优先）。 */
  readonly beadCell: Int32Array;
  /** 每色豆子所在的格子。 */
  readonly beadsByColor: readonly Int32Array[];
  /** 每格四个邻格（上、下、左、右，D2 A1 的顺序），-1 为出界。 */
  readonly neighbors: Int32Array;

  constructor(width: number, height: number, rows: readonly string[]) {
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1)
      throw new RangeError(`grid ${width}x${height} is not a grid`);
    if (rows.length !== height) throw new RangeError(`grid has ${rows.length} rows, expected ${height}`);
    this.width = width;
    this.height = height;
    this.cells = width * height;
    const keys = new Set<string>();
    for (const row of rows) {
      if (row.length !== width) throw new RangeError(`grid row "${row}" is not ${width} wide`);
      for (const ch of row) if (ch !== EMPTY) keys.add(ch);
    }
    this.colorKeys = [...keys].sort();
    if (this.colorKeys.length > 127) throw new RangeError("too many colours");
    const index = new Map(this.colorKeys.map((key, i) => [key, i]));
    this.cellColor = new Int8Array(this.cells).fill(-1);
    this.cellRow = new Int32Array(this.cells);
    this.cellCol = new Int32Array(this.cells);
    const beads: number[] = [];
    const byColor: number[][] = this.colorKeys.map(() => []);
    for (let r = 0; r < height; r++) {
      const row = rows[r] as string;
      for (let c = 0; c < width; c++) {
        const cell = r * width + c;
        this.cellRow[cell] = r;
        this.cellCol[cell] = c;
        const ch = row[c] as string;
        if (ch === EMPTY) continue;
        const color = index.get(ch) as number;
        this.cellColor[cell] = color;
        beads.push(cell);
        (byColor[color] as number[]).push(cell);
      }
    }
    this.beadCell = Int32Array.from(beads);
    this.beadsByColor = byColor.map((cells) => Int32Array.from(cells));
    this.neighbors = new Int32Array(this.cells * 4).fill(-1);
    for (let cell = 0; cell < this.cells; cell++) {
      const r = this.cellRow[cell] as number;
      const c = this.cellCol[cell] as number;
      if (r > 0) this.neighbors[cell * 4] = cell - width;
      if (r + 1 < height) this.neighbors[cell * 4 + 1] = cell + width;
      if (c > 0) this.neighbors[cell * 4 + 2] = cell - 1;
      if (c + 1 < width) this.neighbors[cell * 4 + 3] = cell + 1;
    }
  }

  get beads(): number {
    return this.beadCell.length;
  }

  /** 颜色键的编号；格网里没有这种颜色是调用方的错误。 */
  colorIndex(key: string): number {
    const i = this.colorKeys.indexOf(key);
    if (i < 0) throw new RangeError(`colour ${key} is not in the grid`);
    return i;
  }
}

/** 格网 + 车队：一个结算核心的全部静态数据。 */
export class Board {
  readonly geometry: Geometry;
  readonly columns: readonly (readonly CarSpec[])[];
  /** 每列每辆车的颜色编号与座位。 */
  readonly carColor: readonly Uint8Array[];
  readonly carSeats: readonly Uint8Array[];
  readonly cars: number;
  /** 是否有车带机制字段。 */
  readonly mechanisms: boolean;
  /** 每列每辆车的冰冻数字初值，0 为不冰冻（B2-0002 §3：`dispatched ≥ freeze` 才能发）。 */
  readonly carFreeze: readonly Uint16Array[];
  /** 每列每辆车的双车同伴列号，-1 为不是双车；同伴的开局序号在 `pairIndex`。 */
  readonly pairCol: readonly Int8Array[];
  readonly pairIndex: readonly Int32Array[];
  /** 每列的隧道（开局序号 p 与数字初值 T），没有为 null；一列至多一个（遮挡区间内的车不带机制，P2-2）。 */
  readonly tunnels: readonly ({ readonly p: number; readonly t: number } | null)[];
  /** 每列每辆车是不是神秘车（1 是）。 */
  readonly carMystery: readonly Uint8Array[];
  /** 有没有会隐藏信息的机制（神秘或隧道）：没有时玩家的前瞻就是真实结算（B2-0008 §1.1）。 */
  readonly hidden: boolean;

  constructor(geometry: Geometry, columns: readonly (readonly CarSpec[])[]) {
    if (columns.length < 1) throw new RangeError("a level has at least one column");
    this.geometry = geometry;
    this.columns = columns;
    this.carColor = columns.map((column) => Uint8Array.from(column, (car) => geometry.colorIndex(car.color)));
    this.carSeats = columns.map((column) =>
      Uint8Array.from(column, (car) => {
        if (!Number.isSafeInteger(car.seats) || car.seats < 1 || car.seats > 255)
          throw new RangeError(`seats ${car.seats} out of range`);
        return car.seats;
      }),
    );
    this.cars = columns.reduce((sum, column) => sum + column.length, 0);
    this.mechanisms = columns.some((column) => column.some((car) => mechanismOf(car) !== null));
    this.carFreeze = columns.map((column) =>
      Uint16Array.from(column, (car) => {
        if (car.freeze === undefined) return 0;
        if (!Number.isSafeInteger(car.freeze) || car.freeze < 1 || car.freeze > 0xffff)
          throw new RangeError(`freeze ${car.freeze} out of range`);
        return car.freeze;
      }),
    );
    this.pairCol = columns.map((column) => new Int8Array(column.length).fill(-1));
    this.pairIndex = columns.map((column) => new Int32Array(column.length).fill(-1));
    for (const pair of pairsOf(columns)) {
      const [a, b] = pair.cars;
      if (pair.cars.length !== 2 || a === undefined || b === undefined || Math.abs(a.col - b.col) !== 1)
        throw new RangeError(`pair ${pair.label} is not two cars in adjacent columns`);
      (this.pairCol[a.col] as Int8Array)[a.index] = b.col;
      (this.pairIndex[a.col] as Int32Array)[a.index] = b.index;
      (this.pairCol[b.col] as Int8Array)[b.index] = a.col;
      (this.pairIndex[b.col] as Int32Array)[b.index] = a.index;
    }
    this.tunnels = columns.map((column, col) => {
      let found: { p: number; t: number } | null = null;
      column.forEach((car, p) => {
        if (car.tunnel === undefined) return;
        if (found !== null) throw new RangeError(`column ${col} has two tunnels`);
        if (!Number.isSafeInteger(car.tunnel) || p < 1 || car.tunnel < 1 || car.tunnel > column.length - p)
          throw new RangeError(`tunnel ${car.tunnel} at column ${col} car ${p} out of range`);
        found = { p, t: car.tunnel };
      });
      return found;
    });
    this.carMystery = columns.map((column) => Uint8Array.from(column, (car) => (car.mystery === true ? 1 : 0)));
    this.hidden = columns.some((column) => column.some((car) => car.mystery === true || car.tunnel !== undefined));
  }

  static of(layout: Layout): Board {
    return new Board(new Geometry(layout.width, layout.height, layout.rows), layout.columns);
  }
}

/** 车 id：「列号-序号」（0 起），由位置推出（B2-0003 §1）。 */
export const carId = (col: number, index: number): string => `${col}-${index}`;
