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
} from "@erp4/sdk";
import type { AllocationResult } from "../contract/schemas.ts";
import {
  ALLOCATION_READ_MAX,
  type AllocationModeValue,
  type Assignment,
  duplicatesAfter,
  isEligible,
  normalizePlan,
  outputProblems,
  type PlanCell,
  readVolume,
} from "../domain/allocation.ts";
import { allocateRefusal } from "../domain/rules.ts";
import { orderCells } from "../domain/structure.ts";
import { type AlbumsDeps, albumEtag, notFound, productStatusOf, refusalError, requireGame } from "./deps.ts";
import { allocatorOf, covers, defaultAllocator, recommendedFirstAllocator as platformAllocator } from "./operators.ts";
import type { SlotRecord } from "./ports.ts";

export const ALLOCATE_JOB_TYPE = "albums.allocate";

export interface AllocationParams {
  readonly album_id: string;
  readonly allocator?: string | undefined;
  readonly mode: AllocationModeValue;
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

/** One allocator's share of the targets. */
interface Pass {
  readonly allocator: AllocatorDeclaration;
  readonly targets: ReadonlySet<string>;
  readonly selectors: readonly CandidateSelector[];
}

interface Snapshot {
  readonly revision: number;
  readonly cells: readonly PlanCell[];
  readonly slots: readonly SlotRecord[];
  readonly slotOf: ReadonlyMap<string, string>;
  readonly deactivatedEmpty: ReadonlySet<string>;
  readonly passes: readonly Pass[];
  /** Per pass, the candidates its selectors read (each item once). */
  readonly candidates: readonly (readonly AllocationCandidate[])[];
}

/** Each target product's first T candidates (T = its targets): how the platform reads for `recommended_first`. */
function firstPerProduct(cells: readonly PlanCell[], targets: ReadonlySet<string>): CandidateSelector[] {
  const counts = new Map<string, number>();
  for (const c of cells) if (targets.has(c.cell_id)) counts.set(c.product_id, (counts.get(c.product_id) ?? 0) + 1);
  return [...counts].map(([product, limit]) => ({ product, match: [], limit }));
}

function inputSlots(snapshot: Pick<Snapshot, "slots" | "cells" | "slotOf">, targets: ReadonlySet<string>) {
  return snapshot.slots.map((slot) => ({
    slot_id: slot.id,
    name: slot.name,
    conditions: [],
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
  const view = { slots, cells, slotOf };
  const passes = shares
    .filter((share) => share.cells.length > 0)
    .map((share): Pass => {
      const targets = new Set(share.cells.map((c) => c.cell_id));
      const selectors =
        share.allocator === platformAllocator
          ? firstPerProduct(cells, targets)
          : allocationSelectors(share.allocator, { mode: params.mode, slots: inputSlots(view, targets) });
      return { allocator: share.allocator, targets, selectors };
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
        ...(s.grade === undefined ? {} : { grade: s.grade }),
        // The SDK's condition type and the items contract's describe the same shape (ADR-0023 §3).
        conditions: s.match.map((c) => ({ ...c }) as CandidateSelection["conditions"][number]),
        limit: s.limit,
      })),
    ),
    exclude,
  );
  let next = 0;
  const candidates = passes.map((pass) => {
    const byId = new Map<string, AllocationCandidate>();
    for (const facts of read.slice(next, next + pass.selectors.length).flat())
      byId.set(facts.id, {
        item_id: facts.id,
        product: facts.product_id,
        attributes: facts.attributes as AttributeValues,
        grade: facts.grade,
        recommended: facts.recommended,
        created_at: facts.created_at.toISOString(),
      });
    next += pass.selectors.length;
    return [...byId.values()];
  });
  const deactivatedEmpty = new Set(
    cells.filter((c) => !active(c.product_id) && c.item_id === null).map((c) => c.cell_id),
  );
  return { revision: album.revision, cells, slots, slotOf, deactivatedEmpty, passes, candidates };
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
  snapshot.passes.forEach((pass, index) => {
    const candidates = snapshot.candidates[index] ?? [];
    const input: AllocationInput = { mode: params.mode, slots: inputSlots(snapshot, pass.targets), candidates };
    const output = pass.allocator.allocate(input);
    const problems = outputProblems(
      snapshot.cells,
      pass.targets,
      new Map(candidates.map((c) => [c.item_id, c.product])),
      output.assignments,
    );
    if (problems.length > 0) throw invalid(pass.allocator.id, problems);
    assignments.push(...output.assignments);
  });
  const entries = normalizePlan(snapshot.cells, params.mode, assignments, snapshot.deactivatedEmpty);
  const duplicated = duplicatesAfter(snapshot.cells, entries);
  if (duplicated.length > 0)
    throw invalid(
      basis.allocator,
      duplicated.map((item) => `件 ${item} 应用后在册里出现两次`),
    );
  return { album_revision: snapshot.revision, mode: params.mode, allocator: basis.allocator, assignments: entries };
}
