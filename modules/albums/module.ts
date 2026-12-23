// The albums module (ADR-0012 §1, ADR-0026): albums, slots and cells, publishing, copying, candidates, allocation and
// export, placements of an item, and the allocator and exporter lists (G6, G7). Depends on `items` (candidates, locks,
// summaries, snapshots), `games` (products that left the code) and `jobs` (allocation and export are object-action
// Jobs on their own partitioned queues). Registers the items reference checker (an item held by an album that is not
// deleted) and the album trash kind (ADR-0020).

import type { JobEngine } from "@erp4/jobs";
import type { GamesService } from "@erp4/mod-games";
import type { ItemsService } from "@erp4/mod-items";
import {
  type Audit,
  type Database,
  defineModule,
  type FrozenRegistry,
  newId,
  type PageQuery,
  pageOffset,
  pageResult,
  type ReferenceChecker,
  zipInPool,
} from "@erp4/platform";
import { ALLOCATE_JOB_TYPE, allocationPrecheck } from "./application/allocation.ts";
import { applyManifest } from "./application/commands/apply-manifest.ts";
import { applyPlan } from "./application/commands/apply-plan.ts";
import { copyAlbum } from "./application/commands/copy-album.ts";
import { createAlbum } from "./application/commands/create-album.ts";
import { deleteAlbum } from "./application/commands/delete-album.ts";
import { publishAlbum } from "./application/commands/publish-album.ts";
import { renameAlbum } from "./application/commands/rename-album.ts";
import { setCells } from "./application/commands/set-cells.ts";
import { setSlots } from "./application/commands/set-slots.ts";
import { withdrawAlbum } from "./application/commands/withdraw-album.ts";
import { exporterGoneChecker, publishedSpecChecker } from "./application/config-checks.ts";
import { type AlbumsDeps, requireGame } from "./application/deps.ts";
import { authorizeExport, EXPORT_JOB_TYPE, exportPrecheck } from "./application/export.ts";
import { exporterRenameBlockedChecker, migrateExporters } from "./application/exporter-rename.ts";
import { allocatorRows, exporterRows, reservedNameProblems } from "./application/operators.ts";
import { publishedHolders, releaseItems, removeProduct, renameProduct } from "./application/product-lifecycle.ts";
import {
  albumHolders,
  getAlbum,
  getAlbumCells,
  headOf,
  listAlbums,
  listPlacements,
  searchAlbumCandidates,
} from "./application/queries.ts";
import { PUBLISH_JOB_TYPE, reviewTag } from "./application/release.ts";
import { releasePolicy } from "./application/release-formats.ts";
import { albumsUpgradeContract } from "./application/upgrade-contract.ts";
import { ALBUMS_ERRORS } from "./contract/errors.ts";
import { ALBUMS_MODULE_ID, type AlbumsService } from "./contract/index.ts";
import { albumStore } from "./infrastructure/album-store.ts";
import { archiveLedger } from "./infrastructure/archive-ledger.ts";
import { encodeImage } from "./infrastructure/encode-image.ts";
import { exporterStore } from "./infrastructure/exporter-store.ts";
import { albumsGameData } from "./infrastructure/game-data.ts";
import { productLifecycleStore } from "./infrastructure/lifecycle-store.ts";
import { albumTrashStore } from "./infrastructure/trash-store.ts";
import { upgradeStore } from "./infrastructure/upgrade-store.ts";
import { albumsJobTypes, RECLAIM_ARCHIVES_SCHEDULE, submitObjectAction } from "./interface/jobs.ts";
import { type AlbumsUseCases, albumsRoutes } from "./interface/routes.ts";
import { albumTrashKind } from "./interface/trash-kind.ts";

/** The engine's part albums use: object-action admission and reading the plan's Job. */
export type AlbumsJobs = Pick<JobEngine, "admit" | "validate" | "readJob">;

const pageOfAll = <T>(all: readonly T[], query: PageQuery) => {
  const offset = pageOffset(query);
  return pageResult(all.slice(offset, offset + query.page_size), all.length, query);
};

