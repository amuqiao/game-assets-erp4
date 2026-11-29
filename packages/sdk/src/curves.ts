// Curves (ADR-0026 §3–§4): a game states, row by row, which item each entry of an album wants. The k-th entry of the
// curve's product in album order (slots in order, cells in order) wants row k of `initial`; past `initial` the rows of
// `cycle` repeat. Curves are code passed to allocators and exporters, never registered on their own; the declarations
// that use them carry them as metadata (`curves`), so the platform can derive candidate selectors and assembly can
// check the grades they name. This file holds the curve shapes and the row functions (matching, meeting); allocating
// along a curve is in allocation.ts. Pure, deterministic functions over plain data (ADR-0028).
import type { AttributeScalar, AttributeValues } from "./attributes.ts";
import type { Condition } from "./products.ts";

/** Inclusive numeric bounds; at least one is given. */
export interface CurveRange {
  readonly min?: number;
  readonly max?: number;
}

/**
 * One row: which items it takes (`match`: the item's stored grade, or equality on plain attributes of the product) and
 * when such an item meets it (`ranges`: every listed numeric attribute within its bounds).
 */
export interface CurveRow {
  readonly key: string;
  readonly match: { readonly grade: string } | { readonly attributes: Readonly<Record<string, AttributeScalar>> };
  readonly ranges?: Readonly<Record<string, CurveRange>>;
}

/** A curve over the entries of one product; entries of other products are not on it. */
export interface CurveDeclaration {
  readonly product: string;
  readonly initial: readonly CurveRow[];
  readonly cycle: readonly CurveRow[];
}

/**
 * Which candidates the platform reads for an allocation (ADR-0026 §3, matched before limited): the first `limit` live
 * items of `product` with stored grade `grade` (when given) meeting every condition of `match`, recommended first,
 * then newest. The conditions go to the same compiler as item queries and grade ladders.
 */
export interface CandidateSelector {
  readonly product: string;
  readonly grade?: string;
  readonly match: readonly Condition[];
  readonly limit: number;
}

/** The row the `index`-th entry of the curve's product wants (from 0, album order); null past `initial` without cycle. */
export function curveRowAt(curve: CurveDeclaration, index: number): CurveRow | null {
  if (index < curve.initial.length) return curve.initial[index] ?? null;
  if (curve.cycle.length === 0) return null;
  return curve.cycle[(index - curve.initial.length) % curve.cycle.length] ?? null;
}

/** What the row checks of an item. */
export interface CurveItem {
  readonly grade: string;
  readonly attributes: AttributeValues;
}

/** Whether the row takes an item with this stored grade and these attributes. */
export function matchesRow(row: CurveRow, item: CurveItem): boolean {
  if ("grade" in row.match) return item.grade === row.match.grade;
  return Object.entries(row.match.attributes).every(([name, value]) => item.attributes[name] === value);
}

export interface RangeMiss {
  readonly attribute: string;
  /** The attribute's value, null when the item has none. */
  readonly actual: unknown;
  readonly min?: number;
  readonly max?: number;
}

/** The row's ranges the attributes break (a missing or non-numeric value breaks its range); empty when all hold. */
export function rangeMisses(row: CurveRow, attributes: AttributeValues): RangeMiss[] {
  return Object.entries(row.ranges ?? {}).flatMap(([attribute, range]) => {
    const actual = attributes[attribute];
    const inside =
      typeof actual === "number" &&
      (range.min === undefined || actual >= range.min) &&
      (range.max === undefined || actual <= range.max);
    return inside ? [] : [{ attribute, actual: actual ?? null, ...range }];
  });
}

/** Whether an item meets the row (达标): the row takes it and every range holds. */
export function meetsRow(row: CurveRow, item: CurveItem): boolean {
  return matchesRow(row, item) && rangeMisses(row, item.attributes).length === 0;
}
