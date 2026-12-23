// A14, the allocation object-action Job (ADR-0026 §3). Admission: the endpoint's precheck (album, `If-Match`, state),
// then the type's hook resolves the one allocator from the album's structure (default rule when none is given) and
// freezes it with the revision into the basis. Execution: one `REPEATABLE READ READ ONLY` transaction reads the
// revision, the cells and the candidates (matched before limited, per selector its first T); then the allocators run
// outside it — the chosen one on the targets it covers, the platform's `recommended_first` on the other targets — and
// their answers are checked, merged and normalised into the plan, which is the Job's result.
import type { CandidateSelection } from "@erp4/mod-items";
import { AppError, checkIfMatch, type Database, type Tx } from "@erp4/platform";
import {
  type AllocationCandidate,
  type AllocationInput,
  type AllocatorDeclaration,
  type AttributeValues,
  allocationSelectors,
  type CandidateSelector,
  type Condition,
  type GameDeclaration,
} from "@erp4/sdk";
import type { AllocationResult } from "../contract/schemas.ts";
import {
  ALLOCATION_READ_MAX,
  type AllocationModeValue,
  type Assignment,
  type CandidateValue,
  duplicatesAfter,
  type GroupedCell,
  isEligible,
  matchNameOf,
  namedKey,
  normalizePlan,
  outputProblems,
  type PlanCell,
  readVolume,
  recommendedFirstGrouped,
} from "../domain/allocation.ts";
import { allocateRefusal } from "../domain/rules.ts";
import { orderCells } from "../domain/structure.ts";
import { type AlbumsDeps, albumEtag, notFound, productStatusOf, refusalError, requireGame } from "./deps.ts";
import { allocatorOf, covers, defaultAllocator, recommendedFirstAllocator as platformAllocator } from "./operators.ts";
import type { SlotRecord } from "./ports.ts";
import { slotConditions, unmetCells } from "./spec.ts";

export const ALLOCATE_JOB_TYPE = "albums.allocate";

export interface AllocationParams {
  readonly album_id: string;
  readonly allocator?: string | undefined;
  readonly mode: AllocationModeValue;
  /**
   * For products that declare a slot attribute: whether a cell no item is named for takes any candidate that meets the
   * conditions. Absent: off for those products (products without a slot attribute always fill, ADR-0042 §9).
   */
  readonly fill_unmatched?: boolean | undefined;
}

/** What admission freezes (ADR-0026 §3): the one allocator and the revision the request saw. */
export interface AllocationBasis {
  readonly allocator: string;
  readonly album_revision: number;
}

type AllocationDeps = Pick<AlbumsDeps, "store" | "items" | "games" | "registry">;

/**
 * The endpoint's precheck (ADR-0014 §3), after the idempotency replay: the album of the game (404), not deleted, the
 * head's `If-Match` (optional for `validate_only`), a draft with cells. The row is held FOR SHARE so the admission hook
 * freezes the revision `If-Match` was checked against.
 */
export async function allocationPrecheck(
  tx: Tx,
  deps: AllocationDeps,
  gameId: string,
  albumId: string,
  input: { readonly ifMatch: string | undefined; readonly validateOnly: boolean },
): Promise<void> {
  const album = await deps.store.lock(tx, gameId, albumId, "SHARE");
  if (album === undefined) throw notFound(albumId);
  if (album.deleted_at !== null) throw new AppError("ALBUM_DELETED");
  checkIfMatch(input.ifMatch, albumEtag(album), input.validateOnly ? { optional: true } : {});
  const cells = await deps.store.cells(tx, album.id);
  const refusal = allocateRefusal({ state: album.state, deleted: false }, cells.length);
  if (refusal !== null) throw refusalError(refusal);
}

/** The admission hook: resolves the allocator from the structure (products asked for, not the filling). */
export async function admitAllocation(
  tx: Tx,
  deps: AllocationDeps,
  gameId: string,
  params: AllocationParams,
): Promise<AllocationBasis> {
  const game = requireGame(deps, gameId);
  const album = await deps.store.find(tx, gameId, params.album_id);
  if (album === undefined) throw notFound(params.album_id);
  const status = await productStatusOf(tx, deps, gameId);
  const products = (await deps.store.cells(tx, album.id))
    .map((c) => c.product_id)
    .filter((p) => status(p) === "ACTIVE");
  const allocator =
    params.allocator === undefined ? defaultAllocator(game, products) : allocatorOf(game, params.allocator);
  return { allocator: allocator.id, album_revision: album.revision };
}

/** What one selector of the platform's pass reads: the items named for a slot name, or the group's any candidates. */
type SelectorTag = { readonly kind: "named"; readonly key: string } | { readonly kind: "fill"; readonly key: string };

