// Applying a slot manifest (ADR-0042 §10, A20): the shape checks of a manifest's names, the pairing of its slots with
// the album's (rename first, then by name) and the plan that follows — one pure function chain, so `validate_only` and
// the real application answer the same diff. A slot of a manifest-bound album is one slot with one cell of one
// product; the plan keeps that: a changed product removes the old cell (its item leaves) and adds an empty one.
import { canonicalJson } from "./export.ts";
import type { Issue } from "./issues.ts";

/** One manifest slot as the use case hands it over: the `spec` already parsed by the product's schema. */
export interface IncomingSlot {
  readonly name: string;
  readonly renamed_from?: string | undefined;
  readonly product_id: string;
  readonly title?: string | undefined;
  readonly brief?: string | undefined;
  /** The delivery fields with their defaults applied: `target` = `name`, no part, variant 1 (ADR-0044 §7). */
  readonly target: string;
  readonly part: string | null;
  readonly variant: number;
  readonly spec: Readonly<Record<string, unknown>>;
}

/** The delivery fields of a slot. */
export interface Delivery {
  readonly target: string;
  readonly part: string | null;
  readonly variant: number;
}

/** A slot of the bound album with its one cell. */
export interface ExistingSlot {
  readonly id: string;
  readonly name: string;
  readonly position: number;
  readonly spec: Readonly<Record<string, unknown>> | null;
  readonly state: "ACTIVE" | "STALE";
  readonly title: string | null;
  readonly brief: string | null;
  readonly target: string;
  readonly part: string | null;
  readonly variant: number;
  readonly cell: { readonly id: string; readonly product_id: string; readonly item_id: string | null };
}

/** The longest slot name, in characters; the SDK publishes the same limit to clients (`SLOT_NAME_MAX`). */
export const SLOT_NAME_MAX = 80;

// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what the rule refuses.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;

/** Why a slot name is not allowed: one segment, no `/`, `\`, `..` or control characters, at most 80 characters. */
export function slotNameProblem(name: string): string | null {
  if (name === "") return "槽名为空";
  if ([...name].length > SLOT_NAME_MAX) return `槽名超过 ${SLOT_NAME_MAX} 个字符`;
  if (name.includes("/") || name.includes("\\")) return "槽名含 / 或 \\";
  if (name.includes("..")) return "槽名含 ..";
  if (CONTROL.test(name)) return "槽名含控制字符";
  return null;
}

/** What the request says about a slot's names, before defaults are applied. */
export interface NamedSlot {
  readonly name: string;
  readonly renamed_from?: string | undefined;
  readonly target?: string | undefined;
  readonly part?: string | null | undefined;
}

/** The characters of a delivery key (ADR-0044 §4): the slot name of an album delivered as an asset pack. */
export const DELIVERY_KEY = /^[a-z0-9][a-z0-9._-]*$/;

/** Why a slot name cannot be a delivery key (the charset, and no collision ignoring case with `others`). */
export function deliveryKeyProblem(name: string): string | null {
  return DELIVERY_KEY.test(name) ? null : "交付键只能用小写字母、数字与 . _ -，并以字母或数字开头";
}

/** Issues of the slot names of an album delivered as an asset pack: the key charset, unique ignoring case. */
export function deliveryNameIssues(names: readonly string[], path: (index: number) => (string | number)[]): Issue[] {
  const issues: Issue[] = [];
  const seen = new Map<string, number>();
  for (const [i, name] of names.entries()) {
    const problem = deliveryKeyProblem(name);
    if (problem !== null) issues.push({ path: path(i), code: "NOT_ALLOWED", message: problem });
    const folded = name.toLowerCase();
    if (seen.has(folded) && seen.get(folded) !== i)
      issues.push({ path: path(i), code: "DUPLICATE", message: "槽名在包内重复（不区分大小写）" });
    seen.set(folded, i);
  }
  return issues;
}

