import { commitBake } from "./application/import-bake.ts";
import { saveRender } from "./application/model-renders.ts";
import { audioWorkspaceStore } from "./infrastructure/audio-workspace-store.ts";
import { audioWorkspaceRoutes } from "./interface/audio-workspace-routes.ts";
import { modelRenderRoutes } from "./interface/model-render-routes.ts";
// The items module (ADR-0012 §1): items, their files, sources and grades. Depends on `games` for the last declaration
// of products that left the code and on `jobs` for the export Job (I10). Builds the items service (other modules create
// items, lock inputs, freeze ladders, judge `matched` and count stock through it), the routes I2–I11, L1–L5 and D1, the
// item trash kind, the ladder configuration checker, the Job types `items.export` and `items.reclaim_blobs` and the
// latter's daily platform system schedule. Deleting asks the platform's `references` for every holder (ADR-0013 §2).

import type { JobEngine } from "@erp4/jobs";
import type { AudioService } from "@erp4/mod-audio";
import type { GamesService } from "@erp4/mod-games";
import type { ImagesService } from "@erp4/mod-images";
import {
  type Audit,
  blobKey,
  type Database,
  defineModule,
  type ErrorRegistry,
  type FrozenRegistry,
  integerFromText,
  type ObjectStorage,
  type ReferenceChecker,
  type References,
} from "@erp4/platform";
import { z } from "zod";
import { catalogs } from "./application/catalog.ts";
import { clearItems } from "./application/clear-items.ts";
import { type CreateDeps, createItemsIn } from "./application/create-items.ts";
import { deleteItem, deleteItems } from "./application/delete-items.ts";
import type { ItemsDeps } from "./application/deps.ts";
import { getLadder, listLadders, previewLadder, resetLadder, saveLadder } from "./application/edit-ladders.ts";
import { exportItems } from "./application/export-items.ts";
import { commitImport, prepareImport } from "./application/import-item.ts";
import { gradeLadderSnapshot, matchGrade, syncGradeLadders } from "./application/ladders.ts";
import {
  auditProduct,
  deleteProduct,
  followRename,
  judgeTargetOf,
  productBlockers,
  readBatch,
  regradeProduct,
  writeBatch,
} from "./application/lifecycle.ts";
import { judgeRow, migratedAttributes } from "./application/lifecycle-judge.ts";
import { isItemId } from "./application/problems.ts";
import {
  countItems,
  directSources,
  getItem,
  itemFile,
  itemLineage,
  meetConditions,
  type QueryDeps,
  searchCandidates,
  searchItems,
  selectCandidates,
  snapshotItems,
} from "./application/queries.ts";
import { requireApproved, reviewItem, unapproved } from "./application/review.ts";
import { countStock } from "./application/stock.ts";
import { itemsUpgradeContract } from "./application/upgrade-contract.ts";
import { summariesOf } from "./application/views.ts";
import { ITEMS_ERRORS } from "./contract/errors.ts";
import { ITEMS_MODULE_ID, type ItemsService } from "./contract/index.ts";
import { blobLedger } from "./infrastructure/blob-ledger.ts";
import { itemClearStore } from "./infrastructure/clear-store.ts";
import { itemsGameData } from "./infrastructure/game-data.ts";
import { itemStore } from "./infrastructure/item-store.ts";
import { ladderStore } from "./infrastructure/ladder-store.ts";
import { itemLifecycleStore } from "./infrastructure/lifecycle-store.ts";
import { stockQuery } from "./infrastructure/stock-query.ts";
import { itemTrashStore } from "./infrastructure/trash-store.ts";
import { itemsUpgradeStore } from "./infrastructure/upgrade-store.ts";
import { gradeLadderChecker } from "./interface/config-checkers.ts";
import { itemsJobTypes, RECLAIM_SCHEDULE } from "./interface/jobs.ts";
import { type ItemsUseCases, itemsRoutes } from "./interface/routes.ts";
import { itemTrashKind } from "./interface/trash-kind.ts";

