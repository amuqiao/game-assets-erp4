// Item reads (ADR-0007 §2–§4, ADR-0024 §2–§5, ADR-0040 §2.3): `:search` and `:count` validated against the product's
// declaration (conditions, sort attribute, title sort) and compiled by infrastructure; one item, its lineage, its
// files (grade ladders are read in edit-ladders.ts).
import {
  AppError,
  type BlobRef,
  type ErrorRegistry,
  type Page,
  pageResult,
  type References,
  type Tx,
} from "@erp4/platform";
import type {
  CandidateFacts,
  CandidatePreference,
  CandidateQuery,
  CandidateSelection,
  Condition,
  DirectSource,
  ItemQuery,
  ItemRow,
  ItemSummary,
  SnapshotItem,
} from "../contract/index.ts";
import { checkSortAttribute, resolveConditions } from "../domain/conditions.ts";
import { type Issue, issue } from "../domain/issues.ts";
import type { Catalog } from "../domain/products.ts";
import type { Catalogs } from "./catalog.ts";
import type { ItemFilter, ItemRecord, ItemStore, OrderKey } from "./ports.ts";
import { isItemId, issuesError } from "./problems.ts";
import { inventoryReview } from "./review.ts";
import { rowsOf, summariesOf, summaryOf, thumbnailsOf, titleOf } from "./views.ts";

export interface QueryDeps {
  readonly catalogs: Catalogs;
  readonly items: ItemStore;
  readonly errors: ErrorRegistry;
  /** Every holder of items (the `delete` action, judged as deletion judges). */
  readonly references: References;
}

type Filters = Pick<
  ItemQuery,
  | "review_status"
  | "id"
  | "product_id"
  | "grade"
  | "recommended"
  | "producer_job_id"
  | "source_item_id"
  | "conditions"
  | "q"
  | "created_at_from"
  | "created_at_to"
>;

/** `q`: name contains (case-insensitive, `%` and `_` literal), or an id suffix of at least 6 hex characters. */
const ID_SUFFIX = /^[0-9a-f-]{6,}$/i;

/**
 * The filter of a query. `exclude` drops the dimension a count groups by (ADR-0007 §3). Rules: `conditions` and
 * `grade` need exactly one `product_id`, which must exist; malformed ids name no item.
 */
function filterOf(
  catalog: Catalog,
  query: Filters & { readonly sort_attribute?: unknown },
  exclude: "PRODUCT" | "GRADE" | null,
): ItemFilter {
  const issues: Issue[] = [];
  const needsProduct =
    (query.conditions?.length ?? 0) > 0 || query.grade !== undefined || query.sort_attribute !== undefined;
  if (needsProduct && query.product_id === undefined)
    issues.push(issue(["product_id"], "REQUIRED", "按属性条件、档位或属性排序时须给一个产品"));
  if (issues.length > 0) throw issuesError("VALIDATION_FAILED", issues);
  const product = query.product_id === undefined ? undefined : catalog.product(query.product_id);
  if (query.product_id !== undefined && product === undefined)
    throw new AppError("PRODUCT_NOT_FOUND", { detail: query.product_id });

  if (query.grade !== undefined && product !== undefined && !product.grading)
    throw new AppError("GRADE_NOT_ENABLED", { detail: product.id });

  let conditions: ItemFilter["conditions"] = [];
  if (product !== undefined && query.conditions !== undefined) {
    const check = resolveConditions(catalog, product, query.conditions);
    if (!check.ok) throw issuesError("VALIDATION_FAILED", check.issues, ["conditions"]);
    conditions = check.resolved;
  }

  const q = query.q?.trim();
  const titled = product === undefined ? catalog.products : [product];
  const reviewStatus =
    query.review_status ??
    (query.id !== undefined || query.producer_job_id !== undefined || query.source_item_id !== undefined
      ? "ALL"
      : "INVENTORY");
  return {
    game_id: catalog.game_id,
    ...(query.id === undefined ? {} : { ids: query.id.filter(isItemId).map((id) => id.toLowerCase()) }),
    ...(query.product_id === undefined || exclude === "PRODUCT" ? {} : { product_id: query.product_id }),
    ...(query.grade === undefined || exclude === "GRADE" ? {} : { grades: query.grade }),
    ...(query.recommended === undefined ? {} : { recommended: query.recommended }),
    ...(query.producer_job_id === undefined
      ? {}
      : { producer_job_ids: query.producer_job_id.filter(isItemId).map((id) => id.toLowerCase()) }),
    ...(query.source_item_id === undefined ? {} : { source_item_id: query.source_item_id.toLowerCase() }),
    ...(query.source_item_id !== undefined && !isItemId(query.source_item_id) ? { ids: [] } : {}),
    conditions,
    ...(q === undefined || q === ""
      ? {}
      : {
          q: {
            text: q,
            titles: titled.map((p) => ({ product_id: p.id, title_attribute: p.title_attribute })),
            id_suffix: ID_SUFFIX.test(q),
          },
        }),
    ...(query.created_at_from === undefined ? {} : { created_from: new Date(query.created_at_from) }),
    ...(query.created_at_to === undefined ? {} : { created_to: new Date(query.created_at_to) }),
    include_deleted: query.id !== undefined,
    ...(reviewStatus === "ALL" ? {} : { review: { ...inventoryReview(catalog), status: reviewStatus } }),
  };
}

