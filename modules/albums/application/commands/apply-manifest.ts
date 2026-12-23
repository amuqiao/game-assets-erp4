// A20 (ADR-0042 §10, ADR-0040 A20): a game repository's slot manifest creates or updates the album bound to its pack.
// The diff is one pure function (`planManifest`), so `validate_only` and the real application answer the same. Steps:
// the request's shape and the game's products → the digest → the album of the pack locked (the advisory lock makes two
// first applications meet) → the album's state and the client's `base_digest` → the diff → write (revision +1) or
// nothing at all when there is no difference.
import { AppError, type Tx } from "@erp4/platform";
import { canonicalJson, contractPositions, PACK_KEY, type SlotManifest, slotManifestDigest } from "@erp4/sdk";
import type { z } from "zod";
import { ALBUM_LIMITS } from "../../contract/schemas.ts";
import type { Issue } from "../../domain/issues.ts";
import {
  type ExistingSlot,
  type IncomingSlot,
  isEmptyDiff,
  type ManifestDiff,
  type ManifestPlan,
  manifestNameIssues,
  pairSlots,
  planManifest,
} from "../../domain/manifest.ts";
import { ASSET_PACK, deliveryProductIssues, deliverySlotNameIssues } from "../asset-pack.ts";
import { type AlbumsDeps, albumRef, auditHead, issuesError, productStatusOf, requireGame } from "../deps.ts";
import { albumEntryIssue, hasExporter, unsupportedProduct } from "../operators.ts";
import type { AlbumRecord, CellRecord, SlotRecord } from "../ports.ts";
import { unmetCells } from "../spec.ts";

/** A20's body as the interface parsed it (`ManifestApplication`). */
export interface ManifestRequest {
  readonly exporter: string;
  readonly base_digest?: string | undefined;
  readonly manifest: {
    readonly format: string;
    readonly game_id: string;
    readonly pack: string;
    readonly contract_digest?: string | undefined;
    readonly slots: readonly {
      readonly name: string;
      readonly renamed_from?: string | undefined;
      readonly product_id: string;
      readonly title?: string | undefined;
      readonly brief?: string | undefined;
      readonly target?: string | undefined;
      readonly part?: string | null | undefined;
      readonly variant?: number | undefined;
      readonly spec: Record<string, unknown>;
    }[];
  };
}

export type ManifestOutcome =
  | { readonly kind: "CHECKED"; readonly digest: string; readonly diff: ManifestDiff }
  | {
      readonly kind: "WRITTEN";
      readonly album: AlbumRecord;
      readonly digest: string;
      readonly diff: ManifestDiff;
      readonly created: boolean;
    };

/** Why a zod issue of a spec is reported: the field-error code the client reads. */
function specIssues(index: number, error: z.ZodError): Issue[] {
  return error.issues.map((i) => ({
    path: ["manifest", "slots", index, "spec", ...i.path.map((p) => (typeof p === "symbol" ? String(p) : p))],
    code:
      i.code === "unrecognized_keys"
        ? "UNKNOWN_FIELD"
        : i.code === "invalid_type"
          ? "TYPE_MISMATCH"
          : i.code === "too_small" || i.code === "too_big"
            ? "OUT_OF_RANGE"
            : "NOT_ALLOWED",
    message: i.message,
  }));
}

/** The manifest's slots with their specs parsed by the products' schemas; every problem at once with its pointer. */
function incomingSlots(deps: AlbumsDeps, gameId: string, request: ManifestRequest, status: (id: string) => string) {
  const game = requireGame(deps, gameId);
  const issues: Issue[] = [];
  const slots: IncomingSlot[] = [];
  const contract = game.asset_contracts?.find((c) => c.digest === request.manifest.contract_digest);
  const declared = new Map(
    contract ? contractPositions(contract, game.products).map(({ slot: s }) => [s.name, s] as const) : [],
  );
  for (const name of declared.keys()) {
    if (!request.manifest.slots.some((s) => s.name === name))
      issues.push({ path: ["manifest", "slots"], code: "NOT_ALLOWED", message: `缺少合同必需位置「${name}」` });
  }
  for (const [i, slot] of request.manifest.slots.entries()) {
    const product = game.products.find((p) => p.id === slot.product_id);
    if (product === undefined || status(slot.product_id) === "MISSING")
      throw new AppError("PRODUCT_NOT_FOUND", { detail: slot.product_id });
    if (status(slot.product_id) === "FROZEN") throw new AppError("PRODUCT_FROZEN", { detail: slot.product_id });
    if (product.slot_spec === undefined) {
      issues.push({
        path: ["manifest", "slots", i, "product_id"],
        code: "NOT_ALLOWED",
        message: `产品 ${slot.product_id} 没有声明槽位规格`,
      });
      continue;
    }
    // A20 与界面一致，登记槽的规格由游戏决定，不能借清单夹带具体选件的属性。
    const expected = declared.get(slot.name);
    if (
      expected &&
      (slot.product_id !== expected.product_id ||
        (slot.target ?? slot.name) !== (expected.target ?? expected.name) ||
        (slot.variant ?? 1) !== (expected.variant ?? 1) ||
        (slot.part ?? null) !== (expected.part ?? null) ||
        canonicalJson(slot.spec) !== canonicalJson(expected.spec))
    ) {
      issues.push({
        path: ["manifest", "slots", i],
        code: "NOT_ALLOWED",
        message: "登记槽的产品、目标与规格必须与合同一致",
      });
      continue;
    }
    const parsed = product.slot_spec.schema.safeParse(slot.spec);
    if (!parsed.success) {
      issues.push(...specIssues(i, parsed.error));
      continue;
    }
    slots.push({
      name: slot.name,
      renamed_from: slot.renamed_from,
      product_id: slot.product_id,
      title: slot.title,
      brief: slot.brief,
      target: slot.target ?? slot.name,
      part: slot.part ?? null,
      variant: slot.variant ?? 1,
      // The parsed value: the stored spec is what the product's schema means, not stray members of the upload.
      spec: parsed.data as Record<string, unknown>,
    });
  }
  return { issues, slots };
}

