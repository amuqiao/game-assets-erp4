// Reads of the registry resources (G1–G3). Lists are the whole set in declaration order, paged with page/page_size
// only (ADR-0040 §1.2): no filters, search or sort; the workbench filters locally.
import {
  AppError,
  type FrozenRegistry,
  type Page,
  type PageQuery,
  pageOffset,
  pageResult,
  type Tx,
} from "@erp4/platform";
import type { GameDeclaration } from "@erp4/sdk";
import type { DeactivatedProduct } from "../contract/index.ts";
import type { JobCatalog, ProductRegistrations } from "./ports.ts";
import {
  type GameView,
  gameView,
  type JobTypeView,
  jobTypeView,
  type ProductView,
  productDeclarationView,
} from "./projection.ts";
import type { ErrorCodeView, PresetView } from "./views.ts";

export function pageOfAll<T>(all: readonly T[], query: PageQuery): Page<T> {
  const offset = pageOffset(query);
  return pageResult(all.slice(offset, offset + query.page_size), all.length, query);
}

export function requireGame(registry: FrozenRegistry, gameId: string): GameDeclaration {
  const game = registry.game(gameId);
  if (game === undefined) throw new AppError("GAME_NOT_FOUND", { detail: gameId });
  return game;
}

export function listGames(registry: FrozenRegistry, query: PageQuery): Page<GameView> {
  return pageOfAll(registry.games.map(gameView), query);
}

/**
 * Declared products first (fresh from the code, active), then registered products that left the code, with the last
 * declaration they had and their deactivation time.
 */
export async function listProducts(
  tx: Tx,
  registry: FrozenRegistry,
  registrations: ProductRegistrations,
  gameId: string,
  query: PageQuery,
): Promise<Page<ProductView>> {
  const game = requireGame(registry, gameId);
  const declared = new Set(game.products.map((p) => p.id));
  const active: ProductView[] = game.products.map((p) => ({ ...productDeclarationView(p), deactivated_at: null }));
  const gone: ProductView[] = (await registrations.listGame(tx, gameId))
    .filter((row) => !declared.has(row.product_id))
    .map((row) => ({
      ...row.declaration,
      deactivated_at: row.deactivated_at === null ? null : row.deactivated_at.toISOString(),
    }));
  return pageOfAll([...active, ...gone], query);
}

/** Registered products of the game that the code no longer declares (an unknown game has none). */
export async function deactivatedProducts(
  tx: Tx,
  registry: FrozenRegistry,
  registrations: ProductRegistrations,
  gameId: string,
): Promise<DeactivatedProduct[]> {
  const declared = new Set((registry.game(gameId)?.products ?? []).map((p) => p.id));
  return (await registrations.listGame(tx, gameId))
    .filter((row) => !declared.has(row.product_id))
    .map((row) => row.declaration);
}

/** The game's own types in declaration order, then the platform modules' types (every type no game declares). */
export function listJobTypes(
  registry: FrozenRegistry,
  catalog: JobCatalog,
  gameId: string,
  query: PageQuery,
): Page<JobTypeView> {
  const game = requireGame(registry, gameId);
  const types = new Map(catalog.types().map((t) => [t.type, t]));
  const gameTypes = new Set(registry.games.flatMap((g) => g.jobs.map((j) => j.type)));
  const own = game.jobs.map((declaration) => {
    const type = types.get(declaration.type);
    if (type === undefined) throw new Error(`The engine has no type ${declaration.type} declared by game ${game.id}`);
    return jobTypeView(type, game, declaration);
  });
  const platform = [...types.values()]
    .filter((t) => !gameTypes.has(t.type))
    .map((t) => jobTypeView(t, undefined, undefined));
  return pageOfAll([...own, ...platform], query);
}

/** The game's presets in declaration order (ADR-0025 §4); keys left to the user are listed in `fill`. */
export function listPresets(registry: FrozenRegistry, gameId: string, query: PageQuery): Page<PresetView> {
  const game = requireGame(registry, gameId);
  return pageOfAll(
    (game.presets ?? []).map((preset) => ({
      key: preset.key,
      title: preset.title,
      description: preset.description,
      job_type: preset.job_type,
      params: { ...preset.params },
      fill: [...(preset.fill ?? [])],
    })),
    query,
  );
}

/**
 * Error codes this game can meet (ADR-0008 §2): platform and module codes (`origin = PLATFORM`) and the game's own
 * (`GAME`), in registration order; other games' codes are left out.
 */
export function listErrorCodes(registry: FrozenRegistry, gameId: string, query: PageQuery): Page<ErrorCodeView> {
  const game = requireGame(registry, gameId);
  const prefixOf = (g: GameDeclaration) => `${g.errorPrefix}_`;
  const others = registry.games.filter((g) => g.id !== game.id).map(prefixOf);
  const own = prefixOf(game);
  const codes = registry.errors
    .list()
    .filter((e) => !others.some((prefix) => e.code.startsWith(prefix)))
    .map(
      (e): ErrorCodeView => ({
        code: e.code,
        status: e.status,
        title: e.title,
        hint: e.hint ?? null,
        retryable: e.retryable,
        origin: e.code.startsWith(own) ? "GAME" : "PLATFORM",
      }),
    );
  return pageOfAll(codes, query);
}
