// A16 (ADR-0026 §3): applies an allocation plan (the result of this album's allocation Job) whole or not at all;
// `validate_only` runs the same checks and writes nothing. The Job must be this album's allocation (else 422
// ALLOCATION_PLAN_INVALID) and have succeeded (else 409 ALLOCATION_PLAN_NOT_READY). Lock order (ADR-0026 §2): the
// planned items (`items.lockAlive`, FOR SHARE, by id) → the album row FOR UPDATE (404, ALBUM_DELETED, `If-Match`) →
// draft only → every cell read under the row lock. The revision must still be the plan's and every entry must still
// fit (judgePlan); any conflict voids the plan: 409 ALLOCATION_PLAN_STALE with `conflicts[]`. Writing defers the
// unique constraint and checks it in a savepoint, so swaps pass and a duplicate is a 409, never a 500. Revision +1.

import { AppError, type Tx } from "@erp4/platform";
import { AllocationResult } from "../../contract/schemas.ts";
import { duplicateConflicts, judgePlan, writingEntries } from "../../domain/plan.ts";
import { editRefusal } from "../../domain/rules.ts";
import { ALLOCATE_JOB_TYPE } from "../allocation.ts";
import {
  type AlbumsDeps,
  albumRef,
  auditHead,
  lockForWrite,
  notFound,
  productStatusOf,
  refusalError,
  requireGame,
} from "../deps.ts";
import type { AlbumRecord } from "../ports.ts";
import { unmetCells } from "../spec.ts";

export interface PlanApplicationInput {
  readonly ifMatch: string | undefined;
  readonly validateOnly: boolean;
  readonly jobId: string;
}

export type PlanApplicationOutcome = { readonly kind: "CHECKED" } | { readonly kind: "WRITTEN"; album: AlbumRecord };

export async function applyPlan(
  tx: Tx,
  deps: AlbumsDeps,
  gameId: string,
  albumId: string,
  input: PlanApplicationInput,
): Promise<PlanApplicationOutcome> {
  requireGame(deps, gameId);
  if ((await deps.store.find(tx, gameId, albumId)) === undefined) throw notFound(albumId);
  const job = await deps.jobs.readJob(tx, input.jobId);
  if (
    job === undefined ||
    job.game_id !== gameId ||
    job.type !== ALLOCATE_JOB_TYPE ||
    job.target?.kind !== "ALBUM" ||
    job.target.id !== albumId
  )
    throw new AppError("ALLOCATION_PLAN_INVALID", { detail: input.jobId });
  if (job.state !== "SUCCEEDED") throw new AppError("ALLOCATION_PLAN_NOT_READY", { detail: `Job 为 ${job.state}` });
  const plan = AllocationResult.parse(job.result);
  const writing = writingEntries(plan.assignments);
  const placing = [...new Set(writing.flatMap((e) => (e.item_id === null ? [] : [e.item_id])))];
  const alive = new Map((await deps.items.lockAlive(tx, gameId, placing)).map((i) => [i.id, i.product_id]));
  await deps.items.requireApproved(tx, gameId, placing);

  const album = await lockForWrite(tx, deps, gameId, albumId, input.ifMatch, { optional: input.validateOnly });
  const refusal = editRefusal({ state: album.state, deleted: false });
  if (refusal !== null) throw refusalError(refusal);
  const cells = await deps.store.cells(tx, album.id);
  const status = await productStatusOf(tx, deps, gameId);
  const cellOf = new Map(cells.map((c) => [c.id, c]));
  const placedCells = writing.flatMap((e) => {
    const cell = cellOf.get(e.cell_id);
    return cell === undefined || e.item_id === null || alive.get(e.item_id) !== cell.product_id
      ? []
      : [{ cell_id: e.cell_id, slot_id: cell.slot_id, product_id: cell.product_id, item_id: e.item_id }];
  });
  const conflicts = judgePlan(plan.assignments, {
    cells,
    alive,
    active: (productId) => status(productId) === "ACTIVE",
    specUnmet: await unmetCells(tx, deps, gameId, await deps.store.slots(tx, album.id), placedCells),
  });
  const changed = album.revision !== plan.album_revision;
  if (changed || conflicts.length > 0)
    throw new AppError("ALLOCATION_PLAN_STALE", {
      ...(changed ? { detail: `方案按修订号 ${plan.album_revision} 计算，册现在是 ${album.revision}` } : {}),
      extensions: { conflicts },
    });
  if (input.validateOnly) return { kind: "CHECKED" };

  await deps.store.deferItemUniqueness(tx);
  await deps.store.setItems(
    tx,
    writing.map((e) => ({ cell_id: e.cell_id, item_id: e.item_id })),
  );
  const duplicated = await deps.store.duplicatedItems(tx, album.id);
  if (duplicated.size > 0)
    throw new AppError("ALLOCATION_PLAN_STALE", {
      detail: "件已在本册方案未涉及的格里",
      extensions: { conflicts: duplicateConflicts(writing, new Map(cells.map((c) => [c.id, c])), duplicated) },
    });
  const applied = await deps.store.update(tx, album.id, {});
  await deps.audit.record(tx, {
    object: albumRef(applied),
    action: "ALBUM_APPLY_PLAN",
    before: { ...auditHead(album), cells: writing.map((e) => ({ cell_id: e.cell_id, item_id: e.from_item_id })) },
    after: {
      ...auditHead(applied),
      job_id: job.id,
      cells: writing.map((e) => ({ cell_id: e.cell_id, item_id: e.item_id })),
    },
  });
  return { kind: "WRITTEN", album: applied };
}
