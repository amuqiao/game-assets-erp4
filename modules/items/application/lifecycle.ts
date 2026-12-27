// The items side of the product lifecycle (ADR-0043): counting what a plan entry would touch, reading a product's items
// in pages, writing a judged batch (migrated or moved to the trash with a reason), deleting a product's items and
// following a rename into the ladders. The decision and the orchestration are the products module's.
import type { ObjectRef, Tx } from "@erp4/platform";
import type { AttributeCheckSpec, ProductDeclaration } from "@erp4/sdk";
import type {
  LifecycleBatch,
  LifecycleOutcome,
  LifecycleTargetInput,
  LifecycleWriteResult,
  ProductAudit,
} from "../contract/index.ts";
import type { Condition, GradeRules } from "../domain/conditions.ts";
import { digestOf } from "../domain/digest.ts";
import type { Catalog, ProductSpec } from "../domain/products.ts";
import { clearProductItems } from "./clear-items.ts";
import { itemRefOf, trashSnapshot } from "./delete-items.ts";
import type { ItemsDeps } from "./deps.ts";
import { heldError, holdersOf } from "./holders.ts";
import { frozenGrades } from "./ladders.ts";
import { type JudgeTarget, judgeRow, migratedAttributes } from "./lifecycle-judge.ts";
import type { LifecycleRow } from "./lifecycle-ports.ts";
import { regrade } from "./trash-items.ts";

export type LifecycleDeps = ItemsDeps;

const PAGE = 200;
const SAMPLES = 20;

/** What judging needs of a declaration: its attributes, media and sources, with the renames and the backfill. */
export function judgeTargetOf(input: LifecycleTargetInput): JudgeTarget {
  return {
    attributes: input.attributes,
    media: input.media,
    sources: input.sources,
    renames: input.renames,
    drops: input.drops,
    backfill: input.backfill,
  };
}

/** A declaration as judging target (the code's, as the plan reads it). */
export function targetOfDeclaration(
  product: ProductDeclaration,
  renames: LifecycleTargetInput["renames"],
  backfill: LifecycleTargetInput["backfill"],
  defaultMaxBytes: number,
): LifecycleTargetInput {
  const attributes: AttributeCheckSpec[] = product.attributes.map((a) => ({
    name: a.name,
    type: a.type,
    item_type: a.item_type ?? null,
    constraints: a.constraints ?? {},
    enum_values: a.enum_values?.map((e) => e.value) ?? null,
    required: a.required,
  }));
  return {
    attributes,
    media: {
      content: [...product.media.content],
      report: [...(product.media.report ?? [])],
      max_bytes: product.media.max_bytes ?? defaultMaxBytes,
    },
    sources: (product.sources ?? []).map((s) => ({ role: s.role, required: s.required, many: s.many ?? null })),
    renames,
    drops: [],
    backfill,
  };
}

async function countsOf(
  tx: Tx,
  deps: LifecycleDeps,
  ids: readonly string[],
): Promise<Map<string, Map<string, number>>> {
  const links = await deps.items.sourcesOf(tx, ids);
  const byItem = new Map<string, Map<string, number>>();
  for (const l of links) {
    const roles = byItem.get(l.item_id) ?? new Map<string, number>();
    roles.set(l.role, (roles.get(l.role) ?? 0) + 1);
    byItem.set(l.item_id, roles);
  }
  return byItem;
}

/** Items of the product (deleted ones too) and how many fail the target by attributes, media and sources alone. */
export async function auditProduct(
  tx: Tx,
  deps: LifecycleDeps,
  gameId: string,
  productId: string,
  input: LifecycleTargetInput | null,
): Promise<ProductAudit> {
  const target = input === null ? null : judgeTargetOf(input);
  let items = 0;
  let noncompliant = 0;
  const samples: ProductAudit["samples"][number][] = [];
  for (let after: string | null = null; ; ) {
    const rows: LifecycleRow[] = await deps.lifecycle.page(tx, gameId, productId, after, PAGE);
    if (rows.length === 0) break;
    items += rows.length;
    if (target !== null) {
      const counts = await countsOf(
        tx,
        deps,
        rows.map((r) => r.id),
      );
      for (const row of rows) {
        const attributes = migratedAttributes(target, row.attributes);
        const codes = judgeRow(target, row, attributes, counts.get(row.id) ?? new Map());
        if (codes.length === 0) continue;
        noncompliant += 1;
        if (samples.length < SAMPLES) samples.push({ item_id: row.id, codes });
      }
    }
    after = (rows.at(-1) as LifecycleRow).id;
    if (rows.length < PAGE) break;
  }
  return { items, noncompliant, samples };
}