export const ItemsSettings = z.strictObject({
  /**
   * The content limit of a product that declares no `media.max_bytes` (`ERP4_ITEMS_IMPORT_MAX_BYTES`, 32 MiB by
   * default), on import and from production alike; also the limit of an imported report (ADR-0018 §3, ADR-0042 §7).
   */
  import_max_bytes: z.preprocess(integerFromText, z.int().min(1)).default(32 * 1024 * 1024),
});

export interface ItemsPartsOptions {
  readonly registry: FrozenRegistry;
  readonly errors: ErrorRegistry;
  readonly database: Pick<Database, "transaction">;
  readonly storage: Pick<ObjectStorage, "openStream" | "putBlob" | "delete">;
  readonly audit: Audit;
  readonly games: Pick<GamesService, "leftProducts" | "lockProducts">;
  /** Every holder of items (the platform service, frozen after assembly). */
  readonly references: References;
  /** The jobs service: the export Job (I10). */
  readonly jobs: Pick<JobEngine, "admit" | "readJob">;
  /** Evidence pins of item reports (ADR-0018 §4): pinned on import, unpinned when items are removed for good. */
  readonly images: Pick<ImagesService, "pinEvidence" | "unpinItems">;
  readonly audio: Pick<AudioService, "pinEvidence" | "unpinItems">;
  readonly importMaxBytes: number;
}