/** The slots of the bound album with their one cell each (a bound album keeps that shape, A6 refuses the rest). */
function existingSlots(slots: readonly SlotRecord[], cells: readonly CellRecord[]): ExistingSlot[] {
  return slots.map((s) => {
    const own = cells.filter((c) => c.slot_id === s.id);
    const [cell] = own;
    if (own.length !== 1 || cell === undefined)
      throw new Error(`Slot ${s.id} of a manifest-bound album has ${own.length} cells, expected one`);
    return {
      id: s.id,
      name: s.name,
      position: s.position,
      spec: s.spec,
      state: s.state,
      title: s.title,
      brief: s.brief,
      target: s.target,
      part: s.part,
      variant: s.variant,
      cell: { id: cell.id, product_id: cell.product_id, item_id: cell.item_id },
    };
  });
}

export async function applyManifest(
  tx: Tx,
  deps: AlbumsDeps,
  gameId: string,
  request: ManifestRequest,
  options: { readonly validateOnly: boolean; readonly name?: string },
): Promise<ManifestOutcome> {
  const game = requireGame(deps, gameId);
  const { manifest } = request;
  if (manifest.game_id !== gameId)
    throw issuesError("VALIDATION_FAILED", [
      {
        path: ["manifest", "game_id"],
        code: "NOT_ALLOWED",
        message: `清单属于游戏 ${manifest.game_id}，不是 ${gameId}`,
      },
    ]);
  if (!hasExporter(game, request.exporter)) throw new AppError("EXPORTER_NOT_FOUND", { detail: request.exporter });
  if (manifest.slots.length > ALBUM_LIMITS.slots)
    throw new AppError("ALBUM_LIMIT_EXCEEDED", {
      detail: `清单有 ${manifest.slots.length} 个槽，上限 ${ALBUM_LIMITS.slots}`,
    });
  const issue = albumEntryIssue(game, request.exporter, manifest.contract_digest, "manifest");
  if (issue) throw issuesError("VALIDATION_FAILED", [issue]);
  const unsupported = unsupportedProduct(
    game,
    request.exporter,
    manifest.slots.map((s) => s.product_id),
  );
  if (unsupported)
    throw issuesError("VALIDATION_FAILED", [
      { path: ["slots"], code: "NOT_ALLOWED", message: "该册无法交付产品 " + unsupported },
    ]);
  const shape: Issue[] = [];
  if (!PACK_KEY.test(manifest.pack))
    shape.push({
      path: ["manifest", "pack"],
      code: "NOT_ALLOWED",
      message: "包键只能用小写字母、数字与 . _ -，最长 64",
    });
  shape.push(...manifestNameIssues(manifest.slots));
  if (request.exporter === ASSET_PACK)
    // Delivered as an asset pack (ADR-0044 §7): slot names are delivery keys, products must declare a mapping.
    shape.push(
      ...deliverySlotNameIssues(
        manifest.slots.map((s) => ({ name: s.name, checked: true })),
        (i) => ["manifest", "slots", i, "name"],
      ),
      ...deliveryProductIssues(
        game,
        manifest.slots.map((s, i) => ({
          name: s.name,
          product_id: s.product_id,
          path: ["manifest", "slots", i, "product_id"],
        })),
        game.asset_contracts?.find((c) => c.digest === manifest.contract_digest),
      ),
    );
  const status = await productStatusOf(tx, deps, gameId);
  const { issues, slots: incoming } = incomingSlots(deps, gameId, request, status);
  shape.push(...issues);
  if (shape.length > 0) throw issuesError("VALIDATION_FAILED", shape);

  const computed = slotManifestDigest(manifest as SlotManifest);
  const album = await deps.store.lockPack(tx, gameId, manifest.pack);
  if (
    (manifest.contract_digest !== undefined &&
      (request.exporter !== ASSET_PACK || !game.asset_contracts?.some((c) => c.digest === manifest.contract_digest))) ||
    (album && album.manifest?.contract_digest !== manifest.contract_digest)
  )
    throw issuesError("VALIDATION_FAILED", [
      {
        path: ["manifest", "contract_digest"],
        code: "NOT_ALLOWED",
        message: "合同未登记或与原册不符，请按游戏合同新建素材册",
      },
    ]);
  if (album !== undefined) {
    if (album.deleted_at !== null) throw new AppError("ALBUM_DELETED");
    if (album.state === "PUBLISHED") throw new AppError("ALBUM_PUBLISHED");
    if (album.exporter !== request.exporter)
      throw new AppError("ALBUM_EXPORTER_MISMATCH", { detail: `册的导出器是 ${album.exporter}` });
    if (request.base_digest === undefined && !options.validateOnly)
      throw new AppError("PRECONDITION_REQUIRED", { detail: "已存在的册要带 base_digest" });
    if (request.base_digest !== undefined && request.base_digest !== album.manifest?.digest)
      throw new AppError("ALBUM_MANIFEST_DIGEST_MISMATCH");
  } else if (request.base_digest !== undefined)
    throw new AppError("ALBUM_MANIFEST_DIGEST_MISMATCH", { detail: "这个包还没有册" });

  if (album === undefined)
    return createBound(tx, deps, gameId, request, incoming, computed, options.validateOnly, options.name);
  return updateBound(tx, deps, album, incoming, computed, options.validateOnly);
}