export interface AlbumsPartsOptions {
  readonly registry: FrozenRegistry;
  readonly database: Pick<Database, "transaction">;
  readonly audit: Audit;
  readonly items: AlbumsDeps["items"];
  readonly games: AlbumsDeps["games"];
  readonly jobs: AlbumsJobs;
  readonly storage: Pick<import("@erp4/platform").ObjectStorage, "putIfAbsent" | "readBytes" | "delete">;
}

/** The wired parts: store, use-case dependencies, use cases, routes and the reference checker (tests use the same). */
export function albumsParts(options: AlbumsPartsOptions) {
  const store = albumStore();
  const deps: AlbumsDeps = {
    store,
    archives: archiveLedger(),
    items: options.items,
    games: options.games,
    jobs: options.jobs,
    registry: options.registry,
    audit: options.audit,
    newId,
  };
  const useCases: AlbumsUseCases = {
    requireGame: (gameId) => void requireGame(deps, gameId),
    list: (tx, gameId, query) => listAlbums(tx, deps, gameId, query),
    create: async (tx, gameId, body) => headOf(tx, deps, await createAlbum(tx, deps, gameId, body)),
    get: (tx, gameId, albumId) => getAlbum(tx, deps, gameId, albumId),
    rename: async (tx, gameId, albumId, ifMatch, name) =>
      headOf(tx, deps, await renameAlbum(tx, deps, gameId, albumId, ifMatch, name)),
    remove: (tx, gameId, albumId, ifMatch) => deleteAlbum(tx, deps, gameId, albumId, ifMatch),
    setSlots: async (tx, gameId, albumId, input) => {
      const outcome = await setSlots(tx, deps, gameId, albumId, input);
      return outcome.kind === "CHECKED"
        ? outcome
        : { kind: "WRITTEN" as const, head: await headOf(tx, deps, outcome.album) };
    },
    publish: async (tx, gameId, albumId, ifMatch, idempotencyKey) => {
      const album = await store.find(tx, gameId, albumId);
      if (!album || !releasePolicy(requireGame(deps, gameId), album))
        return headOf(tx, deps, await publishAlbum(tx, deps, gameId, albumId, ifMatch));
      const outcome = await submitObjectAction(tx, options.jobs, {
        gameId,
        albumId,
        action: "publish",
        type: PUBLISH_JOB_TYPE,
        params: { album_id: albumId, review_digest: reviewTag(ifMatch) },
        idempotencyKey,
        validateOnly: false,
        precheck: async () => {},
      });
      if (outcome.kind !== "ADMITTED") throw new Error("Publication requires a job");
      return outcome;
    },
    withdraw: async (tx, gameId, albumId, ifMatch) =>
      headOf(tx, deps, await withdrawAlbum(tx, deps, gameId, albumId, ifMatch)),
    copy: async (tx, gameId, albumId, name) => headOf(tx, deps, await copyAlbum(tx, deps, gameId, albumId, name)),
    applyManifest: async (tx, gameId, request, validateOnly) => {
      const outcome = await applyManifest(tx, deps, gameId, request, { validateOnly });
      return outcome.kind === "CHECKED" ? outcome : { ...outcome, head: await headOf(tx, deps, outcome.album) };
    },
    cells: (tx, gameId, albumId) => getAlbumCells(tx, deps, gameId, albumId),
    setCells: (tx, gameId, albumId, changes, validateOnly) =>
      setCells(tx, deps, gameId, albumId, changes, validateOnly),
    placements: (tx, gameId, query) => listPlacements(tx, deps, gameId, query),
    candidates: (tx, gameId, albumId, query) => searchAlbumCandidates(tx, deps, gameId, albumId, query),
    allocate: (tx, gameId, albumId, input) =>
      submitObjectAction(tx, options.jobs, {
        gameId,
        albumId,
        action: "allocate",
        type: ALLOCATE_JOB_TYPE,
        params: { album_id: albumId, ...input.body },
        idempotencyKey: input.idempotencyKey,
        validateOnly: input.validateOnly,
        precheck: (checkTx) =>
          allocationPrecheck(checkTx, deps, gameId, albumId, {
            ifMatch: input.ifMatch,
            validateOnly: input.validateOnly,
          }),
      }),
    applyPlan: async (tx, gameId, albumId, input) => {
      const outcome = await applyPlan(tx, deps, gameId, albumId, input);
      return outcome.kind === "CHECKED"
        ? outcome
        : { kind: "WRITTEN" as const, head: await headOf(tx, deps, outcome.album) };
    },
    exportAlbum: async (tx, gameId, albumId, input) => {
      const outcome = await submitObjectAction(tx, options.jobs, {
        gameId,
        albumId,
        action: "export",
        type: EXPORT_JOB_TYPE,
        params: {
          album_id: albumId,
          ...(input.format === undefined ? {} : { format: input.format }),
          ...(input.imageExport === undefined ? {} : { image_export: input.imageExport }),
        },
        idempotencyKey: input.idempotencyKey,
        validateOnly: false,
        precheck: (checkTx) => exportPrecheck(checkTx, deps, gameId, albumId),
      });
      if (outcome.kind === "ADMITTED" && outcome.replayed) {
        const { basis } = outcome.job;
        await authorizeExport(tx, deps, gameId, albumId, {
          album_revision: basis.album_revision as number,
          format: basis.format as string,
        });
      }
      return outcome;
    },
    allocators: (gameId, page) => pageOfAll(allocatorRows(requireGame(deps, gameId)), page),
    exporters: (gameId, page) => pageOfAll(exporterRows(requireGame(deps, gameId)), page),
  };
  const routes = albumsRoutes({ registry: options.registry, database: options.database, useCases });
  const jobs = albumsJobTypes({
    deps,
    storage: options.storage,
    database: options.database,
    zip: zipInPool,
    encodeImage,
  });
  const trashKind = albumTrashKind({ ...deps, trash: albumTrashStore() });
  const exporters = exporterStore();
  const configCheckers = [
    exporterGoneChecker(deps),
    publishedSpecChecker(deps),
    exporterRenameBlockedChecker({ registry: options.registry, store: exporters }),
  ];
  return { store, deps, useCases, routes, jobs, trashKind, configCheckers };
}