/** The wired parts: stores, use-case dependencies, the service and the routes (tests use the same wiring). */
export function itemsParts(options: ItemsPartsOptions) {
  const items = itemStore();
  const ladders = ladderStore();
  const ledger = blobLedger();
  const catalog = catalogs(options.registry, options.games);
  const create: CreateDeps = { catalogs: catalog, items, ladders, ledger, audit: options.audit };
  const trash = itemTrashStore();
  const queries: QueryDeps = {
    catalogs: catalog,
    items,
    errors: options.errors,
    references: options.references,
  };
  const deps: ItemsDeps = {
    registry: options.registry,
    errors: options.errors,
    catalogs: catalog,
    items,
    ladders,
    ledger,
    trash,
    stock: stockQuery(),
    clear: itemClearStore(),
    lifecycle: itemLifecycleStore(),
    audit: options.audit,
    references: options.references,
    images: options.images,
    audio: options.audio,
    jobs: options.jobs,
  };
  const readObject = async (key: string): Promise<Uint8Array | null> => {
    const object = await options.storage.openStream(key);
    if (object === null) return null;
    const chunks: Buffer[] = [];
    for await (const chunk of object.body) chunks.push(chunk as Buffer);
    return new Uint8Array(Buffer.concat(chunks));
  };
  /** A product's content limit: its own `media.max_bytes`, else the default (an unknown product gets the default). */
  const contentMaxBytes = (gameId: string, productId: string): number =>
    options.registry.game(gameId)?.products.find((p) => p.id === productId)?.media.max_bytes ?? options.importMaxBytes;
  const service: ItemsService = {
    saveBake: (tx, gameId, bake) => commitBake(tx, deps, gameId, bake),
    saveRender: (tx, gameId, render) => saveRender(tx, deps, gameId, render),
    rendersByIds: (tx, gameId, ids) => items.rendersByIds(tx, gameId, ids),
    contentMaxBytes,
    createItems: (tx, input) =>
      createItemsIn(tx, create, input, { at: (index) => ["items", index], action: "ITEM_CREATE", import_key: null }),
    registerBlob: (tx, file) => ledger.register(tx, file.sha256, file.size_bytes),
    putBlob: (body, mediaType) => options.storage.putBlob(body, mediaType),
    facts: async (tx, gameId, ids) => {
      const valid = ids.filter(isItemId);
      const byId = new Map((await items.records(tx, gameId, valid)).map((r) => [r.id, r]));
      return valid.flatMap((id) => {
        const r = byId.get(id);
        return r === undefined
          ? []
          : [
              {
                id: r.id,
                product_id: r.product_id,
                attributes: r.attributes,
                content: r.content,
                deleted_at: r.deleted_at,
              },
            ];
      });
    },
    readBlob: (file) => readObject(blobKey(file.sha256)),
    requireApproved: (tx, gameId, ids) => requireApproved(tx, { catalogs: catalog, items }, gameId, ids),
    unapproved: (tx, gameId, ids) => unapproved(tx, { catalogs: catalog, items }, gameId, ids),
    lockAlive: (tx, gameId, ids) => items.lockAlive(tx, gameId, ids),
    lockForRanking: (tx, gameId, ids) => items.lockForRanking(tx, gameId, ids),
    markRecommended: (tx, gameId, ids) => items.markRecommended(tx, gameId, ids),
    gradeLadderSnapshot: (tx, gameId, productId) =>
      gradeLadderSnapshot(tx, { ladders, catalogs: catalog }, gameId, productId),
    matchGrade: (tx, input) => matchGrade(tx, { catalogs: catalog, items }, input),
    summaries: async (tx, gameId, ids) => {
      catalog.game(gameId);
      return summariesOf(tx, items, await catalog.load(tx, gameId), ids, isItemId);
    },
    syncGradeLadders: (tx, syncOptions) =>
      syncGradeLadders(tx, { registry: options.registry, catalogs: catalog, items, ladders }, syncOptions),
    searchCandidates: (tx, gameId, query, exclude, prefer) =>
      searchCandidates(tx, queries, gameId, query, exclude, prefer),
    meetConditions: (tx, gameId, productId, conditions, itemIds) =>
      meetConditions(tx, queries, gameId, productId, conditions, itemIds),
    selectCandidates: (tx, gameId, selectors, exclude) => selectCandidates(tx, queries, gameId, selectors, exclude),
    snapshotItems: (tx, gameId, ids) => snapshotItems(tx, queries, gameId, ids),
    directSources: (tx, gameId, ids) => directSources(tx, queries, gameId, ids),
    countStock: (tx, gameId, query) => countStock(tx, deps, gameId, query),
    migrateAttributes: (target, attributes) => migratedAttributes(judgeTargetOf(target), attributes),
    judgeItem: (target, row, attributes) =>
      judgeRow(judgeTargetOf(target), row, attributes, new Map(Object.entries(row.source_counts))),
    auditProduct: (tx, gameId, productId, target) => auditProduct(tx, deps, gameId, productId, target),
    readLifecycleBatch: (tx, gameId, productId, after) => readBatch(tx, deps, gameId, productId, after),
    writeLifecycleBatch: (tx, gameId, request) => writeBatch(tx, deps, gameId, request),
    lockLifecycleItems: async (tx, gameId, itemIds) => void (await deps.lifecycle.lock(tx, gameId, itemIds)),
    productBlockers: (tx, gameId, productId) => productBlockers(tx, deps, gameId, productId),
    deleteProduct: (tx, gameId, productId) => deleteProduct(tx, deps, gameId, productId),
    followRename: (tx, gameId, rename) => followRename(tx, deps, gameId, rename),
    regradeProduct: (tx, gameId, productId) => regradeProduct(tx, deps, gameId, productId),
  };
  const useCases: ItemsUseCases = {
    review: (tx, gameId, itemId, input) => reviewItem(tx, deps, gameId, itemId, input),
    requireGame: (gameId) => void catalog.game(gameId),
    search: (tx, gameId, query) => searchItems(tx, queries, gameId, query),
    count: (tx, gameId, query) => countItems(tx, queries, gameId, query),
    get: (tx, gameId, itemId) => getItem(tx, queries, gameId, itemId),
    lineage: (tx, gameId, itemId) => itemLineage(tx, queries, gameId, itemId),
    file: (tx, gameId, itemId, kind) => itemFile(tx, queries, gameId, itemId, kind),
    ladder: (tx, gameId, productId) => getLadder(tx, deps, gameId, productId),
    prepareImport: (tx, request) => prepareImport(tx, create, request),
    commitImport: (tx, request, prepared) =>
      commitImport(tx, { ...create, images: options.images, audio: options.audio }, request, prepared),
    deleteItem: (tx, gameId, itemId) => deleteItem(tx, deps, gameId, itemId),
    deleteItems: (tx, gameId, itemIds) => deleteItems(tx, deps, gameId, itemIds),
    ladders: (tx, gameId, query) => listLadders(tx, deps, gameId, query),
    saveLadder: (tx, gameId, productId, input) => saveLadder(tx, deps, gameId, productId, input),
    resetLadder: (tx, gameId, productId, ifMatch) => resetLadder(tx, deps, gameId, productId, ifMatch),
    previewLadder: (tx, gameId, productId, request) => previewLadder(tx, deps, gameId, productId, request),
    exportItems: (tx, gameId, request) => exportItems(tx, deps, gameId, request),
    clearItems: (tx, gameId, request) => clearItems(tx, deps, gameId, request),
  };
  const routes = itemsRoutes({
    database: options.database,
    errors: options.errors,
    storage: options.storage,
    useCases,
    importLimits: {
      ceiling: Math.max(
        options.importMaxBytes,
        ...options.registry.games.flatMap((g) => g.products.map((p) => p.media.max_bytes ?? 0)),
      ),
      content: contentMaxBytes,
      report: options.importMaxBytes,
    },
  });
  const trashKind = itemTrashKind(deps);
  const configChecker = gradeLadderChecker(deps);
  const jobs = itemsJobTypes({
    database: options.database,
    items,
    ledger,
    storage: options.storage,
    readObject,
  });
  return {
    items,
    ladders,
    ledger,
    catalogs: catalog,
    create,
    queries,
    deps,
    useCases,
    service,
    routes: [
      ...routes,
      ...modelRenderRoutes({ database: options.database, storage: options.storage, deps }),
      ...audioWorkspaceRoutes(options.database, { deps, queries, store: audioWorkspaceStore() }),
    ],
    trashKind,
    configChecker,
    jobs,
  };
}