/** One allocator's share of the targets. */
interface Pass {
  readonly allocator: AllocatorDeclaration;
  readonly targets: ReadonlySet<string>;
  readonly selectors: readonly (CandidateSelector & { readonly distinct_source_role?: string })[];
  readonly slotReads?: ReadonlyMap<string, number>;
  /** The platform's pass only: the targets with their groups and what each selector reads. */
  readonly grouped?: { readonly cells: readonly GroupedCell[]; readonly tags: readonly SelectorTag[] };
}

interface Snapshot {
  readonly revision: number;
  readonly cells: readonly PlanCell[];
  readonly slots: readonly SlotRecord[];
  readonly slotOf: ReadonlyMap<string, string>;
  /** The conditions each slot's spec means (empty for a slot without one). */
  readonly conditionsOf: ReadonlyMap<string, readonly Condition[]>;
  readonly deactivatedEmpty: ReadonlySet<string>;
  readonly passes: readonly Pass[];
  /** Per pass, the candidates its selectors read (each item once). */
  readonly candidates: readonly (readonly AllocationCandidate[])[];
  /** Per pass, per selector, the candidates it read (the platform's pass tells named from group candidates by them). */
  readonly lists: readonly (readonly (readonly AllocationCandidate[])[])[];
}

/**
 * The platform's reads (ADR-0042 §9): cells of one product with the same slot conditions form a group. A product that
 * declares a slot attribute reads, per group and slot name, the items named for it (as many as cells want that name),
 * and, when asked, the group's best candidates (as many as the group has targets) for the second round; a product
 * without one reads only the group's best candidates, which is how every product was read before.
 */
function groupedReads(
  game: GameDeclaration,
  cells: readonly (PlanCell & { readonly match_name: string; readonly conditions: readonly Condition[] })[],
  targets: ReadonlySet<string>,
  fillUnmatched: boolean | undefined,
) {
  const grouped: GroupedCell[] = [];
  const named = new Map<string, { product: string; match: readonly Condition[]; key: string; limit: number }>();
  const fill = new Map<string, { product: string; match: readonly Condition[]; limit: number }>();
  for (const cell of cells) {
    const attribute = game.products.find((p) => p.id === cell.product_id)?.slot_attribute;
    const group = `${cell.product_id}\n${JSON.stringify(cell.conditions)}`;
    const nameKey = attribute === undefined ? null : cell.match_name;
    const fills = attribute === undefined || fillUnmatched === true;
    grouped.push({ ...cell, target: targets.has(cell.cell_id), group, name_key: nameKey, fill: fills });
    if (!targets.has(cell.cell_id)) continue;
    if (attribute !== undefined && nameKey !== null) {
      const key = namedKey(group, nameKey);
      const entry = named.get(key) ?? {
        product: cell.product_id,
        match: [...cell.conditions, { attribute, op: "EQ" as const, value: nameKey }],
        key,
        limit: 0,
      };
      named.set(key, { ...entry, limit: entry.limit + 1 });
    }
    if (fills) {
      const entry = fill.get(group) ?? { product: cell.product_id, match: cell.conditions, limit: 0 };
      fill.set(group, { ...entry, limit: entry.limit + 1 });
    }
  }
  const selectors: CandidateSelector[] = [];
  const tags: SelectorTag[] = [];
  for (const entry of named.values()) {
    selectors.push({ product: entry.product, match: entry.match, limit: entry.limit });
    tags.push({ kind: "named", key: entry.key });
  }
  for (const [group, entry] of fill) {
    selectors.push({ product: entry.product, match: entry.match, limit: entry.limit });
    tags.push({ kind: "fill", key: group });
  }
  return { cells: grouped, selectors, tags };
}

function inputSlots(
  snapshot: Pick<Snapshot, "slots" | "cells" | "slotOf" | "conditionsOf">,
  targets: ReadonlySet<string>,
) {
  return snapshot.slots.map((slot) => ({
    slot_id: slot.id,
    name: slot.name,
    conditions: snapshot.conditionsOf.get(slot.id) ?? [],
    cells: snapshot.cells
      .filter((c) => snapshot.slotOf.get(c.cell_id) === slot.id)
      .map((c) => ({ cell_id: c.cell_id, product: c.product_id, item_id: c.item_id, target: targets.has(c.cell_id) })),
  }));
}

