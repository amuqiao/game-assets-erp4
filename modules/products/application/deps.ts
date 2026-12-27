// What the products use cases share: the other modules' services they orchestrate, and the small readings of the plan
// and the declarations they all need.
import type { JobEngine } from "@erp4/jobs";
import type { AlbumsService } from "@erp4/mod-albums";
import type { GamesService, PlanEntryView } from "@erp4/mod-games";
import type { ItemsService, LifecycleTargetInput } from "@erp4/mod-items";
import type { SchedulesService } from "@erp4/mod-schedules";
import { AppError, type Audit, type Database, type FrozenRegistry, type Tx } from "@erp4/platform";
import type { GameDeclaration, ProductDeclaration } from "@erp4/sdk";
import { removedAttributes } from "./backfill.ts";

export interface ProductsDeps {
  readonly games: Pick<
    GamesService,
    | "readPlan"
    | "recompute"
    | "setImpact"
    | "lockForApply"
    | "completeEntry"
    | "markApplying"
    | "declaredProduct"
    | "listChanges"
  >;
  readonly items: Pick<
    ItemsService,
    | "migrateAttributes"
    | "judgeItem"
    | "auditProduct"
    | "readLifecycleBatch"
    | "writeLifecycleBatch"
    | "productBlockers"
    | "lockLifecycleItems"
    | "deleteProduct"
    | "followRename"
    | "regradeProduct"
    | "contentMaxBytes"
    | "readBlob"
  >;
  readonly albums: AlbumsService;
  readonly schedules: Pick<SchedulesService, "pauseForProduct" | "renameProduct">;
  readonly jobs: Pick<JobEngine, "admit" | "readJob" | "inputHolders" | "listJobs">;
  readonly registry: Pick<FrozenRegistry, "game">;
  readonly database: Pick<Database, "transaction">;
  readonly audit: Audit;
}

export function requireGame(deps: Pick<ProductsDeps, "registry">, gameId: string): GameDeclaration {
  const game = deps.registry.game(gameId);
  if (game === undefined) throw new AppError("GAME_NOT_FOUND", { detail: gameId });
  return game;
}

export type EntryView = PlanEntryView;

/** The plan's entry of a registered product; PRODUCT_NOT_PENDING when it has none. */
export async function entryOf(
  tx: Tx,
  deps: Pick<ProductsDeps, "games">,
  gameId: string,
  productId: string,
): Promise<EntryView> {
  const entry = (await deps.games.readPlan(tx, gameId)).entries.find((e) => e.product_id === productId);
  if (entry === undefined) throw new AppError("PRODUCT_NOT_PENDING", { detail: `${gameId}/${productId}` });
  return entry;
}

/** The code's declaration the entry ends in (undefined for a deletion). */
export function targetDeclaration(game: GameDeclaration, entry: PlanEntryView): ProductDeclaration | undefined {
  const id = entry.renamed_to ?? entry.product_id;
  return entry.kind === "DELETE" ? undefined : game.products.find((p) => p.id === id);
}

/** What judging an item against the code's declaration of the entry's target needs. */
export function judgeTarget(
  deps: Pick<ProductsDeps, "games" | "items">,
  gameId: string,
  entry: PlanEntryView,
  backfill: LifecycleTargetInput["backfill"],
): LifecycleTargetInput {
  const id = entry.renamed_to ?? entry.product_id;
  const view = deps.games.declaredProduct(gameId, id);
  if (view === undefined)
    throw new Error(`Plan entry ${entry.product_id} ends in ${id}, which the code does not declare`);
  return {
    attributes: view.attributes.map((a) => ({
      name: a.name,
      type: a.type,
      item_type: a.item_type,
      constraints: a.constraints,
      enum_values: a.enum_values?.map((e) => e.value) ?? null,
      required: a.required,
    })),
    media: {
      content: view.media.content,
      report: view.media.report ?? [],
      max_bytes: deps.items.contentMaxBytes(gameId, id),
    },
    sources: view.sources.map((s) => ({ role: s.role, required: s.required, many: s.many })),
    renames: entry.attribute_renames,
    drops: removedAttributes(entry.changes),
    backfill,
  };
}