function orderOf(catalog: Catalog, query: ItemQuery): OrderKey[] {
  const issues: Issue[] = [];
  const product = query.product_id === undefined ? undefined : catalog.product(query.product_id);
  const order: OrderKey[] = [];
  if (query.sort_attribute !== undefined && product !== undefined) {
    const check = checkSortAttribute(product, query.sort_attribute.attribute);
    if (!check.ok) issues.push({ ...check.issue, path: ["sort_attribute", ...check.issue.path] });
    else order.push({ kind: "attribute", attribute: check.attribute, desc: query.sort_attribute.order === "DESC" });
  }
  for (const [index, value] of (query.sort ?? ["-created_at"]).entries()) {
    const desc = value.startsWith("-");
    const field = desc ? value.slice(1) : value;
    if (field === "title") {
      if (product === undefined) issues.push(issue(["sort", index], "NOT_ALLOWED", "按标题排序须给一个产品"));
      else order.push({ kind: "title", title_attribute: product.title_attribute, desc });
    } else if (field === "grade") {
      if (product === undefined) issues.push(issue(["sort", index], "NOT_ALLOWED", "按档位排序须给一个产品"));
      else if (!product.grading) issues.push(issue(["sort", index], "NOT_ALLOWED", "产品未启用分级"));
      else order.push({ kind: "grade", desc });
    } else order.push({ kind: field as "created_at" | "recommended", desc });
  }
  if (issues.length > 0) throw issuesError("VALIDATION_FAILED", issues);
  return order;
}

export async function searchItems(tx: Tx, deps: QueryDeps, gameId: string, query: ItemQuery): Promise<Page<ItemRow>> {
  const game = deps.catalogs.game(gameId);
  const catalog = await deps.catalogs.load(tx, gameId);
  const filter = filterOf(catalog, query, null);
  const order = orderOf(catalog, query);
  const { rows, total } = await deps.items.search(tx, {
    filter,
    order,
    offset: (query.page - 1) * query.page_size,
    limit: query.page_size,
  });
  return pageResult(await rowsOf(tx, deps, game, catalog, rows), total, query);
}

export async function countItems(
  tx: Tx,
  deps: QueryDeps,
  gameId: string,
  query: Filters & { readonly group_by: "PRODUCT" | "GRADE" },
): Promise<{ groups: { key: string; count: number }[]; total: number }> {
  deps.catalogs.game(gameId);
  const catalog = await deps.catalogs.load(tx, gameId);
  const issues: Issue[] = [];
  if (query.group_by === "PRODUCT") {
    if (query.conditions !== undefined) issues.push(issue(["conditions"], "NOT_ALLOWED", "按产品计数时不能带属性条件"));
    if (query.grade !== undefined) issues.push(issue(["grade"], "NOT_ALLOWED", "按产品计数时不能带档位"));
  } else if (query.product_id === undefined) issues.push(issue(["product_id"], "REQUIRED", "按档位计数时须给一个产品"));
  if (issues.length > 0) throw issuesError("VALIDATION_FAILED", issues);
  const groups = await deps.items.count(tx, filterOf(catalog, query, query.group_by), query.group_by);
  return { groups, total: groups.reduce((sum, g) => sum + g.count, 0) };
}