/** The consistent read: revision, cells, targets per allocator and their candidates; refusals of the state. */
async function readSnapshot(
  tx: Tx,
  deps: AllocationDeps,
  gameId: string,
  params: AllocationParams,
  basis: AllocationBasis,
): Promise<Snapshot> {
  await deps.store.snapshot(tx);
  const game = requireGame(deps, gameId);
  const album = await deps.store.find(tx, gameId, params.album_id);
  if (album === undefined || album.deleted_at !== null) throw new AppError("ALBUM_DELETED");
  if (album.state !== "DRAFT") throw new AppError("ALBUM_PUBLISHED");
  const slots = await deps.store.slots(tx, album.id);
  const ordered = orderCells(slots, await deps.store.cells(tx, album.id));
  const cells = ordered.map((c) => ({ cell_id: c.id, product_id: c.product_id, item_id: c.item_id }));
  const slotOf = new Map(ordered.map((c) => [c.id, c.slot_id]));
  const productOfSlot = new Map<string, string>();
  for (const c of ordered) if (!productOfSlot.has(c.slot_id)) productOfSlot.set(c.slot_id, c.product_id);
  const conditionsOf = new Map(
    slots.map((s) => [
      s.id,
      // The contract's condition values and the SDK's describe the same shape (ADR-0023 §3).
      slotConditions(game, productOfSlot.get(s.id), s.spec) as readonly Condition[],
    ]),
  );
  const status = await productStatusOf(tx, deps, gameId);
  const active = (productId: string) => status(productId) === "ACTIVE";
  const eligible = cells.filter((c) => isEligible(c, params.mode, active));
  const chosen = allocatorOf(game, basis.allocator);
  const shares =
    chosen === platformAllocator
      ? [{ allocator: chosen, cells: eligible }]
      : [
          { allocator: chosen, cells: eligible.filter((c) => covers(chosen, c.product_id)) },
          { allocator: platformAllocator, cells: eligible.filter((c) => !covers(chosen, c.product_id)) },
        ];
  const view = { slots, cells, slotOf, conditionsOf };
  const matchNameOfSlot = new Map(slots.map((s) => [s.id, matchNameOf(s)]));
  const passes = shares
    .filter((share) => share.cells.length > 0)
    .map((share): Pass => {
      const targets = new Set(share.cells.map((c) => c.cell_id));
      if (share.allocator === platformAllocator) {
        const reads = groupedReads(
          game,
          cells.map((c) => {
            const slotId = slotOf.get(c.cell_id) as string;
            return {
              ...c,
              match_name: matchNameOfSlot.get(slotId) as string,
              conditions: conditionsOf.get(slotId) ?? [],
            };
          }),
          targets,
          params.fill_unmatched,
        );
        return {
          allocator: share.allocator,
          targets,
          selectors: reads.selectors,
          grouped: { cells: reads.cells, tags: reads.tags },
        };
      }
      const source = share.allocator.distinct_source;
      if (source !== undefined) {
        const reads = new Map<string, number>();
        const unique = new Map<string, number>();
        const selectors: (CandidateSelector & { distinct_source_role: string })[] = [];
        for (const slot of inputSlots(view, targets)) {
          if (!slot.cells.some((c) => c.target)) continue;
          const conditions = slot.conditions;
          const key = JSON.stringify(conditions);
          let index = unique.get(key);
          if (index === undefined) {
            index = selectors.length;
            unique.set(key, index);
            selectors.push({
              product: source.product,
              distinct_source_role: source.role,
              match: conditions,
              limit: targets.size,
            });
          }
          reads.set(slot.slot_id, index);
        }
        return { allocator: share.allocator, targets, selectors, slotReads: reads };
      }
      return {
        allocator: share.allocator,
        targets,
        selectors: allocationSelectors(share.allocator, { mode: params.mode, slots: inputSlots(view, targets) }),
      };
    });
  const volume = readVolume(passes.flatMap((p) => p.selectors));
  if (volume > ALLOCATION_READ_MAX)
    throw new AppError("ALLOCATION_TOO_LARGE", { detail: `需要读 ${volume} 件候选，上限 ${ALLOCATION_READ_MAX}` });
  const exclude = params.mode === "EMPTY_ONLY" ? await deps.store.itemIds(tx, album.id) : [];
  const read = await deps.items.selectCandidates(
    tx,
    gameId,
    passes.flatMap((p) =>
      p.selectors.map((s) => ({
        product_id: s.product,
        ...(s.distinct_source_role === undefined ? {} : { distinct_source_role: s.distinct_source_role }),
        ...(p.allocator.distinct_source?.latest_by_content?.some((key) => s.match.some((c) => c.attribute === key))
          ? { latest_by_content: p.allocator.distinct_source.latest_by_content }
          : {}),
        ...(s.grade === undefined ? {} : { grade: s.grade }),
        // The SDK's condition type and the items contract's describe the same shape (ADR-0023 §3).
        conditions: s.match.map((c) => ({ ...c }) as CandidateSelection["conditions"][number]),
        limit: s.limit,
      })),
    ),
    exclude,
  );
  let next = 0;
  const lists = passes.map((pass) => {
    const own = read.slice(next, next + pass.selectors.length);
    next += pass.selectors.length;
    return own.map((facts) =>
      facts.map(
        (f): AllocationCandidate => ({
          item_id: f.id,
          ...(f.source_item_id === undefined ? {} : { source_item_id: f.source_item_id }),
          product: f.product_id,
          attributes: f.attributes as AttributeValues,
          grade: f.grade,
          recommended: f.recommended,
          created_at: f.created_at.toISOString(),
        }),
      ),
    );
  });
  const candidates = lists.map((perSelector) => [...new Map(perSelector.flat().map((c) => [c.item_id, c])).values()]);
  const deactivatedEmpty = new Set(
    cells.filter((c) => !active(c.product_id) && c.item_id === null).map((c) => c.cell_id),
  );
  return { revision: album.revision, cells, slots, slotOf, conditionsOf, deactivatedEmpty, passes, candidates, lists };
}

