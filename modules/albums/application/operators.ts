// Allocators and exporters a game's albums can use (ADR-0026 §3, §5, ADR-0040 G6 / G7): the platform's items first —
// `recommended_first` (every product) and the generic ZIP — then the game's in declaration order; and the default
// allocator rule applied at admission.
import { AppError } from "@erp4/platform";
import type { AllocationInput, AllocatorDeclaration, ExporterDeclaration, GameDeclaration } from "@erp4/sdk";
import { contractAlbumSlots } from "@erp4/sdk";
import type { Allocator, Exporter } from "../contract/schemas.ts";
import { RECOMMENDED_FIRST, recommendedFirst } from "../domain/allocation.ts";
import { GENERIC_FORMAT } from "../domain/export.ts";
import type { Issue } from "../domain/issues.ts";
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

/** 从游戏登记投影用途。正式组成员只有显式声明的主出口可以创建册。 */
export function albumKind(game: GameDeclaration, format: string): Exporter["album_kind"] {
  if (format === GENERIC_FORMAT) return "GENERAL";
  if (format === ASSET_PACK)
    return game.asset_contracts?.length
      ? "ASSETS"
      : game.products.some((p) => p.delivery || p.delivery_roles)
        ? "GENERAL"
        : null;
  const exporter = exporterOf(game, format);
  if (exporter === null) throw Error("Generic exporter resolved unexpectedly");
  return exporter.album_kind === undefined ? (exporter.release ? null : "GENERAL") : exporter.album_kind;
}

/** 手工新建和清单预检、写入必须使用同一个用途判定。 */
export function albumEntryIssue(
  game: GameDeclaration,
  format: string,
  digest: string | undefined,
  via: "form" | "manifest",
): Issue | null {
  const kind = albumKind(game, format);
  if (kind === null)
    return { path: ["exporter"], code: "NOT_ALLOWED", message: "该格式不可单独建册，请选择已登记的册用途" };
  if (kind === "ASSETS" && !digest)
    return {
      path: via === "manifest" ? ["manifest", "contract_digest"] : ["contract_digest"],
      code: "REQUIRED",
      message: "请选择素材合同，由合同创建必需位置",
    };
  return null;
}

export function exporterRows(game: GameDeclaration): Exporter[] {
  return [
    { ...GENERIC_EXPORTER, album_kind: albumKind(game, GENERIC_FORMAT), origin: "PLATFORM" as const },
    {
      ...ASSET_PACK_EXPORTER,
      album_kind: albumKind(game, ASSET_PACK),
      origin: "PLATFORM" as const,
      products: game.products.filter((p) => p.delivery || p.delivery_roles).map((p) => p.id),
      ...(game.asset_contracts?.length
        ? {
            contracts: game.asset_contracts.map((contract) => ({
              digest: contract.digest,
              id: contract.definition.id,
              version: contract.definition.version,
              slots: contractAlbumSlots(contract).map(({ name, product_id }) => {
                const selection = contract.definition.selections.find((s) => s.position === name);
                if (!selection) throw Error("Missing contract selection");
                return {
                  name,
                  product_id,
                  outputs: Object.entries(selection.outputs).map(([role, key]) => {
                    const leaf = contract.definition.slots.find((s) => s.name === key);
                    if (!leaf) throw Error("Missing contract output");
                    return { role, key, product_id: leaf.product_id, spec: { ...leaf.spec } };
                  }),
                };
              }),
            })),
          }
        : {}),
    },
    ...(game.exporters ?? []).map((e) => ({
      format: e.format,
      album_kind: albumKind(game, e.format),
      ...(e.release ? { release_formats: [...e.release.formats] } : {}),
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
    ...(game.exporters ?? []).flatMap((e) => {
      if (e.album_kind === "LEVELS" && (!e.release || !e.products?.length))
        return [`game ${game.id} exporter "${e.format}": level albums need an explicit release group and products`];
      if (e.release && e.album_kind === "GENERAL")
        return [`game ${game.id} exporter "${e.format}": released albums cannot be general`];
      if (e.release) {
        const primary = e.release.formats.filter(
          (format) => game.exporters?.find((p) => p.format === format)?.album_kind === "LEVELS",
        );
        if (primary.length === 0)
          return [`game ${game.id} exporter "${e.format}": a release group has no album entry point`];
        if (primary.length > 1)
          return [`game ${game.id} exporter "${e.format}": a release group has multiple album entry points`];
      }
      return [];
    }),
    ...(game.exporters ?? []).flatMap((e) => {
      const group = e.release;
      if (!group) return [];
      const formats = group.formats;
      const valid =
        group.version.trim().length > 0 &&
        formats.includes(e.format) &&
        new Set(formats).size === formats.length &&
        formats.every((format) => {
          const peer = game.exporters?.find((f) => f.format === format);
          return (
            peer?.release?.version === group.version &&
            JSON.stringify(peer.release.formats) === JSON.stringify(formats) &&
            JSON.stringify(peer.products) === JSON.stringify(e.products)
          );
        });
      return valid ? [] : [`game ${game.id} exporter "${e.format}": inconsistent release group`];
    }),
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