async function recordOf(tx: Tx, deps: QueryDeps, gameId: string, itemId: string): Promise<ItemRecord> {
  const [record] = isItemId(itemId) ? await deps.items.records(tx, gameId, [itemId.toLowerCase()]) : [];
  if (record === undefined) throw new AppError("NOT_FOUND", { detail: `件 ${itemId}` });
  return record;
}

/** Position as the API shows it: null for a single role (stored 0), the order within a many-role. */
export function apiPosition(catalog: Catalog, productId: string, role: string, position: number): number | null {
  const declared = catalog.product(productId)?.sources.find((s) => s.role === role);
  if (declared === undefined) return position;
  return declared.many === null ? null : position;
}

export interface ItemDetail extends ItemRow {
  readonly content: BlobRef;
  readonly report: BlobRef | null;
  readonly sources: {
    readonly role: string;
    readonly position: number | null;
    readonly item: ItemSummary | null;
    readonly missing: boolean;
  }[];
}

export async function getItem(tx: Tx, deps: QueryDeps, gameId: string, itemId: string): Promise<ItemDetail> {
  const game = deps.catalogs.game(gameId);
  const catalog = await deps.catalogs.load(tx, gameId);
  const record = await recordOf(tx, deps, gameId, itemId);
  const [row] = await rowsOf(tx, deps, game, catalog, [record]);
  if (row === undefined) throw new Error(`No row built for item ${record.id}`);
  const product = catalog.product(record.product_id);
  const links = (await deps.items.sourcesOf(tx, [record.id])).sort((a, b) => {
    const ra = product?.sources.findIndex((s) => s.role === a.role) ?? -1;
    const rb = product?.sources.findIndex((s) => s.role === b.role) ?? -1;
    return ra !== rb ? ra - rb : a.role !== b.role ? (a.role < b.role ? -1 : 1) : a.position - b.position;
  });
  const summaries = await summariesOf(
    tx,
    deps.items,
    catalog,
    links.map((l) => l.source_item_id),
    isItemId,
  );
  return {
    ...row,
    content: record.content,
    report: record.report,
    sources: links.map((link, index) => {
      const item = summaries[index] ?? null;
      return {
        role: link.role,
        position: apiPosition(catalog, record.product_id, link.role, link.position),
        item,
        missing: item === null || item.purged,
      };
    }),
  };
}

export async function itemLineage(tx: Tx, deps: QueryDeps, gameId: string, itemId: string) {
  deps.catalogs.game(gameId);
  const catalog = await deps.catalogs.load(tx, gameId);
  const record = await recordOf(tx, deps, gameId, itemId);
  const links = await deps.items.lineage(tx, record.id);
  const ids = [...new Set([record.id, ...links.map((l) => l.item_id), ...links.map((l) => l.source_item_id)])];
  const nodes = await summariesOf(tx, deps.items, catalog, ids, isItemId);
  const productOf = new Map(nodes.flatMap((n) => (n.purged ? [] : [[n.id, n.product_id] as const])));
  return {
    nodes,
    edges: links.map((l) => ({
      item_id: l.item_id,
      source_item_id: l.source_item_id,
      role: l.role,
      position: apiPosition(catalog, productOf.get(l.item_id) ?? "", l.role, l.position),
    })),
  };
}

/** What a download needs: the stored file and the item's title (for the file name). */
export async function itemFile(
  tx: Tx,
  deps: QueryDeps,
  gameId: string,
  itemId: string,
  kind: "content" | "report",
): Promise<{ id: string; title: string; file: BlobRef }> {
  deps.catalogs.game(gameId);
  const catalog = await deps.catalogs.load(tx, gameId);
  const record = await recordOf(tx, deps, gameId, itemId);
  const file = kind === "content" ? record.content : record.report;
  if (file === null) throw new AppError("ITEM_HAS_NO_REPORT", { detail: `件 ${itemId}` });
  return { id: record.id, title: titleOf(catalog, record), file };
}

/**
 * A19 (ADR-0026 §2): `items:search` narrowed to live items of the query's product, leaving out `exclude` (the items
 * already in the album); the total counts with the exclusion. Same validation and problems as `items:search`.
 */
