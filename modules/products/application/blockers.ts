// What must be dealt with before a plan entry can be applied (ADR-0043 §5): unfinished Jobs that produce, use or hold the
// product's items, items of other products made from them (the holding chain; deleting only: any other entry keeps the
// items, and trashing a held non-compliant one is refused item by item, 409 ITEM_HAS_HOLDERS), and published albums with
// its cells.
// The admission refuses with them and the execution asks again, so a late change is refused too.

import type { PlanEntryView } from "@erp4/mod-games";
import { AppError, type ObjectRef, type Tx } from "@erp4/platform";
import type { ProductsDeps } from "./deps.ts";
import { requireGame } from "./deps.ts";
import { countEntry } from "./impact.ts";

const REFS_PER_QUERY = 500;
const JOBS_LISTED = 50;

const same = (a: ObjectRef, b: ObjectRef) => a.kind === b.kind && a.id === b.id;

/** The Job types of the game that make the product's items: its production types and the batches of them. */
export function producingTypes(
  deps: Pick<ProductsDeps, "registry">,
  gameId: string,
  productIds: readonly string[],
): string[] {
  const jobs = requireGame(deps, gameId).jobs;
  const production = jobs.filter((j) => j.kind === "PRODUCTION" && productIds.includes(j.product)).map((j) => j.type);
  const batches = jobs.filter((j) => j.kind === "BATCH" && production.includes(j.entry_type)).map((j) => j.type);
  return [...production, ...batches];
}

export async function blockersOf(
  tx: Tx,
  deps: Pick<ProductsDeps, "registry" | "items" | "albums" | "jobs" | "games">,
  gameId: string,
  entry: PlanEntryView,
): Promise<{ holders: ObjectRef[]; declarationOnly: boolean }> {
  const holders: ObjectRef[] = [];
  const add = (ref: ObjectRef) => {
    if (!holders.some((h) => same(h, ref))) holders.push(ref);
  };
  if (entry.kind === "DELETE")
    for (const ref of await deps.items.productBlockers(tx, gameId, entry.product_id)) add(ref);
  const published = await deps.albums.publishedHolders(tx, gameId, entry.product_id);
  // 只允许撤下库存中无人使用的枚举值。每次都重查含回收站的库存，不能凭历史计划的计数放行。
  const impactful = entry.changes.filter((c) => c.category !== "LOSSLESS");
  const declarationOnly =
    published.length > 0 &&
    entry.kind === "IMPACT" &&
    !entry.recheck &&
    entry.attribute_renames.length === 0 &&
    entry.renamed_to === null &&
    impactful.length > 0 &&
    impactful.every(
      (c) =>
        c.category === "IMPACT" &&
        /^attributes\.[^.]+\.enum_values$/.test(c.path) &&
        Array.isArray(c.before) &&
        Array.isArray(c.after),
    ) &&
    (await countEntry(tx, deps, gameId, entry)).noncompliant === 0;
  if (!declarationOnly) for (const ref of published) add(ref);

  const types = producingTypes(deps, gameId, [
    entry.product_id,
    ...(entry.renamed_to === null ? [] : [entry.renamed_to]),
  ]);
  if (types.length > 0) {
    const { items } = await deps.jobs.listJobs(tx, { game_id: gameId, types, states: ["QUEUED", "RUNNING"] }, [], {
      offset: 0,
      limit: JOBS_LISTED,
    });
    for (const job of items) add({ kind: "JOB", id: job.id, name: job.type });
  }

  // Jobs that bound the product's items as inputs (using them, or holding them for a later step).
  for (let after: string | null = null; ; ) {
    const batch = await deps.items.readLifecycleBatch(tx, gameId, entry.product_id, after);
    const ids = batch.rows.map((r) => r.id);
    for (let from = 0; from < ids.length; from += REFS_PER_QUERY)
      for (const h of await deps.jobs.inputHolders(tx, "ITEM", ids.slice(from, from + REFS_PER_QUERY)))
        add({ kind: "JOB", id: h.job_id, name: h.title });
    if (batch.next === null) break;
    after = batch.next;
  }
  return { holders, declarationOnly };
}

/** 409 PRODUCT_APPLY_BLOCKED listing the holders (`extensions.holders`, as ITEM_HAS_HOLDERS does). */
export async function requireUnblocked(
  tx: Tx,
  deps: Pick<ProductsDeps, "registry" | "items" | "albums" | "jobs" | "games">,
  gameId: string,
  entry: PlanEntryView,
): Promise<boolean> {
  const { holders, declarationOnly } = await blockersOf(tx, deps, gameId, entry);
  if (holders.length > 0)
    throw new AppError("PRODUCT_APPLY_BLOCKED", {
      detail: `还挂着：${holders.map((h) => h.name).join("、")}`,
      extensions: { holders },
    });
  return declarationOnly;
}
