// Allocating along curves (ADR-0026 §3–§4, ADR-0027 §2): the curve allocator, and the candidate selectors the platform
// reads for an allocator (matched before limited). Pure, deterministic functions over plain data (ADR-0028).
import {
  type CandidateSelector,
  type CurveDeclaration,
  type CurveRow,
  curveRowAt,
  matchesRow,
  rangeMisses,
} from "./curves.ts";
import type {
  AllocationCandidate,
  AllocationCell,
  AllocationInput,
  AllocationOutput,
  AllocatorDeclaration,
  EmptyReason,
} from "./operators.ts";
import type { Condition } from "./products.ts";

/** Codes of the reasons a target stays empty that the SDK writes. */
export const EMPTY_REASONS = {
  /** No unused candidate of the cell's product is left. */
  NO_CANDIDATE: "NO_CANDIDATE",
  /** The curve has no row for this entry (no cycle, past `initial`). */
  CURVE_NO_ROW: "CURVE_NO_ROW",
  /** No unused candidate matches the entry's row. */
  CURVE_OUT_OF_STOCK: "CURVE_OUT_OF_STOCK",
} as const;

/** Recommended first, then newest, then id descending: the order candidates are read and taken in. */
function bestFirst(a: AllocationCandidate, b: AllocationCandidate): number {
  return (
    Number(b.recommended) - Number(a.recommended) ||
    (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0) ||
    (a.item_id < b.item_id ? 1 : a.item_id > b.item_id ? -1 : 0)
  );
}

const cellsOf = (slots: readonly { readonly cells: readonly AllocationCell[] }[]): AllocationCell[] =>
  slots.flatMap((slot) => slot.cells);

/** Target cells per product, in first-appearance order. */
function targetCounts(cells: readonly AllocationCell[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const cell of cells) if (cell.target) counts.set(cell.product, (counts.get(cell.product) ?? 0) + 1);
  return counts;
}

function describeRow(row: CurveRow): string {
  if ("grade" in row.match) return `档位 ${row.match.grade}`;
  return Object.entries(row.match.attributes)
    .map(([name, value]) => `${name}=${String(value)}`)
    .join("、");
}

const empty = (code: string, message: string): EmptyReason => ({ code, message });

/**
 * Fills the targets along the curve (ADR-0026 §4). Each entry of the curve's product, in album order, takes an unused
 * candidate its row matches — one meeting the row first, then recommended, then newest; a target of another product
 * takes its product's best unused candidate. An item is used once, and items held by cells that are not targets are
 * never used. Without a fitting candidate the target stays empty with the reason. Entries that are not targets still
 * count, so the k-th entry always wants row k.
 */
export function allocateByCurve(curve: CurveDeclaration, input: AllocationInput): AllocationOutput {
  const cells = cellsOf(input.slots);
  const used = new Set(cells.filter((c) => !c.target && c.item_id !== null).map((c) => c.item_id as string));
  const pool = [...input.candidates].sort(bestFirst);
  const assignments: AllocationOutput["assignments"][number][] = [];
  let index = 0;
  for (const cell of cells) {
    const onCurve = cell.product === curve.product;
    const at = index;
    if (onCurve) index += 1;
    if (!cell.target) continue;
    const unused = pool.filter((c) => c.product === cell.product && !used.has(c.item_id));
    let pick: AllocationCandidate | undefined;
    let reason: EmptyReason | null = null;
    if (!onCurve) {
      pick = unused[0];
      if (pick === undefined) reason = empty(EMPTY_REASONS.NO_CANDIDATE, `没有可用的 ${cell.product} 候选件`);
    } else {
      const nth = `${curve.product} 第 ${at + 1} 个`;
      const row = curveRowAt(curve, at);
      if (row === null)
        reason = empty(
          EMPTY_REASONS.CURVE_NO_ROW,
          `曲线没有 ${nth} 对应的行（${curve.initial.length} 行起始、无循环）`,
        );
      else {
        const matching = unused.filter((c) => matchesRow(row, c));
        pick = matching.find((c) => rangeMisses(row, c.attributes).length === 0) ?? matching[0];
        if (pick === undefined)
          reason = empty(
            EMPTY_REASONS.CURVE_OUT_OF_STOCK,
            `曲线行 ${row.key}（${nth}）缺货：没有可用的 ${describeRow(row)}`,
          );
      }
    }
    if (pick !== undefined) used.add(pick.item_id);
    assignments.push({ cell_id: cell.cell_id, item_id: pick?.item_id ?? null, empty_reason: reason });
  }
  return { assignments };
}

