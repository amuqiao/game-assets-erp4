import { LEVEL_LIMITS, PALETTE_SIZE } from "./core/limits.ts";
// 五个预设尺寸与挂钩的超参数（B2-0005 §2，R1、R22、R25、R31、R43、R59，全部暂定）：颜色区间（下限是规整合并的下限，上限进
// 提示词）、单车上限 Smax 的默认值、固定列数。画作、规格、出关都读这一张表，校准后只改这里。

/** 已登记的生产规格。规格键由表推导，未知组合不能生产。 */
export interface SizePreset {
  readonly key: string;
  readonly width: number;
  readonly height: number;
  /** 17×18 留空（单主体），其余铺满（场景，R3）。 */
  readonly fill: "sparse" | "full";
  /** 颜色区间（R43、R59）：下限按尺寸固定、准入低于下限拒收（R31），上限进提示词（R25）。R59 照竞品「一个大角色」降到约一半。 */
  readonly colors: { readonly min: number; readonly max: number };
  /** 单车上限 Smax 的默认值（R1、R26）；规格 `structure.seat_cap` 可改。 */
  readonly seatCap: number;
  /** 总列数，按尺寸固定（R22），不搜索、不由规格改。 */
  readonly columns: number;
}

export const SIZE_PRESETS = [
  { key: "s17x18", width: 17, height: 18, fill: "sparse", colors: { min: 2, max: 6 }, seatCap: 15, columns: 3 },
  { key: "s24x28", width: 24, height: 28, fill: "full", colors: { min: 4, max: 12 }, seatCap: 24, columns: 3 },
  { key: "s30x32", width: 30, height: 32, fill: "full", colors: { min: 5, max: 14 }, seatCap: 32, columns: 4 },
  { key: "s38x42", width: 38, height: 42, fill: "full", colors: { min: 6, max: 16 }, seatCap: 40, columns: 5 },
  { key: "s38x52", width: 38, height: 52, fill: "full", colors: { min: 6, max: 19 }, seatCap: 36, columns: 5 },
] as const satisfies readonly SizePreset[];

export type SizeKey = (typeof SIZE_PRESETS)[number]["key"];

export const SIZE_KEYS: readonly SizeKey[] = SIZE_PRESETS.map((s) => s.key);

export function sizePreset(key: SizeKey): (typeof SIZE_PRESETS)[number] {
  const preset = SIZE_PRESETS.find((s) => s.key === key);
  if (preset === undefined) throw new RangeError(`unknown size preset ${key}`);
  return preset;
}

export const isSizeKey = (value: string): value is SizeKey => (SIZE_KEYS as readonly string[]).includes(value);

/** 宽 × 高对应的预设尺寸，不是预设为 null（关卡属性记 `custom`）。 */
export function sizeOf(width: number, height: number): (typeof SIZE_PRESETS)[number] | null {
  return SIZE_PRESETS.find((s) => s.width === width && s.height === height) ?? null;
}

/** 产品边界约束最终格子网格，原始图片像素和设备窗口不受此限。 */
export const PRODUCT_GRID_LIMITS = Object.freeze({ width: 38, height: 52 });
export const DEFAULT_SIZE: SizeKey = "s38x52";

/** 装配时校验一次，重复或越界的登记不能进入任一生产入口。 */
export function validateSizePresets(presets: readonly SizePreset[]): void {
  const keys = new Set<string>();
  const dimensions = new Set<string>();
  for (const p of presets) {
    const shape = `${p.width}x${p.height}`;
    if (keys.has(p.key) || dimensions.has(shape)) throw new Error(`duplicate size preset ${p.key}`);
    if (
      !Number.isSafeInteger(p.width) ||
      !Number.isSafeInteger(p.height) ||
      p.width < 1 ||
      p.height < 1 ||
      p.width > PRODUCT_GRID_LIMITS.width ||
      p.height > PRODUCT_GRID_LIMITS.height
    )
      throw new RangeError(`size preset ${p.key} exceeds product grid limits`);
    if (
      !Number.isSafeInteger(p.colors.min) ||
      !Number.isSafeInteger(p.colors.max) ||
      p.colors.min < 1 ||
      p.colors.min > p.colors.max ||
      p.colors.max > PALETTE_SIZE
    )
      throw new RangeError(`size preset ${p.key} has invalid color limits`);
    if (p.key !== `s${shape}`) throw new Error(`size preset ${p.key} does not match its dimensions`);
    if (
      !Number.isSafeInteger(p.columns) ||
      p.columns < 1 ||
      p.columns > LEVEL_LIMITS.columns.max ||
      !Number.isSafeInteger(p.seatCap) ||
      p.seatCap < 1 ||
      p.seatCap > LEVEL_LIMITS.seats.max
    )
      throw new RangeError(`size preset ${p.key} has invalid fleet defaults`);
    keys.add(p.key);
    dimensions.add(shape);
  }
}
validateSizePresets(SIZE_PRESETS);
