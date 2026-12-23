// Allocators and exporters a game's albums can use (ADR-0026 §3, §5, ADR-0040 G6 / G7): the platform's items first —
// `recommended_first` (every product) and the generic ZIP — then the game's in declaration order; and the default
// allocator rule applied at admission.
import { AppError } from "@erp4/platform";
import type { AllocationInput, AllocatorDeclaration, ExporterDeclaration, GameDeclaration } from "@erp4/sdk";
import { contractAlbumSlots } from "@erp4/sdk";
import type { Allocator, Exporter } from "../contract/schemas.ts";
import { RECOMMENDED_FIRST, recommendedFirst } from "../domain/allocation.ts";
import { GENERIC_FORMAT } from "../domain/export.ts";
import { ASSET_PACK, ASSET_PACK_EXPORTER, assetPackExporter } from "./asset-pack.ts";

/** The platform allocator: `products = []` means every product. */
export const recommendedFirstAllocator: AllocatorDeclaration = {
  id: RECOMMENDED_FIRST,
  title: "推荐优先",
  description: "每格取该产品推荐的件优先、再取最新的件，不重复用件；没有候选的格留空",
  products: [],
  allocate: (input: AllocationInput) => ({
    assignments: recommendedFirst(
      input.slots.flatMap((slot) =>
        slot.cells.map((c) => ({ cell_id: c.cell_id, product_id: c.product, item_id: c.item_id, target: c.target })),
      ),
      input.candidates,
    ),
  }),
};

export const GENERIC_EXPORTER = {
  format: GENERIC_FORMAT,
  title: "通用 ZIP",
  description: "清单（册名、修订号、发布时间、按顺序的册位 → 格 → 件）与每件原件",
} as const;

/** Whether an allocator fills a product (the platform's covers every product). */
export function covers(allocator: Pick<AllocatorDeclaration, "products">, productId: string): boolean {
  return allocator.products.length === 0 || allocator.products.includes(productId);
}

export function allocatorsOf(game: GameDeclaration): readonly AllocatorDeclaration[] {
  return [recommendedFirstAllocator, ...(game.allocators ?? [])];
}

/** The allocator named `id`; ALLOCATOR_NOT_FOUND (422) otherwise. */
export function allocatorOf(game: GameDeclaration, id: string): AllocatorDeclaration {
  const allocator = allocatorsOf(game).find((a) => a.id === id);
  if (allocator === undefined) throw new AppError("ALLOCATOR_NOT_FOUND", { detail: id });
  return allocator;
}

/**
 * The default rule (ADR-0026 §3): when every product the album asks for has the same default allocator, that one;
 * otherwise (no product, a product without default, defaults that differ) the platform's `recommended_first`.
 */
export function defaultAllocator(game: GameDeclaration, products: readonly string[]): AllocatorDeclaration {
  const defaults = [...new Set(products)].map((p) => game.allocators?.find((a) => a.default === true && covers(a, p)));
  const first = defaults[0];
  if (first !== undefined && defaults.every((d) => d === first)) return first;
  return recommendedFirstAllocator;
}

/** Whether `format` is one of the platform's (the generic ZIP, the asset pack) or one of the game's exporters. */
export function hasExporter(game: GameDeclaration, format: string): boolean {
  return (
    format === GENERIC_FORMAT || format === ASSET_PACK || game.exporters?.some((e) => e.format === format) === true
  );
}

/**
 * The exporter for `format`: null for the platform's generic ZIP, the platform's `asset-pack` over the game's products,
 * or the game's own; EXPORTER_NOT_FOUND (422) otherwise.
 */
export function exporterOf(game: GameDeclaration, format: string): ExporterDeclaration | null {
  if (format === GENERIC_FORMAT) return null;
  if (format === ASSET_PACK) return assetPackExporter(game);
  const exporter = game.exporters?.find((e) => e.format === format);
  if (exporter === undefined) throw new AppError("EXPORTER_NOT_FOUND", { detail: format });
  return exporter;
}

export function allocatorRows(game: GameDeclaration): Allocator[] {
  return allocatorsOf(game).map((a) => ({
    id: a.id,
    title: a.title,
    description: a.description,
    origin: a === recommendedFirstAllocator ? "PLATFORM" : "GAME",
    product_ids: [...a.products],
    default: a.default === true,
  }));
}

export function exporterRows(game: GameDeclaration): Exporter[] {
  return [
    { ...GENERIC_EXPORTER, origin: "PLATFORM" as const },
    {
      ...ASSET_PACK_EXPORTER,
      origin: "PLATFORM" as const,
      products: game.products.filter((p) => p.delivery || p.delivery_roles).map((p) => p.id),
      ...(game.asset_contracts?.length
        ? {
            contracts: game.asset_contracts.map((contract) => ({
              digest: contract.digest,
              id: contract.definition.id,
              version: contract.definition.version,
              slots: contractAlbumSlots(contract).map(({ name, product_id }) => ({ name, product_id })),
            })),
          }
        : {}),
    },
    ...(game.exporters ?? []).map((e) => ({
      format: e.format,
      ...(e.products ? { products: [...e.products] } : {}),
      title: e.title,
      description: e.description,
      origin: "GAME" as const,
    })),
  ];
}

/**
 * Names a game may not take because the platform's items use them (checked once at assembly, all at once): its
 * allocator ids and its export formats.
 */
export function reservedNameProblems(games: readonly GameDeclaration[]): string[] {
  return games.flatMap((game) => [
    ...(game.allocators ?? [])
      .filter((a) => a.id === RECOMMENDED_FIRST)
      .map((a) => `game ${game.id} allocator "${a.id}": the id is the platform's`),
    ...(game.exporters ?? [])
      .filter((e) => e.format === GENERIC_FORMAT || e.format === ASSET_PACK)
      .map((e) => `game ${game.id} exporter "${e.format}": the format is the platform's`),
  ]);
}

export function unsupportedProduct(game: GameDeclaration, format: string, products: readonly string[]) {
  const allowed = game.exporters?.find((e) => e.format === format)?.products;
  return allowed ? products.find((id) => !allowed.includes(id)) : undefined;
}