export async function searchCandidates(
  tx: Tx,
  deps: QueryDeps,
  gameId: string,
  query: CandidateQuery,
  exclude: readonly string[],
  prefer?: CandidatePreference,
): Promise<Page<ItemRow>> {
  const game = deps.catalogs.game(gameId);
  const catalog = await deps.catalogs.load(tx, gameId);
  const filter: ItemFilter = {
    ...filterOf(catalog, query, null),
    review: inventoryReview(catalog),
    include_deleted: false,
    exclude,
  };
  const order: OrderKey[] = [
    ...(prefer === undefined ? [] : [{ kind: "match" as const, ...prefer, desc: true as const }]),
    ...orderOf(catalog, query),
  ];
  const { rows, total } = await deps.items.search(tx, {
    filter,
    order,
    offset: (query.page - 1) * query.page_size,
    limit: query.page_size,
  });
  return pageResult(await rowsOf(tx, deps, game, catalog, rows), total, query);
}

/** The business picking order of candidates: recommended first, then newest (then id, newest first). */
const PICKING_ORDER: readonly OrderKey[] = [
  { kind: "recommended", desc: true },
  { kind: "created_at", desc: true },
];

/**
 * An allocation's candidates (ADR-0026 §3): per selector, its conditions compiled by the same compiler as queries and
 * ladders and matched in SQL before the limit. A selector naming an unknown product is PRODUCT_NOT_FOUND; conditions
 * that do not fit the product are VALIDATION_FAILED at `/selectors/<i>/conditions/...`.
 */
/**
 * Which of `itemIds` (live items of `productId`) satisfy `conditions`: the same condition check item searches use, so
 * a placement or a publish judges an item exactly as the candidate list shows it (ADR-0042 §9).
 */
export async function meetConditions(
  tx: Tx,
  deps: QueryDeps,
  gameId: string,
  productId: string,
  conditions: readonly Condition[],
  itemIds: readonly string[],
): Promise<ReadonlySet<string>> {
  deps.catalogs.game(gameId);
  const catalog = await deps.catalogs.load(tx, gameId);
  const product = catalog.product(productId);
  if (product === undefined) throw new AppError("PRODUCT_NOT_FOUND", { detail: productId });
  const check = resolveConditions(catalog, product, conditions);
  if (!check.ok) throw issuesError("VALIDATION_FAILED", check.issues, ["conditions"]);
  if (itemIds.length === 0) return new Set();
  const records = await deps.items.pick(
    tx,
    {
      game_id: gameId,
      product_id: productId,
      ids: itemIds.map((id) => id.toLowerCase()),
      conditions: check.resolved,
      include_deleted: false,
    },
    PICKING_ORDER,
    itemIds.length,
  );
  return new Set(records.map((r) => r.id));
}