const audioWorkspaceHolders: ReferenceChecker = {
  kind: "ITEM",
  check: (tx, ids) => audioWorkspaceStore().holders(tx, ids),
};

export const itemsModule = defineModule({
  name: ITEMS_MODULE_ID,
  depends: ["games", "jobs", "images", "audio"],
  settings: ItemsSettings,
  errors: ITEMS_ERRORS,
  referenceCheckers: [audioWorkspaceHolders],
  build(ctx) {
    const { service, routes, trashKind, configChecker, jobs } = itemsParts({
      registry: ctx.registry,
      errors: ctx.registry.errors,
      database: ctx.platform.database,
      storage: ctx.platform.storage,
      audit: ctx.platform.audit,
      games: ctx.use<GamesService>("games"),
      references: ctx.platform.references,
      jobs: ctx.use<Pick<JobEngine, "admit" | "readJob">>("jobs"),
      images: ctx.use<ImagesService>("images"),
      audio: ctx.use<AudioService>("audio"),
      importMaxBytes: ctx.settings.import_max_bytes,
    });
    return {
      service,
      routes,
      trashKinds: [trashKind],
      configCheckers: [configChecker],
      jobs: jobs.types,
      queues: jobs.queues,
      schedules: [RECLAIM_SCHEDULE],
      gameData: [itemsGameData()],
      upgradeContracts: [
        itemsUpgradeContract({
          database: ctx.platform.database,
          store: itemsUpgradeStore(),
          audit: ctx.platform.audit,
        }),
      ],
    };
  },
});
