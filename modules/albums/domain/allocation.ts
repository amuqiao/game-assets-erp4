// Automatic allocation (ADR-0026 §3): which cells are targets, the platform's `recommended_first`, the check of an
// allocator's output, and the normalisation that turns the checked assignments into the plan (the Job's result). Pure:
// the use case reads the snapshot, runs the allocators and hands their answers here.

export type AllocationModeValue = "EMPTY_ONLY" | "ALL";

/** A cell in album order, as the plan sees it. */
export interface PlanCell {
  readonly cell_id: string;
  readonly product_id: string;
  readonly item_id: string | null;
}

export interface EmptyReasonValue {
  readonly code: string;
  readonly message: string;
}

/** One answer of an allocator for one target cell. */
export interface Assignment {
  readonly cell_id: string;
  readonly item_id: string | null;
  readonly empty_reason: EmptyReasonValue | null;
}

/** One entry of the plan: `from_item_id` is what the cell held when the plan was computed, `item_id` its final value. */
export interface PlanEntry {
  readonly cell_id: string;
  readonly from_item_id: string | null;
  readonly item_id: string | null;
  readonly empty_reason: EmptyReasonValue | null;
}

/** A candidate as allocators see it (the SDK's `AllocationCandidate`). */
export interface CandidateValue {
  readonly item_id: string;
  readonly product: string;
  readonly recommended: boolean;
  /** RFC 3339 UTC. */
  readonly created_at: string;
}

/** Upper bound of the candidates one allocation reads: selectors × T (ADR-0026 §3, configurable here). */
export const ALLOCATION_READ_MAX = 5000;

/** The id of the platform's allocator (ADR-0026 §3): recommended first, then newest, over every product. */
export const RECOMMENDED_FIRST = "recommended_first";

export const NO_CANDIDATE = "NO_CANDIDATE";
export const PRODUCT_FROZEN = "PRODUCT_FROZEN";

/**
 * Whether the allocation may fill a cell (ADR-0026 §3): its product is still declared and, under `EMPTY_ONLY`, it is
 * empty. Which allocator fills it (the chosen one or the platform for products it does not cover) is decided after.
 */
export function isEligible(cell: PlanCell, mode: AllocationModeValue, active: (productId: string) => boolean): boolean {
  return active(cell.product_id) && (mode === "ALL" || cell.item_id === null);
}

/** Recommended first, then newest, then id descending (the order `items` reads candidates in). */
export function bestFirst(a: CandidateValue, b: CandidateValue): number {
  return (
    Number(b.recommended) - Number(a.recommended) ||
    (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0) ||
    (a.item_id < b.item_id ? 1 : a.item_id > b.item_id ? -1 : 0)
  );
}

/**
 * `recommended_first`: each target, in album order, takes the best unused candidate of its product; items held by
 * cells that are not targets are never used. Without one the target stays empty with NO_CANDIDATE.
 */
export function recommendedFirst(
  cells: readonly (PlanCell & { readonly target: boolean })[],
  candidates: readonly CandidateValue[],
): Assignment[] {
  const used = new Set(cells.filter((c) => !c.target && c.item_id !== null).map((c) => c.item_id as string));
  const pool = [...candidates].sort(bestFirst);
  const assignments: Assignment[] = [];
  for (const cell of cells) {
    if (!cell.target) continue;
    const pick = pool.find((c) => c.product === cell.product_id && !used.has(c.item_id));
    if (pick === undefined) {
      assignments.push({
        cell_id: cell.cell_id,
        item_id: null,
        empty_reason: { code: NO_CANDIDATE, message: `没有可用的 ${cell.product_id} 候选件` },
      });
      continue;
    }
    used.add(pick.item_id);
    assignments.push({ cell_id: cell.cell_id, item_id: pick.item_id, empty_reason: null });
  }
  return assignments;
}

/** A target of the platform's grouped allocation (ADR-0042 §9): its group, the slot name it wants items named for. */
export interface GroupedCell extends PlanCell {
  readonly target: boolean;
  /** Cells of one product with the same slot conditions share a group (and a candidate read). */
  readonly group: string;
  /** The slot's match name when the product declares a slot attribute, else null. */
  readonly name_key: string | null;
  /** Whether a cell the named round did not fill takes any candidate of its group (the second round). */
  readonly fill: boolean;
}

/** The key of the candidates named `nameKey` within a group. */
export const namedKey = (group: string, nameKey: string): string => `${group}\n${nameKey}`;

/**
 * `recommended_first` with slot names and conditions (ADR-0042 §9). Round one: each target with a name, in album
 * order, takes the best unused candidate named for it (`named`, already matching the cell's conditions). Round two,
 * only for cells that allow it: a cell still empty takes the best unused candidate of its group (`filled`). Items held
 * by cells that are not targets are never used. A cell without a candidate stays empty with NO_CANDIDATE.
 */
export function recommendedFirstGrouped(
  cells: readonly GroupedCell[],
  named: ReadonlyMap<string, readonly CandidateValue[]>,
  filled: ReadonlyMap<string, readonly CandidateValue[]>,
): Assignment[] {
  const used = new Set(cells.filter((c) => !c.target && c.item_id !== null).map((c) => c.item_id as string));
  const targets = cells.filter((c) => c.target);
  const picked = new Map<string, string>();
  const take = (cell: GroupedCell, pool: readonly CandidateValue[] | undefined) => {
    const pick = [...(pool ?? [])].sort(bestFirst).find((c) => c.product === cell.product_id && !used.has(c.item_id));
    if (pick === undefined) return;
    used.add(pick.item_id);
    picked.set(cell.cell_id, pick.item_id);
  };
  for (const cell of targets) if (cell.name_key !== null) take(cell, named.get(namedKey(cell.group, cell.name_key)));
  for (const cell of targets) if (!picked.has(cell.cell_id) && cell.fill) take(cell, filled.get(cell.group));
  return targets.map((cell): Assignment => {
    const item = picked.get(cell.cell_id);
    if (item !== undefined) return { cell_id: cell.cell_id, item_id: item, empty_reason: null };
    const wanted =
      cell.name_key !== null && !cell.fill ? `叫「${cell.name_key}」的 ${cell.product_id}` : cell.product_id;
    return {
      cell_id: cell.cell_id,
      item_id: null,
      empty_reason: { code: NO_CANDIDATE, message: `没有可用的 ${wanted} 候选件` },
    };
  });
}

