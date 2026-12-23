// The play module (ADR-0012 §1, ADR-0029): play shares (P1–P3), the read-only play gateway (W1–W3, route group
// `play-gateway`) and the player list (G8). Depends on `items` (the shared item, its content and sources) and `games`
// (the `Product` schema and projection the gateway hands out). Static hosting of player builds, the build checks and the LAN listener
// are the host's (apps/server): they are about processes, not about shares.
import type { GamesService } from "@erp4/mod-games";
import type { ItemsService } from "@erp4/mod-items";
import {
  type Audit,
  type Database,
  defineModule,
  type FrozenRegistry,
  newId,
  type ObjectStorage,
} from "@erp4/platform";
import { createShare } from "./application/commands/create-share.ts";
import { revokeShare } from "./application/commands/revoke-share.ts";
import { type PlayAddresses, type PlayDeps, requireGame } from "./application/deps.ts";
import { gatewayToken, shareContext, sharedContent, sharedSource } from "./application/gateway.ts";
import { listPlayers, listShares } from "./application/queries.ts";
import { PLAY_ERRORS } from "./contract/errors.ts";
import { PLAY_MODULE_ID } from "./contract/index.ts";
import { playGameData } from "./infrastructure/game-data.ts";
import { shareStore } from "./infrastructure/share-store.ts";
import { type PlayUseCases, playRoutes } from "./interface/routes.ts";

export type { PlayAddresses } from "./application/deps.ts";

export interface PlayPartsOptions {
  readonly registry: FrozenRegistry;
  readonly database: Pick<Database, "transaction">;
  readonly storage: Pick<ObjectStorage, "openStream">;
  readonly audit: Audit;
  readonly items: PlayDeps["items"];
  readonly games: PlayDeps["games"];
  readonly addresses: PlayAddresses | undefined;
  /** The clock shares are created, judged and listed by; the system clock by default. */
  readonly now?: () => Date;
}

/** The wired parts: use-case dependencies, use cases and routes (tests use the same). */
export function playParts(options: PlayPartsOptions) {
  const deps: PlayDeps = {
    store: shareStore(),
    items: options.items,
    games: options.games,
    storage: options.storage,
    registry: options.registry,
    audit: options.audit,
    newId,
    now: options.now ?? (() => new Date()),
    addresses: options.addresses,
  };
  const useCases: PlayUseCases = {
    requireGame: (gameId) => void requireGame(deps, gameId),
    players: (gameId, query) => listPlayers(deps, gameId, query),
    create: (tx, gameId, input) => createShare(tx, deps, gameId, input),
    list: (tx, gameId, query) => listShares(tx, deps, gameId, query),
    revoke: (tx, gameId, shareId) => revokeShare(tx, deps, gameId, shareId),
    token: gatewayToken,
    context: (tx, token) => shareContext(tx, deps, token),
    content: (tx, token) => sharedContent(tx, deps, token),
    source: (tx, token, role, position) => sharedSource(tx, deps, token, role, position),
  };
  const routes = playRoutes({ database: options.database, storage: options.storage, useCases });
  return { deps, useCases, routes };
}

/**
 * The play module bound to the player addresses. Only the api process knows them (`ERP4_API_URL`, the LAN public
 * host) and binds them through the host (`assembleHost({ play })`); without them (worker, offline export) creating a
 * share fails loudly.
 */
export function createPlayModule(addresses?: PlayAddresses) {
  return defineModule({
    name: PLAY_MODULE_ID,
    depends: ["games", "items"],
    errors: PLAY_ERRORS,
    build: (ctx) => ({
      routes: playParts({
        registry: ctx.registry,
        database: ctx.platform.database,
        storage: ctx.platform.storage,
        audit: ctx.platform.audit,
        items: ctx.use<ItemsService>("items"),
        games: ctx.use<GamesService>("games"),
        addresses,
      }).routes,
      gameData: [playGameData()],
    }),
  });
}

export const playModule = createPlayModule();