async function createBound(
  tx: Tx,
  deps: AlbumsDeps,
  gameId: string,
  request: ManifestRequest,
  incoming: readonly IncomingSlot[],
  digest: string,
  validateOnly: boolean,
  name?: string,
): Promise<ManifestOutcome> {
  const plan = planManifest([], pairSlots([], incoming), new Set(), deps.newId);
  if (validateOnly) return { kind: "CHECKED", digest, diff: plan.diff };
  const album = await deps.store.insert(tx, {
    id: deps.newId(),
    game_id: gameId,
    name: name ?? request.manifest.pack,
    exporter: request.exporter,
    manifest: {
      pack: request.manifest.pack,
      digest,
      ...(request.manifest.contract_digest ? { contract_digest: request.manifest.contract_digest } : {}),
    },
    slots: plan.addedSlots,
    cells: plan.addedCells.map((c) => ({ ...c, item_id: null })),
  });
  await deps.audit.record(tx, {
    object: albumRef(album),
    action: "ALBUM_APPLY_MANIFEST",
    after: { ...auditHead(album), exporter: album.exporter, manifest_digest: digest, diff: plan.diff },
  });
  return { kind: "WRITTEN", album, digest, diff: plan.diff, created: true };
}

async function updateBound(
  tx: Tx,
  deps: AlbumsDeps,
  album: AlbumRecord,
  incoming: readonly IncomingSlot[],
  computed: string,
  validateOnly: boolean,
): Promise<ManifestOutcome> {
  const [slotRows, cellRows] = [await deps.store.slots(tx, album.id), await deps.store.cells(tx, album.id)];
  const existing = existingSlots(slotRows, cellRows);
  const pairing = pairSlots(existing, incoming);
  // Placed items are judged against the conditions of the incoming spec (only where the product stays the same).
  const unmet = await unmetCells(
    tx,
    deps,
    album.game_id,
    pairing.pairs.map((p) => ({ id: p.slot.id, spec: p.incoming.spec })),
    pairing.pairs.flatMap((p) =>
      p.slot.cell.item_id === null || p.slot.cell.product_id !== p.incoming.product_id
        ? []
        : [
            {
              cell_id: p.slot.cell.id,
              slot_id: p.slot.id,
              product_id: p.slot.cell.product_id,
              item_id: p.slot.cell.item_id,
            },
          ],
    ),
  );
  const plan = planManifest(existing, pairing, unmet, deps.newId);
  const held = album.manifest?.digest as string;
  // An empty diff writes nothing, so the album keeps the digest it holds and that is what the client sends next time.
  if (isEmptyDiff(plan.diff))
    return validateOnly
      ? { kind: "CHECKED", digest: held, diff: plan.diff }
      : { kind: "WRITTEN", album, digest: held, diff: plan.diff, created: false };
  if (validateOnly) return { kind: "CHECKED", digest: computed, diff: plan.diff };
  return { kind: "WRITTEN", ...(await write(tx, deps, album, plan, computed)), created: false };
}

async function write(tx: Tx, deps: AlbumsDeps, album: AlbumRecord, plan: ManifestPlan, digest: string) {
  await deps.store.updateSlots(tx, album.id, plan.updates);
  await deps.store.removeCells(tx, album.id, plan.removedCellIds);
  await deps.store.addSlots(
    tx,
    album.id,
    plan.addedSlots,
    plan.addedCells.map((c) => ({ ...c, item_id: null })),
  );
  const written = await deps.store.update(tx, album.id, { manifest_digest: digest });
  await deps.audit.record(tx, {
    object: albumRef(written),
    action: "ALBUM_APPLY_MANIFEST",
    before: { ...auditHead(album), manifest_digest: album.manifest?.digest ?? null },
    after: { ...auditHead(written), manifest_digest: digest, diff: plan.diff },
  });
  return { album: written, digest, diff: plan.diff };
}