/**
 * Every way an allocator's answer breaks the contract (ADR-0026 §3, empty when it holds): exactly one assignment per
 * target cell — a cell that is not in the album or not a target, a cell answered twice or never, an item that is not
 * a candidate of the cell's product, an item given to two cells, `null` without a reason or an item with one.
 */
export function outputProblems(
  cells: readonly PlanCell[],
  targets: ReadonlySet<string>,
  candidates: ReadonlyMap<string, string>,
  assignments: readonly Assignment[],
): string[] {
  const problems: string[] = [];
  const byId = new Map(cells.map((c) => [c.cell_id, c]));
  const answered = new Set<string>();
  const items = new Set<string>();
  for (const a of assignments) {
    const cell = byId.get(a.cell_id);
    if (cell === undefined) problems.push(`格 ${a.cell_id} 不在册里`);
    else if (!targets.has(a.cell_id)) problems.push(`格 ${a.cell_id} 不是本次的目标格`);
    if (answered.has(a.cell_id)) problems.push(`格 ${a.cell_id} 出现了两次`);
    answered.add(a.cell_id);
    if (a.item_id === null) {
      if (a.empty_reason === null) problems.push(`格 ${a.cell_id} 留空却没有原因`);
      continue;
    }
    if (a.empty_reason !== null) problems.push(`格 ${a.cell_id} 有件却带了留空原因`);
    const product = candidates.get(a.item_id);
    if (product === undefined) problems.push(`件 ${a.item_id} 不在候选里`);
    else if (cell !== undefined && product !== cell.product_id)
      problems.push(`件 ${a.item_id} 是 ${product}，格 ${a.cell_id} 要 ${cell.product_id}`);
    if (items.has(a.item_id)) problems.push(`件 ${a.item_id} 分给了两格`);
    items.add(a.item_id);
  }
  for (const id of targets) if (!answered.has(id)) problems.push(`目标格 ${id} 没有结果`);
  return problems;
}

/**
 * The plan from checked assignments (ADR-0026 §3), in album order: keeping an item in its own cell is no change; under
 * `ALL` a target left empty keeps its item unless that item went to another cell (then it stays empty with the
 * reason); an empty target left empty stays in the plan to show why. `deactivatedEmpty` are the empty cells of
 * products the game no longer declares: never targets, listed with PRODUCT_FROZEN.
 */
export function normalizePlan(
  cells: readonly PlanCell[],
  mode: AllocationModeValue,
  assignments: readonly Assignment[],
  deactivatedEmpty: ReadonlySet<string>,
): PlanEntry[] {
  const answers = new Map(assignments.map((a) => [a.cell_id, a]));
  const moved = new Set(assignments.flatMap((a) => (a.item_id === null ? [] : [a.item_id])));
  const entries: PlanEntry[] = [];
  for (const cell of cells) {
    const from = cell.item_id;
    if (deactivatedEmpty.has(cell.cell_id)) {
      entries.push({
        cell_id: cell.cell_id,
        from_item_id: null,
        item_id: null,
        empty_reason: { code: PRODUCT_FROZEN, message: `产品 ${cell.product_id} 已冻结，这格不自动分配` },
      });
      continue;
    }
    const answer = answers.get(cell.cell_id);
    if (answer === undefined || (from !== null && answer.item_id === from)) continue;
    if (answer.item_id === null && mode === "ALL" && from !== null && !moved.has(from)) continue;
    entries.push({
      cell_id: cell.cell_id,
      from_item_id: from,
      item_id: answer.item_id,
      empty_reason: answer.item_id === null ? answer.empty_reason : null,
    });
  }
  return entries;
}

/** Items that sit in two cells of the album once the plan is applied (cells it does not list keep their item). */
export function duplicatesAfter(
  cells: readonly PlanCell[],
  entries: readonly Pick<PlanEntry, "cell_id" | "from_item_id" | "item_id">[],
): string[] {
  const planned = new Map(
    entries.filter((e) => e.from_item_id !== null || e.item_id !== null).map((e) => [e.cell_id, e.item_id]),
  );
  const seen = new Set<string>();
  const duplicated = new Set<string>();
  for (const cell of cells) {
    const item = planned.has(cell.cell_id) ? (planned.get(cell.cell_id) ?? null) : cell.item_id;
    if (item === null) continue;
    if (seen.has(item)) duplicated.add(item);
    seen.add(item);
  }
  return [...duplicated].sort();
}

/** Candidates the selectors would read in all (selectors × T); over `max` refuses instead of truncating. */
export function readVolume(selectors: readonly { readonly limit: number }[]): number {
  return selectors.reduce((sum, s) => sum + s.limit, 0);
}

/**
 * The name a slot's items are named for (ADR-0044 §7): `<target>.<part>` for a part (`car.body.doorL`), else `target`;
 * rotation variants of one target all take the target's items. ERP4 never parses a slot name for it.
 */
export function matchNameOf(slot: { readonly target: string; readonly part: string | null }): string {
  return slot.part === null ? slot.target : `${slot.target}.${slot.part}`;
}
