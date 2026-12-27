// Backfill values for the attributes a change adds (ADR-0043 §5): only a new required `GIVEN` attribute takes one;
// a `MEASURED` one is read from the original and never accepted. Pure.
import type { FieldError } from "@erp4/platform";
import { type AttributeCheckSpec, checkAttributes, type StoredValue } from "@erp4/sdk";

export interface BackfillIssue {
  readonly name: string;
  readonly code: FieldError["code"];
  readonly message: string;
}

/** What a plan entry's change list says about an attribute: added, as the new declaration. */
interface ChangeLike {
  readonly path: string;
  readonly before: unknown;
  readonly after: unknown;
}

/** The names of the new required attributes in the entry's changes, with the declaration they take. */
export function addedRequired(changes: readonly ChangeLike[]): { name: string; source: string }[] {
  return changes.flatMap((c) => {
    const match = /^attributes\.([^.]+)$/.exec(c.path);
    const after = c.after as { name?: string; required?: boolean; source?: string } | null;
    if (match === null || c.before !== null || after === null || after.required !== true) return [];
    return [{ name: match[1] as string, source: after.source ?? "GIVEN" }];
  });
}

/** 计划条目里删掉的属性名：确认后只丢弃它们的旧值，不因此把件移进回收站。 */
export function removedAttributes(changes: readonly ChangeLike[]): string[] {
  return changes.flatMap((c) => {
    const name = /^attributes\.([^.]+)$/.exec(c.path)?.[1];
    return name !== undefined && c.after === null && isMap(c.before) ? [name] : [];
  });
}

/**
 * The stored form of what a confirmation gives: a value for every item lacking the attribute (`single`), or a value per
 * item (`per_item`, attribute name → item id → value). No attribute type holds an object, so an object given for an
 * attribute is the per-item map.
 */
export interface ParsedBackfill {
  readonly single: Readonly<Record<string, StoredValue>>;
  readonly per_item: Readonly<Record<string, Readonly<Record<string, StoredValue>>>>;
}

export const NO_BACKFILL: ParsedBackfill = { single: {}, per_item: {} };

/** The values one item takes: the single ones, and what the per-item maps hold for it. */
export function backfillFor(parsed: ParsedBackfill, itemId: string): Record<string, StoredValue> {
  const values: Record<string, StoredValue> = { ...parsed.single };
  for (const [name, byItem] of Object.entries(parsed.per_item))
    if (Object.hasOwn(byItem, itemId)) values[name] = byItem[itemId] as StoredValue;
  return values;
}

const isMap = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Checks the values given for the entry: each must name a new required `GIVEN` attribute and fit its declaration, as one
 * value or a map from item id to value. Returns the problems and the stored form (what the items will hold).
 */
export function checkBackfill(
  specs: ReadonlyMap<string, AttributeCheckSpec>,
  added: readonly { name: string; source: string }[],
  backfill: Readonly<Record<string, unknown>>,
): { issues: BackfillIssue[]; values: ParsedBackfill } {
  const issues: BackfillIssue[] = [];
  const single: Record<string, StoredValue> = {};
  const perItem: Record<string, Record<string, StoredValue>> = {};
  const takes = new Map(added.map((a) => [a.name, a.source]));
  for (const [name, value] of Object.entries(backfill)) {
    const spec = specs.get(name);
    if (spec === undefined) {
      issues.push({ name, code: "UNKNOWN_ATTRIBUTE", message: "产品没有这个属性" });
      continue;
    }
    const source = takes.get(name);
    if (source === undefined) {
      issues.push({ name, code: "NOT_ALLOWED", message: "只给这次新增的必填属性回填" });
      continue;
    }
    if (source !== "GIVEN") {
      issues.push({ name, code: "NOT_ALLOWED", message: "由平台量出或由产件 Job 写入，不接受回填" });
      continue;
    }
    if (isMap(value)) {
      const map: Record<string, StoredValue> = {};
      for (const [itemId, given] of Object.entries(value)) {
        const checked = checkAttributes({ attributes: [spec] }, { [name]: given });
        for (const issue of checked.issues)
          issues.push({ name: `${name}/${itemId}`, code: issue.code, message: issue.message });
        if (checked.issues.length === 0) map[itemId] = checked.values[name] as StoredValue;
      }
      perItem[name] = map;
      continue;
    }
    const checked = checkAttributes({ attributes: [spec] }, { [name]: value });
    for (const issue of checked.issues) issues.push({ name, code: issue.code, message: issue.message });
    if (checked.issues.length === 0) Object.assign(single, checked.values);
  }
  return { issues, values: { single, per_item: perItem } };
}