/** The next page of the product's items with their source counts (no lock). */
export async function readBatch(
  tx: Tx,
  deps: LifecycleDeps,
  gameId: string,
  productId: string,
  after: string | null,
  limit: number = PAGE,
): Promise<LifecycleBatch> {
  const rows = await deps.lifecycle.page(tx, gameId, productId, after, limit);
  const counts = await countsOf(
    tx,
    deps,
    rows.map((r) => r.id),
  );
  return {
    rows: rows.map((r) => ({ ...r, source_counts: Object.fromEntries(counts.get(r.id) ?? []) })),
    next: rows.length < limit ? null : (rows.at(-1) as LifecycleRow).id,
  };
}

const sameJson = (a: unknown, b: unknown) => digestOf(a) === digestOf(b);

/**
 * Writes the outcomes of one judged batch: locked rows whose attributes are no longer what was judged come back in
 * `retry`; an item that fits is rewritten (new attribute names, new product id, backfill and measured values); one that
 * does not goes to the trash with its problem codes (a deleted one is only migrated). A held item (a derived item or a
 * Job still using it) refuses the whole batch: 409 ITEM_HAS_HOLDERS with the holders.
 */
export async function writeBatch(
  tx: Tx,
  deps: LifecycleDeps,
  gameId: string,
  request: {
    readonly product_id: string;
    readonly to_product_id: string;
    readonly outcomes: readonly LifecycleOutcome[];
  },
): Promise<LifecycleWriteResult> {
  const catalog = await deps.catalogs.load(tx, gameId);
  const locked = new Map(
    (
      await deps.lifecycle.lock(
        tx,
        gameId,
        request.outcomes.map((o) => o.id),
      )
    ).map((r) => [r.id, r]),
  );
  const result = { written: 0, trashed: 0, retry: [] as string[] };
  for (const outcome of request.outcomes) {
    const row = locked.get(outcome.id);
    if (row === undefined || !sameJson(row.attributes, outcome.before)) {
      result.retry.push(outcome.id);
      continue;
    }
    if (outcome.invalid !== null && !row.deleted) {
      const holders = (await holdersOf(tx, deps, catalog, [row.id])).get(row.id);
      if (holders !== undefined) throw heldError(holders);
      await deps.lifecycle.rewrite(tx, row.id, outcome.attributes, request.to_product_id);
      await deps.lifecycle.trash(tx, row.id, outcome.invalid.join(","));
      const [record] = await deps.trash.read(tx, gameId, [row.id]);
      if (record !== undefined)
        await deps.audit.record(tx, {
          object: itemRefOf(catalog, record),
          action: "ITEM_DELETE",
          before: { product_id: request.product_id },
          after: { ...trashSnapshot(record), reason: outcome.invalid },
        });
      result.trashed += 1;
    } else {
      await deps.lifecycle.rewrite(tx, row.id, outcome.attributes, request.to_product_id);
    }
    result.written += 1;
  }
  return result;
}

/** Items of other products made from this product's items: what must be dealt with before it can go. */
export async function productBlockers(
  tx: Tx,
  deps: LifecycleDeps,
  gameId: string,
  productId: string,
): Promise<ObjectRef[]> {
  const catalog = await deps.catalogs.load(tx, gameId);
  const downstream = await deps.lifecycle.downstream(tx, gameId, productId);
  return (
    await deps.trash.read(
      tx,
      gameId,
      downstream.map((d) => d.id),
    )
  ).map((r) => itemRefOf(catalog, r));
}