/** Issues of the slot names, renames, targets and parts, paths relative to the request body (`/manifest/slots/<i>/…`). */
export function manifestNameIssues(slots: readonly NamedSlot[]): Issue[] {
  const issues: Issue[] = [];
  const at = (i: number, field: string) => ["manifest", "slots", i, field];
  const names = new Map<string, number>();
  const sources = new Map<string, number>();
  for (const [i, slot] of slots.entries()) {
    const problem = slotNameProblem(slot.name);
    if (problem !== null) issues.push({ path: at(i, "name"), code: "NOT_ALLOWED", message: problem });
    else if (names.has(slot.name)) issues.push({ path: at(i, "name"), code: "DUPLICATE", message: "槽名在包内重复" });
    names.set(slot.name, i);
    if (slot.target !== undefined) {
      const target = slotNameProblem(slot.target);
      if (target !== null) issues.push({ path: at(i, "target"), code: "NOT_ALLOWED", message: target });
    }
    if (slot.part !== undefined && slot.part !== null) {
      const part = slotNameProblem(slot.part);
      if (part !== null) issues.push({ path: at(i, "part"), code: "NOT_ALLOWED", message: part });
    }
    if (slot.renamed_from === undefined) continue;
    const old = slotNameProblem(slot.renamed_from);
    if (old !== null) issues.push({ path: at(i, "renamed_from"), code: "NOT_ALLOWED", message: old });
    else if (slot.renamed_from === slot.name)
      issues.push({ path: at(i, "renamed_from"), code: "NOT_ALLOWED", message: "改名的旧名与新名相同" });
    else if (sources.has(slot.renamed_from))
      issues.push({ path: at(i, "renamed_from"), code: "DUPLICATE", message: "同一个旧名被两个槽认领" });
    sources.set(slot.renamed_from, i);
  }
  for (const [old, i] of sources)
    if (names.has(old) && names.get(old) !== i)
      issues.push({ path: at(i, "renamed_from"), code: "NOT_ALLOWED", message: "旧名还是清单里另一个槽的名字" });
  return issues;
}

export interface Pair {
  readonly slot: ExistingSlot;
  readonly incoming: IncomingSlot;
  /** Matched through `renamed_from` (the name changes). */
  readonly renamed: boolean;
}

export interface Pairing {
  readonly pairs: readonly Pair[];
  /** Manifest slots without a slot in the album. */
  readonly fresh: readonly IncomingSlot[];
  /** Slots of the album the manifest does not list (after renames). */
  readonly absent: readonly ExistingSlot[];
}

/**
 * Renames first, then by name: a manifest slot takes the album's slot of its name; without one, the slot of its
 * `renamed_from` (when still there); otherwise it is new. `renamed_from` is idempotent: the old name gone and the new
 * name there is just a match by name.
 */
export function pairSlots(existing: readonly ExistingSlot[], incoming: readonly IncomingSlot[]): Pairing {
  const byName = new Map(existing.map((s) => [s.name, s]));
  const taken = new Set<string>();
  const pairs: Pair[] = [];
  const fresh: IncomingSlot[] = [];
  for (const slot of incoming) {
    const named = byName.get(slot.name);
    const old = slot.renamed_from === undefined ? undefined : byName.get(slot.renamed_from);
    if (named !== undefined && !taken.has(named.id)) {
      taken.add(named.id);
      pairs.push({ slot: named, incoming: slot, renamed: false });
    } else if (named === undefined && old !== undefined && !taken.has(old.id)) {
      taken.add(old.id);
      pairs.push({ slot: old, incoming: slot, renamed: true });
    } else fresh.push(slot);
  }
  return { pairs, fresh, absent: existing.filter((s) => !taken.has(s.id)) };
}

/** The fields of a slot a manifest application can change in place. */
export type UpdatedField = "spec" | "title" | "brief" | "target" | "part" | "variant";

/** The seven kinds of difference (ADR-0042 §10); a slot with several changes appears under each. */
export interface ManifestDiff {
  added: { name: string; product_id: string }[];
  updated: { name: string; fields: UpdatedField[] }[];
  renamed: { from: string; to: string }[];
  stale: { name: string }[];
  revived: { name: string }[];
  product_changed: {
    name: string;
    from_product_id: string;
    to_product_id: string;
    removed_item_id: string | null;
  }[];
  /** Placed items that no longer satisfy the new conditions: listed, never moved out. */
  conflicts: { name: string; cell_id: string; item_id: string }[];
}

export const isEmptyDiff = (diff: ManifestDiff): boolean => Object.values(diff).every((list) => list.length === 0);

/** What writing the plan does: nothing for an empty diff. */
export interface ManifestPlan {
  readonly diff: ManifestDiff;
  /** Slots whose delivery fields or name change, each with its final values. */
  readonly updates: readonly {
    readonly id: string;
    readonly name: string;
    readonly spec: Readonly<Record<string, unknown>> | null;
    readonly state: "ACTIVE" | "STALE";
    readonly title: string | null;
    readonly brief: string | null;
    readonly target: string;
    readonly part: string | null;
    readonly variant: number;
  }[];
  readonly removedCellIds: readonly string[];
  /** New slots, appended after the existing ones in manifest order. */
  readonly addedSlots: readonly {
    readonly id: string;
    readonly name: string;
    readonly position: number;
    readonly spec: Readonly<Record<string, unknown>>;
    readonly title: string | null;
    readonly brief: string | null;
    readonly target: string;
    readonly part: string | null;
    readonly variant: number;
  }[];
  /** The empty cells to add: one for each new slot and one for each slot whose product changed. */
  readonly addedCells: readonly {
    readonly id: string;
    readonly slot_id: string;
    readonly product_id: string;
    readonly ordinal: 0;
  }[];
}