/** Items held by an album that is not deleted: needs only the transaction, so declared statically (ADR-0013 §2). */
const itemHolders: ReferenceChecker = {
  kind: "ITEM",
  check: (tx, ids) => albumHolders(tx, { store: albumStore() }, ids),
};

const productLifecycle = (audit: Audit, registry: FrozenRegistry): AlbumsService => {
  const deps = { lifecycle: productLifecycleStore(), audit };
  return {
    migrateExporters: (tx) => migrateExporters(tx, { registry, store: exporterStore(), audit }),
    publishedHolders: (tx, gameId, productId) => publishedHolders(tx, deps, gameId, productId),
    removeProduct: (tx, gameId, productId) => removeProduct(tx, deps, gameId, productId),
    releaseItems: (tx, gameId, itemIds, reason) => releaseItems(tx, deps, gameId, itemIds, reason),
    renameProduct: (tx, gameId, rename) => renameProduct(tx, deps, gameId, rename),
  };
};

export const albumsModule = defineModule<undefined, AlbumsService>({
  name: ALBUMS_MODULE_ID,
  depends: ["jobs", "games", "items"],
  errors: ALBUMS_ERRORS,
  referenceCheckers: [itemHolders],
  build(ctx) {
    const reserved = reservedNameProblems(ctx.registry.games);
    if (reserved.length > 0) throw new Error(`Albums: ${reserved.join("; ")}`);
    const { routes, jobs, trashKind, configCheckers } = albumsParts({
      registry: ctx.registry,
      database: ctx.platform.database,
      storage: ctx.platform.storage,
      audit: ctx.platform.audit,
      items: ctx.use<ItemsService>("items"),
      games: ctx.use<GamesService>("games"),
      jobs: ctx.use<AlbumsJobs>("jobs"),
    });
    return {
      routes,
      jobs: jobs.types,
      queues: jobs.queues,
      trashKinds: [trashKind],
      configCheckers,
      schedules: [RECLAIM_ARCHIVES_SCHEDULE],
      gameData: [albumsGameData()],
      service: productLifecycle(ctx.platform.audit, ctx.registry),
      upgradeContracts: [albumsUpgradeContract({ database: ctx.platform.database, store: upgradeStore() })],
    };
  },
});