/**
 * Removes the product's items (deleted ones included, with their evidence pins and files nobody references), its
 * ladder row and tombstones. A holder outside the product refuses everything (409 ITEM_HAS_HOLDERS).
 */
export async function deleteProduct(
  tx: Tx,
  deps: LifecycleDeps,
  gameId: string,
  productId: string,
): Promise<{ deleted: number }> {
  const deleted = await clearProductItems(tx, deps, gameId, productId);
  await deps.lifecycle.dropLadder(tx, gameId, productId);
  return { deleted };
}

/** A path with `from` attribute renamed along the product chain: `lead.rarity` where `lead` is a source of the renamed product. */
function renamedPath(
  catalog: Catalog,
  start: ProductSpec,
  path: string,
  renamedProduct: string,
  renames: ReadonlyMap<string, string>,
  moved: { from: string; to: string } | null,
): string {
  const segments = path.split(".");
  let current: ProductSpec | undefined = start;
  for (const role of segments.slice(0, -1)) {
    const source: ProductSpec["sources"][number] | undefined = current?.sources.find((s) => s.role === role);
    current =
      source === undefined
        ? undefined
        : catalog.product(moved !== null && source.product === moved.from ? moved.to : source.product);
    if (current === undefined) return path;
  }
  const name = segments.at(-1) as string;
  if (current?.id !== renamedProduct || !renames.has(name)) return path;
  return [...segments.slice(0, -1), renames.get(name) as string].join(".");
}

/**
 * After a rename: the product's ladder row moves to the new id, and every runtime ladder of the game follows the renamed
 * attributes in its conditions (its own and source paths through the renamed product); the product is regraded.
 */
export async function followRename(
  tx: Tx,
  deps: LifecycleDeps,
  gameId: string,
  rename: {
    readonly from: string;
    readonly to: string;
    readonly attribute_renames: readonly { from: string; to: string }[];
  },
): Promise<void> {
  if (rename.from !== rename.to) await deps.lifecycle.renameLadder(tx, gameId, rename.from, rename.to);
  const renames = new Map(rename.attribute_renames.map((r) => [r.from, r.to]));
  if (renames.size === 0) return;
  const catalog = await deps.catalogs.load(tx, gameId);
  const { rows } = await deps.ladders.list(tx, { game_id: gameId, sources: ["RUNTIME"], offset: 0, limit: 10_000 });
  for (const row of rows) {
    const start = catalog.product(row.product_id);
    if (start === undefined) continue;
    const moved = rename.from === rename.to ? null : rename;
    let changed = false;
    const grades: GradeRules[] = row.grades.map((g) => ({
      id: g.id,
      title: (g as { title?: string }).title ?? g.id,
      groups: g.groups.map((group) =>
        group.map((c: Condition) => {
          const attribute = renamedPath(catalog, start, c.attribute, rename.to, renames, moved);
          if (attribute === c.attribute) return c;
          changed = true;
          return { ...c, attribute } as Condition;
        }),
      ),
    })) as GradeRules[];
    if (!changed) continue;
    const frozen = frozenGrades(grades as never);
    await deps.ladders.lockUpdate(tx, gameId, row.product_id);
    await deps.ladders.write(tx, {
      game_id: gameId,
      product_id: row.product_id,
      source: "RUNTIME",
      grades: frozen,
      digest: digestOf({ source: "RUNTIME", grades: frozen }),
    });
  }
}

/** Regrades the product's items under its ladder as it is now (after their attributes were migrated). */
export async function regradeProduct(tx: Tx, deps: LifecycleDeps, gameId: string, productId: string): Promise<void> {
  const catalog = await deps.catalogs.load(tx, gameId);
  const ids: string[] = [];
  for (let after: string | null = null; ; ) {
    const rows: LifecycleRow[] = await deps.lifecycle.page(tx, gameId, productId, after, 1000);
    ids.push(...rows.map((r) => r.id));
    if (rows.length < 1000) break;
    after = (rows.at(-1) as LifecycleRow).id;
  }
  await regrade(
    tx,
    deps,
    catalog,
    gameId,
    ids.map((id) => ({ id, product_id: productId })),
  );
}
