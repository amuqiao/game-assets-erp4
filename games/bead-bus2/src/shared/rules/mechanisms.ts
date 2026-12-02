// 机制字段（B2-0002 §3、B2-0003 §1–§2，R10–R15）：一辆车至多一个，冰冻 / 双车 / 神秘 / 隧道。本文件是字段的识别、
// 「读取时查」的静态合法性（双车相邻且依赖无环、隧道数字范围与遮挡区间）与隧道遮罩的位置语义；结算门槛在
// `core.ts`，出题约束的判定在 `level/mechanism-rules.ts`，生成时的摆放在 `harden/mechanisms.ts`。
// 隧道（R13，P2-2）：开局第 p 辆车上的 `tunnel: T` 表示本列开局序号 [p, p + T) 这 T 个车位依次被遮；遮罩停在第二排，
// 位置 1 的车被遮 ⇔ p − 1 ≤ ptr ≤ p + T − 2（ptr = 本列已发车数）；数字 = max(T − max(ptr − p + 1, 0), 0)。
import type { CarSpec } from "./car.ts";

export type MechanismKind = "freeze" | "pair" | "mystery" | "tunnel";

export const MECHANISM_KINDS: readonly MechanismKind[] = ["freeze", "pair", "mystery", "tunnel"];

/** 车上的机制字段名（至多一个；有多个时取第一个，多机制由读取器报 `MECHANISM_MULTIPLE`）。 */
export function mechanismOf(car: CarSpec): MechanismKind | null {
  for (const kind of MECHANISM_KINDS) if (car[kind] !== undefined) return kind;
  return null;
}

/** 车上出现的机制字段数（读取器用它判 `MECHANISM_MULTIPLE`）。 */
export const mechanismCount = (car: CarSpec): number => MECHANISM_KINDS.filter((k) => car[k] !== undefined).length;

/**
 * 隧道数字的合法范围（B2-0002 §3）：开局序号 `position`（= 它前面的车数 p）、本列 `length` 辆车时
 * `1 ≤ T ≤ length − p`（遮罩有车可遮）；p = 0（第一排）没有合法值。
 */
export function tunnelRange(position: number, length: number): { readonly min: number; readonly max: number } | null {
  return position >= 1 && position < length ? { min: 1, max: length - position } : null;
}

/** 隧道遮罩此刻的数字（本列已发 `ptr` 辆）：0 即遮罩已消失。 */
export const tunnelNumber = (p: number, t: number, ptr: number): number => Math.max(t - Math.max(ptr - p + 1, 0), 0);

/** 隧道遮罩此刻是否盖住位置 1 的车（本列已发 `ptr` 辆，且位置 1 有车由调用方保证）。 */
export const tunnelCovers = (p: number, t: number, ptr: number): boolean => ptr >= p - 1 && ptr <= p + t - 2;

/** 一对双车的两辆：列号与开局序号。 */
export interface PairCars {
  readonly label: string;
  readonly cars: readonly { readonly col: number; readonly index: number }[];
}

/** 按标签收集双车（标签按字母序）。 */
export function pairsOf(columns: readonly (readonly CarSpec[])[]): PairCars[] {
  const byLabel = new Map<string, { col: number; index: number }[]>();
  columns.forEach((column, col) => {
    column.forEach((car, index) => {
      if (car.pair === undefined) return;
      const list = byLabel.get(car.pair) ?? [];
      list.push({ col, index });
      byLabel.set(car.pair, list);
    });
  });
  return [...byLabel.keys()].sort().map((label) => ({ label, cars: byLabel.get(label) ?? [] }));
}

/**
 * 双车依赖图里的环（B2-0002 §3）：每对是一个节点；同一列里 X 对的一辆排在 Y 对的一辆前面，则 Y 依赖 X。返回成环的
 * 标签（字母序），无环为空。只看恰好两辆的对（标签数不对由读取器另报）。
 */
export function pairCycle(columns: readonly (readonly CarSpec[])[]): string[] {
  const pairs = pairsOf(columns).filter((p) => p.cars.length === 2);
  const labels = pairs.map((p) => p.label);
  const deps = new Map<string, Set<string>>(labels.map((l) => [l, new Set<string>()]));
  for (const column of columns) {
    const seen: string[] = [];
    for (const car of column) {
      const label = car.pair;
      if (label === undefined || !deps.has(label)) continue;
      for (const before of seen) if (before !== label) deps.get(label)?.add(before);
      seen.push(label);
    }
  }
  // 拓扑删点：删不掉的点都在环上或依赖环。
  const remaining = new Set(labels);
  let changed = true;
  while (changed) {
    changed = false;
    for (const label of [...remaining]) {
      const waits = [...(deps.get(label) ?? [])].filter((d) => remaining.has(d));
      if (waits.length === 0) {
        remaining.delete(label);
        changed = true;
      }
    }
  }
  return [...remaining].sort();
}
