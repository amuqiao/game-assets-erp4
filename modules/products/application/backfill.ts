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

/**
 * Checks the values given for the entry: each must name a new required `GIVEN` attribute and fit its declaration.
 * Returns the problems and the stored form of the values (what the items will hold).
 */
export function checkBackfill(
  specs: ReadonlyMap<string, AttributeCheckSpec>,
  added: readonly { name: string; source: string }[],
  backfill: Readonly<Record<string, unknown>>,
): { issues: BackfillIssue[]; values: Record<string, StoredValue> } {
  const issues: BackfillIssue[] = [];
  const values: Record<string, StoredValue> = {};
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
    if (source === "MEASURED") {
      issues.push({ name, code: "NOT_ALLOWED", message: "由平台从原件量出，不接受回填" });
      continue;
    }
    const checked = checkAttributes({ attributes: [spec] }, { [name]: value });
    for (const issue of checked.issues) issues.push({ name, code: issue.code, message: issue.message });
    if (checked.issues.length === 0) Object.assign(values, checked.values);
  }
  return { issues, values };
}