function invalid(allocatorId: string, problems: readonly string[]): AppError {
  const shown = problems.slice(0, 5).join("；");
  const more = problems.length > 5 ? `（另有 ${problems.length - 5} 处）` : "";
  return new AppError("ALLOCATION_RESULT_INVALID", { detail: `${allocatorId}：${shown}${more}` });
}

/** The execution: snapshot, allocators, checks, normalisation; the plan is the Job's result. */
export async function runAllocation(
  deps: AllocationDeps & { readonly database: Pick<Database, "transaction"> },
  gameId: string,
  params: AllocationParams,
  basis: AllocationBasis,
): Promise<AllocationResult> {
  const snapshot = await deps.database.transaction((tx) => readSnapshot(tx, deps, gameId, params, basis));
  const assignments: Assignment[] = [];
  for (const [index, pass] of snapshot.passes.entries()) {
    const candidates = snapshot.candidates[index] ?? [];
    if (pass.grouped !== undefined) {
      // The platform's allocator reads and judges by groups, so its picks meet their conditions by construction.
      const named = new Map<string, readonly CandidateValue[]>();
      const filled = new Map<string, readonly CandidateValue[]>();
      for (const [i, tag] of pass.grouped.tags.entries())
        (tag.kind === "named" ? named : filled).set(tag.key, snapshot.lists[index]?.[i] ?? []);
      assignments.push(...recommendedFirstGrouped(pass.grouped.cells, named, filled));
      continue;
    }
    const input: AllocationInput = {
      mode: params.mode,
      slots: inputSlots(snapshot, pass.targets).map((slot) => {
        const read = pass.slotReads?.get(slot.slot_id);
        return read === undefined
          ? slot
          : { ...slot, candidate_ids: (snapshot.lists[index]?.[read] ?? []).map((c) => c.item_id) };
      }),
      candidates,
    };
    const output = pass.allocator.allocate(input);
    const problems = outputProblems(
      snapshot.cells,
      pass.targets,
      new Map(candidates.map((c) => [c.item_id, c.product])),
      output.assignments,
    );
    if (problems.length > 0) throw invalid(pass.allocator.id, problems);
    const unmet = await deps.database.transaction((tx) =>
      unmetCells(
        tx,
        deps,
        gameId,
        snapshot.slots,
        output.assignments.flatMap((a) => {
          const cell = snapshot.cells.find((c) => c.cell_id === a.cell_id);
          return a.item_id === null || cell === undefined
            ? []
            : [
                {
                  cell_id: a.cell_id,
                  slot_id: snapshot.slotOf.get(a.cell_id) as string,
                  product_id: cell.product_id,
                  item_id: a.item_id,
                },
              ];
        }),
      ),
    );
    if (unmet.size > 0)
      throw invalid(
        pass.allocator.id,
        [...unmet].map((cell) => `格 ${cell} 的件不满足册位的条件`),
      );
    assignments.push(...output.assignments);
  }
  const entries = normalizePlan(snapshot.cells, params.mode, assignments, snapshot.deactivatedEmpty);
  const duplicated = duplicatesAfter(snapshot.cells, entries);
  if (duplicated.length > 0)
    throw invalid(
      basis.allocator,
      duplicated.map((item) => `件 ${item} 应用后在册里出现两次`),
    );
  return { album_revision: snapshot.revision, mode: params.mode, allocator: basis.allocator, assignments: entries };
}