export async function selectCandidates(
  tx: Tx,
  deps: QueryDeps,
  gameId: string,
  selectors: readonly CandidateSelection[],
  exclude: readonly string[],
): Promise<CandidateFacts[][]> {
  deps.catalogs.game(gameId);
  const catalog = await deps.catalogs.load(tx, gameId);
  const filters: ItemFilter[] = [];
  const issues: Issue[] = [];
  for (const [index, selector] of selectors.entries()) {
    const product = catalog.product(selector.product_id);
    if (product === undefined) throw new AppError("PRODUCT_NOT_FOUND", { detail: selector.product_id });
    if (selector.grade !== undefined && !product.grading) {
      issues.push(issue(["selectors", index, "grade"], "NOT_ALLOWED", "产品未启用分级"));
      continue;
    }
    if (
      selector.latest_by_content !== undefined &&
      (selector.distinct_source_role === undefined ||
        selector.latest_by_content.length === 0 ||
        selector.latest_by_content.some((key) => !product.attributes.some((a) => a.name === key)))
    )
      throw new AppError("VALIDATION_FAILED", { detail: "最新证据分组必须声明来源和已登记属性" });
    if (selector.distinct_source_role !== undefined) {
      const source = product.sources.find((s) => s.role === selector.distinct_source_role);
      if (source === undefined || source.many !== null)
        throw new AppError("VALIDATION_FAILED", {
          detail: `分配来源 ${selector.distinct_source_role} 必须是已登记的单件来源`,
        });
    }
    const check = resolveConditions(catalog, product, selector.conditions);
    if (!check.ok) {
      issues.push(...check.issues.map((i) => ({ ...i, path: ["selectors", index, "conditions", ...i.path] })));
      continue;
    }
    filters.push({
      review: inventoryReview(catalog),
      game_id: gameId,
      product_id: product.id,
      ...(selector.grade === undefined ? {} : { grades: [selector.grade] }),
      conditions: check.resolved,
      include_deleted: false,
      exclude,
    });
  }
  if (issues.length > 0) throw issuesError("VALIDATION_FAILED", issues);
  const picked: CandidateFacts[][] = [];
  for (const [index, filter] of filters.entries()) {
    const limit = selectors[index]?.limit ?? 0;
    const role = selectors[index]?.distinct_source_role;
    const records =
      role === undefined
        ? await deps.items.pick(tx, filter, PICKING_ORDER, limit)
        : await deps.items.pickDistinctSource(
            tx,
            filter,
            PICKING_ORDER,
            limit,
            role,
            selectors[index]?.latest_by_content,
          );
    picked.push(
      records.map((r) => ({
        id: r.id,
        ...("source_item_id" in r ? { source_item_id: r.source_item_id as string } : {}),
        product_id: r.product_id,
        attributes: r.attributes,
        grade: r.grade,
        recommended: r.recommended,
        created_at: r.created_at,
      })),
    );
  }
  return picked;
}

/** Items among `ids` as an export snapshot reads them (deleted ones included), in input order. */
export async function snapshotItems(
  tx: Tx,
  deps: QueryDeps,
  gameId: string,
  ids: readonly string[],
): Promise<SnapshotItem[]> {
  deps.catalogs.game(gameId);
  const catalog = await deps.catalogs.load(tx, gameId);
  const byId = new Map((await deps.items.records(tx, gameId, ids.filter(isItemId))).map((r) => [r.id, r]));
  const images = [...byId.values()].filter((r) => r.content.media_type === "image/png").map((r) => r.id);
  const outputs = new Map<string, Readonly<Record<string, unknown>>>();
  if (images.length)
    for (const row of await deps.items.bakeOutputs(tx, gameId, images)) {
      if (outputs.has(row.item)) throw Error("Ambiguous product output: " + row.item);
      outputs.set(row.item, row.output);
    }
  return ids.flatMap((id) => {
    const r = byId.get(id.toLowerCase());
    const output = r && outputs.get(r.id);
    return r === undefined
      ? []
      : [
          {
            id: r.id,
            ...(output ? { bake_output: output } : {}),
            product_id: r.product_id,
            title: titleOf(catalog, r),
            grade: r.grade,
            recommended: r.recommended,
            attributes: r.attributes,
            content: r.content,
            deleted_at: r.deleted_at,
          },
        ];
  });
}

/** Direct sources of the game's items among `ids`: by item in input order, then role, then position. */
export async function directSources(
  tx: Tx,
  deps: QueryDeps,
  gameId: string,
  ids: readonly string[],
): Promise<DirectSource[]> {
  deps.catalogs.game(gameId);
  const catalog = await deps.catalogs.load(tx, gameId);
  const records = await deps.items.records(tx, gameId, ids.filter(isItemId));
  const productOf = new Map(records.map((r) => [r.id, r.product_id]));
  const order = new Map(
    ids
      .map((id) => id.toLowerCase())
      .filter((id) => productOf.has(id))
      .map((id, index) => [id, index] as const),
  );
  const links = await deps.items.sourcesOf(tx, [...order.keys()]);
  return links
    .sort((a, b) =>
      a.item_id !== b.item_id
        ? (order.get(a.item_id) ?? 0) - (order.get(b.item_id) ?? 0)
        : a.role !== b.role
          ? a.role < b.role
            ? -1
            : 1
          : a.position - b.position,
    )
    .map((l) => ({
      item_id: l.item_id,
      role: l.role,
      position: apiPosition(catalog, productOf.get(l.item_id) ?? "", l.role, l.position),
      source_item_id: l.source_item_id,
    }));
}

export { summaryOf, thumbnailsOf };
