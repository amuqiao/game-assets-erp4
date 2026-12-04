// 五个预设尺寸与挂钩的超参数（B2-0005 §2，R1、R22、R25、R31、R43、R59，全部暂定）：颜色区间（下限是规整合并的下限，上限进
// 提示词）、单车上限 Smax 的默认值、固定列数。画作、规格、出关都读这一张表，校准后只改这里。

/** 预设尺寸名（关卡属性 `size` 另有 `custom`，B2-0003 §4）。 */
export type SizeKey = "s17x18" | "s24x28" | "s30x32" | "s38x42" | "s38x52";

export interface SizePreset {
  readonly key: SizeKey;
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

export const SIZE_PRESETS: readonly SizePreset[] = [
  { key: "s17x18", width: 17, height: 18, fill: "sparse", colors: { min: 2, max: 6 }, seatCap: 15, columns: 3 },
  { key: "s24x28", width: 24, height: 28, fill: "full", colors: { min: 4, max: 12 }, seatCap: 24, columns: 3 },
  { key: "s30x32", width: 30, height: 32, fill: "full", colors: { min: 5, max: 14 }, seatCap: 32, columns: 4 },
  { key: "s38x42", width: 38, height: 42, fill: "full", colors: { min: 6, max: 16 }, seatCap: 40, columns: 5 },
  { key: "s38x52", width: 38, height: 52, fill: "full", colors: { min: 6, max: 16 }, seatCap: 45, columns: 5 },
];

export const SIZE_KEYS: readonly SizeKey[] = SIZE_PRESETS.map((s) => s.key);

export function sizePreset(key: SizeKey): SizePreset {
  const preset = SIZE_PRESETS.find((s) => s.key === key);
  if (preset === undefined) throw new RangeError(`unknown size preset ${key}`);
  return preset;
}

export const isSizeKey = (value: string): value is SizeKey => (SIZE_KEYS as readonly string[]).includes(value);

/** 宽 × 高对应的预设尺寸，不是预设为 null（关卡属性记 `custom`）。 */
export function sizeOf(width: number, height: number): SizePreset | null {
  return SIZE_PRESETS.find((s) => s.width === width && s.height === height) ?? null;
}