function rowConditions(row: CurveRow, withRanges: boolean): Condition[] {
  const equal: Condition[] =
    "attributes" in row.match
      ? Object.entries(row.match.attributes).map(([attribute, value]) => ({ attribute, op: "EQ", value }))
      : [];
  const ranges: Condition[] = withRanges
    ? Object.entries(row.ranges ?? {}).map(([attribute, range]) => ({
        attribute,
        op: "RANGE",
        value: {
          ...(range.min === undefined ? {} : { min: range.min }),
          ...(range.max === undefined ? {} : { max: range.max }),
        },
      }))
    : [];
  return [...equal, ...ranges];
}

/**
 * The selectors a curve needs for these cells: for each distinct row condition used by a target of the curve's
 * product, its first T matching candidates (T = the product's target count), once with the row's ranges and once
 * without when it has ranges.
 *
 * Why T is enough (ERP3 album README): a target takes the first unused item of its condition's order, so the item it
 * takes is the k-th with the k−1 before it all used by this plan, which uses at most T−1 other items of the product;
 * hence k ≤ T. This holds per condition and does not depend on how many targets share one.
 */
export function curveSelectors(curve: CurveDeclaration, cells: readonly AllocationCell[]): CandidateSelector[] {
  const limit = targetCounts(cells).get(curve.product) ?? 0;
  const selectors = new Map<string, CandidateSelector>();
  let index = 0;
  for (const cell of cells) {
    if (cell.product !== curve.product) continue;
    const row = curveRowAt(curve, index);
    index += 1;
    if (!cell.target || row === null) continue;
    const ranged = Object.keys(row.ranges ?? {}).length > 0;
    for (const withRanges of ranged ? [true, false] : [false]) {
      const selector: CandidateSelector = {
        product: curve.product,
        ...("grade" in row.match ? { grade: row.match.grade } : {}),
        match: rowConditions(row, withRanges),
        limit,
      };
      selectors.set(JSON.stringify(selector), selector);
    }
  }
  return [...selectors.values()];
}

/**
 * What the platform reads for an allocator (ADR-0026 §3): the curve selectors of every product it has a curve for,
 * then the first T candidates of every other product it covers (T = that product's target count). Products without
 * a target get no selector.
 */
export function allocationSelectors(
  allocator: Pick<AllocatorDeclaration, "products" | "curves">,
  input: {
    readonly mode: AllocationInput["mode"];
    readonly slots: readonly { readonly slot_id: string; readonly cells: readonly AllocationCell[] }[];
  },
): CandidateSelector[] {
  const cells = cellsOf(input.slots);
  const curves = allocator.curves ?? [];
  const byCurve = curves.flatMap((curve) => curveSelectors(curve, cells));
  const plain = [...targetCounts(cells)]
    .filter(([product]) => allocator.products.includes(product) && !curves.some((c) => c.product === product))
    .map(([product, limit]): CandidateSelector => ({ product, match: [], limit }));
  return [...byCurve, ...plain];
}

/**
 * An allocator along one curve (ADR-0026 §4, ADR-0027 §2): it covers the curve's product and carries the curve as
 * metadata, so the platform reads its candidates by `allocationSelectors` and assembly checks the curve's grades.
 */
export function curveAllocator(options: {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly curve: CurveDeclaration;
  readonly default?: boolean;
}): AllocatorDeclaration {
  const { curve } = options;
  return {
    id: options.id,
    title: options.title,
    description: options.description,
    products: [curve.product],
    ...(options.default === undefined ? {} : { default: options.default }),
    curves: [curve],
    allocate: (input) => allocateByCurve(curve, input),
  };
}