const same = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null);

/**
 * The plan for a pairing. `unmetCells` are the cells whose item does not satisfy the conditions the paired manifest
 * slot's spec gives (the use case judges it for unchanged products); `newId` makes ids for new slots and cells.
 */
export function planManifest(
  existing: readonly ExistingSlot[],
  pairing: Pairing,
  unmetCells: ReadonlySet<string>,
  newId: () => string,
): ManifestPlan {
  const added: { name: string; product_id: string }[] = [];
  const updated: { name: string; fields: UpdatedField[] }[] = [];
  const renamed: { from: string; to: string }[] = [];
  const stale: { name: string }[] = [];
  const revived: { name: string }[] = [];
  const productChanged: ManifestDiff["product_changed"][number][] = [];
  const conflicts: { name: string; cell_id: string; item_id: string }[] = [];
  const updates: ManifestPlan["updates"][number][] = [];
  const removedCellIds: string[] = [];
  const addedSlots: ManifestPlan["addedSlots"][number][] = [];
  const addedCells: ManifestPlan["addedCells"][number][] = [];

  for (const { slot, incoming, renamed: isRenamed } of pairing.pairs) {
    const title = incoming.title ?? null;
    const brief = incoming.brief ?? null;
    const fields: UpdatedField[] = [];
    if (!same(slot.spec, incoming.spec)) fields.push("spec");
    if (slot.title !== title) fields.push("title");
    if (slot.brief !== brief) fields.push("brief");
    if (slot.target !== incoming.target) fields.push("target");
    if (slot.part !== incoming.part) fields.push("part");
    if (slot.variant !== incoming.variant) fields.push("variant");
    const wasStale = slot.state === "STALE";
    if (isRenamed) renamed.push({ from: slot.name, to: incoming.name });
    if (wasStale) revived.push({ name: incoming.name });
    if (fields.length > 0) updated.push({ name: incoming.name, fields });
    if (slot.cell.product_id !== incoming.product_id) {
      productChanged.push({
        name: incoming.name,
        from_product_id: slot.cell.product_id,
        to_product_id: incoming.product_id,
        removed_item_id: slot.cell.item_id,
      });
      removedCellIds.push(slot.cell.id);
    } else if (slot.cell.item_id !== null && unmetCells.has(slot.cell.id))
      conflicts.push({ name: incoming.name, cell_id: slot.cell.id, item_id: slot.cell.item_id });
    if (isRenamed || wasStale || fields.length > 0)
      updates.push({
        id: slot.id,
        name: incoming.name,
        spec: incoming.spec,
        state: "ACTIVE",
        title,
        brief,
        target: incoming.target,
        part: incoming.part,
        variant: incoming.variant,
      });
  }
  for (const slot of pairing.absent)
    if (slot.state === "ACTIVE") {
      stale.push({ name: slot.name });
      updates.push({
        id: slot.id,
        name: slot.name,
        spec: slot.spec,
        state: "STALE",
        title: slot.title,
        brief: slot.brief,
        target: slot.target,
        part: slot.part,
        variant: slot.variant,
      });
    }
  let position = existing.reduce((max, s) => Math.max(max, s.position), -1);
  for (const slot of pairing.fresh) {
    position += 1;
    added.push({ name: slot.name, product_id: slot.product_id });
    const id = newId();
    addedSlots.push({
      id,
      name: slot.name,
      position,
      spec: slot.spec,
      title: slot.title ?? null,
      brief: slot.brief ?? null,
      target: slot.target,
      part: slot.part,
      variant: slot.variant,
    });
    addedCells.push({ id: newId(), slot_id: id, product_id: slot.product_id, ordinal: 0 });
  }
  for (const change of productChanged) {
    const pair = pairing.pairs.find((p) => p.incoming.name === change.name) as Pair;
    addedCells.push({ id: newId(), slot_id: pair.slot.id, product_id: change.to_product_id, ordinal: 0 });
  }
  return {
    diff: { added, updated, renamed, stale, revived, product_changed: productChanged, conflicts },
    updates,
    removedCellIds,
    addedSlots,
    addedCells,
  };
}
