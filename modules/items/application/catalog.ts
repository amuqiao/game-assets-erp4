// One game's products as items see them: the declarations in the code (active), then the registered products that
// left it (their last declaration, from the games service), so items of a deactivated product stay readable.
import type { GamesService, LeftProduct } from "@erp4/mod-games";
import { AppError, type FrozenRegistry, type Tx } from "@erp4/platform";
import { type GameDeclaration, hasProductGrades, type ProductDeclaration } from "@erp4/sdk";
import { type Catalog, catalogOf, type ProductSpec } from "../domain/products.ts";

export function declaredSpec(product: ProductDeclaration): ProductSpec {
  return {
    id: product.id,
    active: true,
    grading: hasProductGrades(product),
    review_required: product.review_required === true,
    review_tags: product.review_tags,
    title_attribute: product.title_attribute,
    attributes: product.attributes.map((a) => ({
      name: a.name,
      type: a.type,
      item_type: a.item_type ?? null,
      constraints: a.constraints ?? {},
      enum_values: a.enum_values?.map((e) => e.value) ?? null,
      required: a.required,
    })),
    media: { content: product.media.content, report: product.media.report ?? [] },
    sources: (product.sources ?? []).map((s) => ({
      role: s.role,
      product: s.product,
      required: s.required,
      many: s.many ?? null,
      required_on_restore: s.required_on_restore ?? false,
    })),
  };
}

function deactivatedSpec(product: LeftProduct): ProductSpec {
  return {
    id: product.id,
    active: false,
    grading: hasProductGrades(product),
    review_required: product.review_required === true,
    review_tags: product.review_tags,
    title_attribute: product.title_attribute,
    attributes: product.attributes.map((a) => ({
      name: a.name,
      type: a.type,
      item_type: a.item_type,
      constraints: a.constraints,
      enum_values: a.enum_values?.map((e) => e.value) ?? null,
      required: a.required,
    })),
    media: { content: product.media.content, report: product.media.report ?? [] },
    sources: product.sources.map((s) => ({
      role: s.role,
      product: s.product_id,
      required: s.required,
      many: s.many,
      required_on_restore: s.required_on_restore,
    })),
  };
}

export interface Catalogs {
  /** The game's declaration; GAME_NOT_FOUND when the host does not run it. */
  game(gameId: string): GameDeclaration;
  /** Declared and deactivated products of the game. */
  load(tx: Tx, gameId: string): Promise<Catalog>;
  /** Shares the products' registration rows and refuses a frozen one (PRODUCT_FROZEN, ADR-0043 §4). */
  lockProducts(tx: Tx, gameId: string, productIds: readonly string[]): Promise<void>;
}

export function catalogs(
  registry: FrozenRegistry,
  games: Pick<GamesService, "leftProducts" | "lockProducts">,
): Catalogs {
  const game = (gameId: string): GameDeclaration => {
    const declaration = registry.game(gameId);
    if (declaration === undefined) throw new AppError("GAME_NOT_FOUND", { detail: gameId });
    return declaration;
  };
  return {
    game,
    async load(tx, gameId) {
      const declared = game(gameId).products.map(declaredSpec);
      const gone = (await games.leftProducts(tx, gameId)).map(deactivatedSpec);
      return catalogOf(gameId, [...declared, ...gone]);
    },
    lockProducts: (tx, gameId, productIds) => games.lockProducts(tx, gameId, productIds),
  };
}
