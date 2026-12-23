// The album structure (ADR-0026 §1–§2): slots in order, each asking for `count` items of some products, expanded into
// one cell per item. Pure rules shared by creation (A2), the structure change (A6, real request and `validate_only`
// preview alike) and copying: checking a requested structure, and reconciling it with the current slots and cells.
import type { Issue } from "./issues.ts";

export interface RequirementInput {
  readonly product_id: string;
  readonly count: number;
}

/** A slot as a request writes it: with `id` it keeps that slot (its cells and items), without it is new. */
export interface SlotInput {
  readonly id?: string | undefined;
  readonly name: string;
  readonly requirements: readonly RequirementInput[];
  readonly spec?: Readonly<Record<string, unknown>> | null | undefined;
}

export interface StructureLimits {
  readonly slots: number;
  readonly cells: number;
}

/** Whether the game declares a product, only knows it as deactivated (left the code), or not at all. */
export type ProductStatus = "ACTIVE" | "FROZEN" | "MISSING";

/** A stored slot as the rules see it; `position` is the repository's internal sort key. */
export interface SlotState {
  readonly id: string;
  readonly name: string;
  readonly position: number;
}

/** A stored cell; `ordinal` is the internal sort key within (slot, product). */
export interface CellState {
  readonly id: string;
  readonly slot_id: string;
  readonly product_id: string;
  readonly item_id: string | null;
  readonly ordinal: number;
}

/** Why a requested structure is refused: the first failing rule's code and its field-level problems. */
export interface StructureRefusal {
  readonly code:
    | "VALIDATION_FAILED"
    | "ALBUM_SLOT_NOT_FOUND"
    | "PRODUCT_NOT_FOUND"
    | "PRODUCT_FROZEN"
    | "ALBUM_LIMIT_EXCEEDED";
  readonly issues: readonly Issue[];
  readonly detail: string;
}

/** Requirements of each slot as cells imply them: per product, sorted by product id. */
export function requirementsOf(cells: readonly CellState[]): Map<string, RequirementInput[]> {
  const counts = new Map<string, Map<string, number>>();
  for (const cell of cells) {
    const bySlot = counts.get(cell.slot_id) ?? new Map<string, number>();
    bySlot.set(cell.product_id, (bySlot.get(cell.product_id) ?? 0) + 1);
    counts.set(cell.slot_id, bySlot);
  }
  return new Map(
    [...counts].map(([slotId, byProduct]) => [
      slotId,
      [...byProduct]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([product_id, count]) => ({ product_id, count })),
    ]),
  );
}

/**
 * Checks a requested structure, rules in a fixed order (each a different problem code, ADR-0040 A2 / A6):
 * shape (duplicate product in a slot, `count < 1`, the same slot id twice) → slot ids of this album → products known →
 * deactivated products only kept or reduced (a new slot or a new or larger requirement is refused) → limits.
 * `current` is the album's cells for a structure change, empty for a creation.
 */
