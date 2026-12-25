// What the albums use cases share: their dependencies and the steps every write takes in the same order (ADR-0026 §2,
// ADR-0009 §1): find the album of the game (404) → lock its row → a deleted album refuses first (ALBUM_DELETED) →
// `If-Match` against the head's ETag (428 / 412; optional for `validate_only`) → the operation's own rule.
import type { JobEngine } from "@erp4/jobs";
import type { GamesService } from "@erp4/mod-games";
import type { ItemsService } from "@erp4/mod-items";
import {
  AppError,
  type Audit,
  checkIfMatch,
  etagOf,
  type FrozenRegistry,
  jsonPointer,
  type ObjectRef,
  type Tx,
} from "@erp4/platform";
import type { GameDeclaration } from "@erp4/sdk";
import type { Issue } from "../domain/issues.ts";
import type { Refusal } from "../domain/rules.ts";
import type { ProductStatus } from "../domain/structure.ts";
import type { AlbumRecord, AlbumStore, ArchiveLedger } from "./ports.ts";

export interface AlbumsDeps {
  readonly store: AlbumStore;
  readonly archives: ArchiveLedger;
  readonly items: Pick<
    ItemsService,
    | "lockAlive"
    | "requireApproved"
    | "unapproved"
    | "facts"
    | "summaries"
    | "searchCandidates"
    | "meetConditions"
    | "selectCandidates"
    | "snapshotItems"
    | "directSources"
    | "readBlob"
  >;
  readonly games: Pick<GamesService, "leftProducts" | "readPlan" | "lockProducts" | "declaredProduct">;
  /** Reads the allocation Job whose result `:apply-plan` applies. */
  readonly jobs: Pick<JobEngine, "readJob">;
  readonly registry: Pick<FrozenRegistry, "game" | "errors">;
  readonly audit: Audit;
  readonly newId: () => string;
}

/** The game's declaration; GAME_NOT_FOUND when the host does not run it. */
export function requireGame(deps: Pick<AlbumsDeps, "registry">, gameId: string): GameDeclaration {
  const game = deps.registry.game(gameId);
  if (game === undefined) throw new AppError("GAME_NOT_FOUND", { detail: gameId });
  return game;
}

/**
 * Declared products are active unless a plan entry freezes them (ADR-0043 §4); registered ones that left the code are
 * frozen; anything else is missing.
 */
export async function productStatusOf(
  tx: Tx,
  deps: Pick<AlbumsDeps, "registry" | "games">,
  gameId: string,
): Promise<(productId: string) => ProductStatus> {
  const declared = new Set(requireGame(deps, gameId).products.map((p) => p.id));
  const gone = new Set((await deps.games.leftProducts(tx, gameId)).map((p) => p.id));
  const frozen = new Set(
    (await deps.games.readPlan(tx, gameId)).entries.flatMap((e) => [
      e.product_id,
      ...(e.renamed_to === null ? [] : [e.renamed_to]),
    ]),
  );
  return (productId) =>
    frozen.has(productId) || gone.has(productId) ? "FROZEN" : declared.has(productId) ? "ACTIVE" : "MISSING";
}

/** The album head's entity tag: its revision (ADR-0009 §1). */
export function albumEtag(album: Pick<AlbumRecord, "id" | "revision">): string {
  return etagOf(album.id, album.revision);
}

export function albumRef(album: Pick<AlbumRecord, "id" | "name">): ObjectRef {
  return { kind: "ALBUM", id: album.id, name: album.name };
}

export function notFound(albumId: string): AppError {
  return new AppError("NOT_FOUND", { detail: `册 ${albumId}` });
}

export function refusalError(refusal: Refusal): AppError {
  return new AppError(refusal.code, {
    ...(refusal.reason === undefined ? {} : { detail: refusal.reason }),
    ...(refusal.problems === undefined ? {} : { extensions: { problems: refusal.problems } }),
  });
}

export function issuesError(code: string, issues: readonly Issue[], detail?: string): AppError {
  return new AppError(code, {
    ...(detail === undefined ? {} : { detail }),
    errors: issues.map((i) => ({ pointer: jsonPointer([...i.path]), code: i.code, message: i.message })),
  });
}

/**
 * The album row of the game locked FOR UPDATE, after the steps every head write takes: 404, ALBUM_DELETED first, then
 * `If-Match` (optional for `validate_only` checks).
 */
export async function lockForWrite(
  tx: Tx,
  deps: Pick<AlbumsDeps, "store">,
  gameId: string,
  albumId: string,
  ifMatch: string | undefined,
  options: { readonly optional?: boolean } = {},
): Promise<AlbumRecord> {
  const album = await deps.store.lock(tx, gameId, albumId, "UPDATE");
  if (album === undefined) throw notFound(albumId);
  if (album.deleted_at !== null) throw new AppError("ALBUM_DELETED");
  checkIfMatch(ifMatch, albumEtag(album), options.optional === true ? { optional: true } : {});
  return album;
}

/** The business fields of an album head for the audit record. */
export function auditHead(album: AlbumRecord): Record<string, unknown> {
  return {
    name: album.name,
    state: album.state,
    revision: album.revision,
    deleted_at: album.deleted_at?.toISOString() ?? null,
  };
}
