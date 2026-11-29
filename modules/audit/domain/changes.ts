// `changes[]` of an audit record, computed on read from its before / after snapshots (ADR-0021 §3; agent 裁决，M5;
// M5 调研): microdiff finds the differences, this adapter turns them into the contract's shape — paths as RFC 6901 JSON
// Pointers (`~` → `~0`, `/` → `~1`) and arrays compared as a whole (one change carrying both arrays, never per index).
// A side that does not have the path (a creation, a removed key) reads as null. Known edge: microdiff misreads a key
// named `__proto__` (M5 审查: recorded, not handled).
import diff from "microdiff";

export interface AuditChange {
  /** JSON Pointer into the snapshot, `""` never (snapshots are objects). */
  readonly path: string;
  readonly before: unknown;
  readonly after: unknown;
}

type Snapshot = Readonly<Record<string, unknown>> | null;
type Key = string | number;

function valueAt(root: unknown, path: readonly Key[]): unknown {
  let value = root;
  for (const key of path) {
    if (value === null || typeof value !== "object" || !Object.hasOwn(value, key)) return undefined;
    value = (value as Record<Key, unknown>)[key];
  }
  return value;
}

/** RFC 6901 §3: `~` first, then `/`. */
export function jsonPointerOf(path: readonly Key[]): string {
  return path.map((key) => `/${String(key).replaceAll("~", "~0").replaceAll("/", "~1")}`).join("");
}

export function auditChanges(before: Snapshot, after: Snapshot): AuditChange[] {
  const from = before ?? {};
  const to = after ?? {};
  const changes = new Map<string, AuditChange>();
  for (const difference of diff(from, to)) {
    // Cut the path at the first array on either side: the array changed as a whole.
    let cut = difference.path.length;
    for (let i = 1; i < difference.path.length; i++) {
      const prefix = difference.path.slice(0, i);
      if (Array.isArray(valueAt(from, prefix)) || Array.isArray(valueAt(to, prefix))) {
        cut = i;
        break;
      }
    }
    const path = difference.path.slice(0, cut);
    const pointer = jsonPointerOf(path);
    if (changes.has(pointer)) continue;
    changes.set(pointer, { path: pointer, before: valueAt(from, path) ?? null, after: valueAt(to, path) ?? null });
  }
  return [...changes.values()];
}