export function checkStructure(
  slots: readonly SlotInput[],
  current: { readonly slotIds: ReadonlySet<string>; readonly cells: readonly CellState[] },
  productStatus: (productId: string) => ProductStatus,
  limits: StructureLimits,
): StructureRefusal | null {
  const shape: Issue[] = [];
  const seenSlots = new Set<string>();
  for (const [s, slot] of slots.entries()) {
    if (slot.id !== undefined) {
      if (seenSlots.has(slot.id)) shape.push({ path: ["slots", s, "id"], code: "DUPLICATE", message: "册位重复" });
      seenSlots.add(slot.id);
    }
    const seenProducts = new Set<string>();
    for (const [r, requirement] of slot.requirements.entries()) {
      if (seenProducts.has(requirement.product_id))
        shape.push({
          path: ["slots", s, "requirements", r, "product_id"],
          code: "DUPLICATE",
          message: "同一册位内产品重复",
        });
      seenProducts.add(requirement.product_id);
      if (requirement.count < 1)
        shape.push({ path: ["slots", s, "requirements", r, "count"], code: "OUT_OF_RANGE", message: "数量至少为 1" });
    }
  }
  if (shape.length > 0) return { code: "VALIDATION_FAILED", issues: shape, detail: "册位结构不合规则" };

  const unknownSlots = slots.flatMap((slot, s) =>
    slot.id !== undefined && !current.slotIds.has(slot.id)
      ? [{ path: ["slots", s, "id"], code: "REF_NOT_FOUND" as const, message: `册位 ${slot.id} 不在这本册里` }]
      : [],
  );
  if (unknownSlots.length > 0)
    return {
      code: "ALBUM_SLOT_NOT_FOUND",
      issues: unknownSlots,
      detail: unknownSlots.map((i) => i.message).join("；"),
    };

  const missing: Issue[] = [];
  const deactivated: Issue[] = [];
  const existing = requirementsOf(current.cells);
  for (const [s, slot] of slots.entries()) {
    const had = new Map(
      (slot.id === undefined ? [] : (existing.get(slot.id) ?? [])).map((r) => [r.product_id, r.count]),
    );
    for (const [r, requirement] of slot.requirements.entries()) {
      const status = productStatus(requirement.product_id);
      const path = ["slots", s, "requirements", r, "product_id"];
      if (status === "MISSING")
        missing.push({ path, code: "REF_NOT_FOUND", message: `产品 ${requirement.product_id} 不存在` });
      else if (status === "FROZEN" && requirement.count > (had.get(requirement.product_id) ?? 0))
        deactivated.push({
          path,
          code: "NOT_ALLOWED",
          message: `产品 ${requirement.product_id} 已停用，只能保留或减少它的要求`,
        });
    }
  }
  if (missing.length > 0)
    return { code: "PRODUCT_NOT_FOUND", issues: missing, detail: missing.map((i) => i.message).join("；") };
  if (deactivated.length > 0)
    return { code: "PRODUCT_FROZEN", issues: deactivated, detail: deactivated.map((i) => i.message).join("；") };

  const cellCount = slots.reduce((sum, slot) => sum + slot.requirements.reduce((n, r) => n + r.count, 0), 0);
  if (slots.length > limits.slots || cellCount > limits.cells)
    return {
      code: "ALBUM_LIMIT_EXCEEDED",
      issues: [],
      detail: `${slots.length} 个册位、${cellCount} 格（上限 ${limits.slots} 个册位、${limits.cells} 格）`,
    };
  return null;
}

/** What writing a structure does: slots in their new order, cells kept (ordinals rewritten), added and removed. */
export interface StructurePlan {
  /** Every slot after the change, `position` = its index. */
  readonly slots: readonly {
    readonly id: string;
    readonly name: string;
    readonly position: number;
    readonly isNew: boolean;
    readonly spec?: Readonly<Record<string, unknown>> | null;
  }[];
  readonly removedSlotIds: readonly string[];
  /** Kept slots whose set of products changed (a slot's spec belongs to its products, ADR-0042 §10). */
  readonly productChangedSlotIds: readonly string[];
  /** Kept cells whose ordinal changes. */
  readonly renumbered: readonly { readonly id: string; readonly ordinal: number }[];
  readonly added: readonly Omit<CellState, "item_id">[];
  /** Removed cells in the album's current order (their items leave the album). */
  readonly removed: readonly CellState[];
}

const byOrdinal = (a: CellState, b: CellState) => a.ordinal - b.ordinal || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Reconciles a checked structure with the current one (ADR-0026 §2): a slot with `id` keeps its id, cells and items;
 * when a product's requirement shrinks, its empty cells go first, then filled cells from the end; when it grows, new
 * cells are appended; a slot without `id` is new with new cells; absent slots go with their cells. The same function
 * answers the `validate_only` preview (`removed`) and the real request.
 */
