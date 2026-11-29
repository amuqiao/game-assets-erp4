// The items module (ADR-0012 §1): items, their files, sources and grades. Depends on `games` for the last declaration
// of products that left the code. Builds the items service (other modules create items, lock inputs, freeze ladders
// and judge `matched` through it) and the routes I2–I7, I11, L2.
import type { GamesService } from "@erp4/mod-games";
import {
  AppError,
  type Audit,
  blobKey,
  type Database,
  defineModule,
  type ErrorRegistry,
  type FrozenRegistry,
  integerFromText,
  type ObjectStorage,
} from "@erp4/platform";
import { z } from "zod";
import { catalogs } from "./application/catalog.ts";
import { type CreateDeps, createItemsIn } from "./application/create-items.ts";
import { commitImport, prepareImport } from "./application/import-item.ts";
import { gradeLadderSnapshot, matchGrade, syncGradeLadders } from "./application/ladders.ts";
import { isItemId } from "./application/problems.ts";
import {
  countItems,
  getItem,
  gradeLadder,
  itemFile,
  itemLineage,
  type QueryDeps,
  searchItems,
} from "./application/queries.ts";
import { summariesOf } from "./application/views.ts";
import { ITEMS_ERRORS } from "./contract/errors.ts";
import { ITEMS_MODULE_ID, type ItemsService } from "./contract/index.ts";
import { blobLedger } from "./infrastructure/blob-ledger.ts";
import { itemStore } from "./infrastructure/item-store.ts";
import { ladderStore } from "./infrastructure/ladder-store.ts";
import { type ItemsUseCases, itemsRoutes } from "./interface/routes.ts";

export const ItemsSettings = z.strictObject({
  /** Largest file part `items:import` accepts (`ERP4_ITEMS_IMPORT_MAX_BYTES`), 32 MiB by default (ADR-0018 §3). */
  import_max_bytes: z.preprocess(integerFromText, z.int().min(1)).default(32 * 1024 * 1024),
});

export interface ItemsPartsOptions {
  readonly registry: FrozenRegistry;
  readonly errors: ErrorRegistry;
  readonly database: Pick<Database, "transaction">;
  readonly storage: Pick<ObjectStorage, "openStream" | "putBlob">;
  readonly audit: Audit;
  readonly games: Pick<GamesService, "deactivatedProducts">;
  readonly importMaxBytes: number;
}

/** Only on the `m3` branch: a service method declared by M3 step 1 and implemented by M3 step 2. */
const declaredForM3 = (method: string) => async (): Promise<never> => {
  throw new AppError("NOT_IMPLEMENTED", { detail: `ItemsService.${method} 在 M3 第 2 步实现` });
};

/** The wired parts: stores, use-case dependencies, the service and the routes (tests use the same wiring). */
export function itemsParts(options: ItemsPartsOptions) {
  const items = itemStore();
  const ladders = ladderStore();
  const ledger = blobLedger();
  const catalog = catalogs(options.registry, options.games);
  const create: CreateDeps = { catalogs: catalog, items, ladders, ledger, audit: options.audit };
  const queries: QueryDeps = { catalogs: catalog, items, ladders, errors: options.errors };
  const service: ItemsService = {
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
    readBlob: async (file) => {
      const object = await options.storage.openStream(blobKey(file.sha256));
      if (object === null) return null;
      const chunks: Buffer[] = [];
      for await (const chunk of object.body) chunks.push(chunk as Buffer);
      return new Uint8Array(Buffer.concat(chunks));
    },
    lockAlive: (tx, gameId, ids) => items.lockAlive(tx, gameId, ids),
    gradeLadderSnapshot: (tx, gameId, productId) => gradeLadderSnapshot(tx, { ladders }, gameId, productId),
    matchGrade: (tx, input) => matchGrade(tx, { catalogs: catalog, items }, input),
    summaries: async (tx, gameId, ids) => {
      catalog.game(gameId);
      return summariesOf(tx, items, await catalog.load(tx, gameId), ids, isItemId);
    },
    syncGradeLadders: (tx, syncOptions) =>
      syncGradeLadders(tx, { registry: options.registry, catalogs: catalog, items, ladders }, syncOptions),
    searchCandidates: declaredForM3("searchCandidates"),
    selectCandidates: declaredForM3("selectCandidates"),
    snapshotItems: declaredForM3("snapshotItems"),
    directSources: declaredForM3("directSources"),
  };
  const useCases: ItemsUseCases = {
    requireGame: (gameId) => void catalog.game(gameId),
    search: (tx, gameId, query) => searchItems(tx, queries, gameId, query),
    count: (tx, gameId, query) => countItems(tx, queries, gameId, query),
    get: (tx, gameId, itemId) => getItem(tx, queries, gameId, itemId),
    lineage: (tx, gameId, itemId) => itemLineage(tx, queries, gameId, itemId),
    file: (tx, gameId, itemId, kind) => itemFile(tx, queries, gameId, itemId, kind),
    ladder: (tx, gameId, productId) => gradeLadder(tx, queries, catalog.game(gameId), productId),
    prepareImport: (tx, request) => prepareImport(tx, create, request),
    commitImport: (tx, request, prepared) => commitImport(tx, create, request, prepared),
  };
  const routes = itemsRoutes({
    database: options.database,
    storage: options.storage,
    useCases,
    importMaxBytes: options.importMaxBytes,
  });
  return { items, ladders, ledger, catalogs: catalog, create, queries, useCases, service, routes };
}

export const itemsModule = defineModule({
  name: ITEMS_MODULE_ID,
  depends: ["games"],
  settings: ItemsSettings,
  errors: ITEMS_ERRORS,
  build(ctx) {
    const { service, routes } = itemsParts({
      registry: ctx.registry,
      errors: ctx.registry.errors,
      database: ctx.platform.database,
      storage: ctx.platform.storage,
      audit: ctx.platform.audit,
      games: ctx.use<GamesService>("games"),
      importMaxBytes: ctx.settings.import_max_bytes,
    });
    return { service, routes };
  },
});