export function reconcileStructure(
  slots: readonly SlotInput[],
  current: { readonly slots: readonly SlotState[]; readonly cells: readonly CellState[] },
  newId: () => string,
): StructurePlan {
  const kept = new Set(slots.flatMap((s) => (s.id === undefined ? [] : [s.id])));
  const planned: StructurePlan["slots"][number][] = [];
  const renumbered: { id: string; ordinal: number }[] = [];
  const added: Omit<CellState, "item_id">[] = [];
  const removedIds = new Set<string>();
  const productChanged: string[] = [];

  for (const [position, slot] of slots.entries()) {
    const id = slot.id ?? newId();
    planned.push({
      id,
      name: slot.name,
      position,
      isNew: slot.id === undefined,
      ...(slot.spec === undefined ? {} : { spec: slot.spec }),
    });
    const cells = current.cells.filter((c) => c.slot_id === id);
    const wanted = new Map(slot.requirements.map((r) => [r.product_id, r.count]));
    if (slot.id !== undefined) {
      const had = new Set(cells.map((c) => c.product_id));
      if (had.size !== wanted.size || [...wanted.keys()].some((p) => !had.has(p))) productChanged.push(id);
    }
    for (const product of new Set(cells.map((c) => c.product_id)))
      if (!wanted.has(product)) for (const c of cells) if (c.product_id === product) removedIds.add(c.id);
    for (const [product, count] of wanted) {
      const group = cells.filter((c) => c.product_id === product).sort(byOrdinal);
      let excess = group.length - count;
      const dropped = new Set<string>();
      // Empty cells first (from the end), then filled cells from the end.
      for (const pass of [(c: CellState) => c.item_id === null, (c: CellState) => c.item_id !== null])
        for (let i = group.length - 1; i >= 0 && excess > 0; i -= 1) {
          const cell = group[i] as CellState;
          if (!dropped.has(cell.id) && pass(cell)) {
            dropped.add(cell.id);
            excess -= 1;
          }
        }
      const survivors = group.filter((c) => !dropped.has(c.id));
      for (const c of dropped) removedIds.add(c);
      for (const [ordinal, cell] of survivors.entries())
        if (cell.ordinal !== ordinal) renumbered.push({ id: cell.id, ordinal });
      for (let ordinal = survivors.length; ordinal < count; ordinal += 1)
        added.push({ id: newId(), slot_id: id, product_id: product, ordinal });
    }
  }
  const removedSlotIds = current.slots.filter((s) => !kept.has(s.id)).map((s) => s.id);
  for (const c of current.cells) if (removedSlotIds.includes(c.slot_id)) removedIds.add(c.id);
  return {
    slots: planned,
    removedSlotIds,
    productChangedSlotIds: productChanged,
    renumbered,
    added,
    removed: orderCells(current.slots, current.cells).filter((c) => removedIds.has(c.id)),
  };
}

/** Cells in album order: (slot position, product id, ordinal), ids breaking ties (ADR-0026 §1). */
export function orderCells<C extends CellState>(slots: readonly SlotState[], cells: readonly C[]): C[] {
  const position = new Map(slots.map((s) => [s.id, s.position]));
  return [...cells].sort(
    (a, b) =>
      (position.get(a.slot_id) ?? 0) - (position.get(b.slot_id) ?? 0) ||
      (a.slot_id < b.slot_id ? -1 : a.slot_id > b.slot_id ? 1 : 0) ||
      (a.product_id < b.product_id ? -1 : a.product_id > b.product_id ? 1 : 0) ||
      byOrdinal(a, b),
  );
}

/** A new album's cells: each requirement expanded into `count` empty cells. */
export function expandStructure(
  slots: readonly SlotInput[],
  newId: () => string,
): {
  slots: { id: string; name: string; position: number; spec?: Readonly<Record<string, unknown>> | null }[];
  cells: Omit<CellState, "item_id">[];
} {
  const planned = slots.map((slot, position) => ({
    id: newId(),
    name: slot.name,
    position,
    ...(slot.spec === undefined ? {} : { spec: slot.spec }),
  }));
  const cells = slots.flatMap((slot, s) =>
    [...slot.requirements]
      .sort((a, b) => (a.product_id < b.product_id ? -1 : a.product_id > b.product_id ? 1 : 0))
      .flatMap((r) =>
        Array.from({ length: r.count }, (_, ordinal) => ({
          id: newId(),
          slot_id: (planned[s] as { id: string }).id,
          product_id: r.product_id,
          ordinal,
        })),
      ),
  );
  return { slots: planned, cells };
}
