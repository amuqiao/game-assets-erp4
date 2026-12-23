// A2 (ADR-0026 §1–§2): a new draft with its slots expanded into empty cells. The structure is checked by the same rule
// as `:set-slots` (every slot is new, so a deactivated product cannot be asked for at all).

import type { Tx } from "@erp4/platform";
import { contractAlbumSlots } from "@erp4/sdk";
import { ALBUM_LIMITS } from "../../contract/schemas.ts";
import { checkStructure, expandStructure, type SlotInput } from "../../domain/structure.ts";
import { ASSET_PACK, deliveryProductIssues, deliverySlotNameIssues } from "../asset-pack.ts";
import { type AlbumsDeps, albumRef, auditHead, issuesError, productStatusOf, requireGame } from "../deps.ts";
import { albumKind, exporterOf, unsupportedProduct } from "../operators.ts";
import type { AlbumRecord } from "../ports.ts";
import { applyManifest } from "./apply-manifest.ts";

export interface CreateAlbumInput {
  readonly name: string;
  /** The delivery exporter's format (`zip` is the platform's). */
  readonly exporter: string;
  readonly contract_digest?: string | undefined;
  readonly slots?: readonly Omit<SlotInput, "id">[] | undefined;
}

export async function createAlbum(
  tx: Tx,
  deps: AlbumsDeps,
  gameId: string,
  input: CreateAlbumInput,
): Promise<AlbumRecord> {
  const game = requireGame(deps, gameId);
  exporterOf(game, input.exporter);
  const kind = albumKind(game, input.exporter);
  if (kind === null)
    throw issuesError("VALIDATION_FAILED", [
      { path: ["exporter"], code: "NOT_ALLOWED", message: "该格式只用于下载交付包，请选择册的主交付用途" },
    ]);
  if (kind === "ASSETS" && !input.contract_digest)
    throw issuesError("VALIDATION_FAILED", [
      { path: ["contract_digest"], code: "REQUIRED", message: "请选择素材合同，由合同创建必需位置" },
    ]);
  if (input.contract_digest) {
    const contract = game.asset_contracts?.find((c) => c.digest === input.contract_digest);
    if (!contract || input.exporter !== ASSET_PACK || input.slots !== undefined)
      throw issuesError("VALIDATION_FAILED", [
        { path: ["contract_digest"], code: "NOT_ALLOWED", message: "请选择本游戏的素材合同，由合同创建必需册位" },
      ]);
    const result = await applyManifest(
      tx,
      deps,
      gameId,
      {
        exporter: ASSET_PACK,
        manifest: {
          game_id: gameId,
          format: "erp4.slot-manifest/1",
          pack: "assets." + deps.newId(),
          contract_digest: contract.digest,
          slots: contractAlbumSlots(contract).map((s) => ({ ...s, spec: { ...s.spec } })),
        },
      },
      { validateOnly: false, name: input.name },
    );
    if (result.kind !== "WRITTEN" || !result.created) throw Error("Expected a new contract album");
    return result.album;
  }
  const slots = input.slots ?? [];
  const unsupported = unsupportedProduct(
    game,
    input.exporter,
    slots.flatMap((s) => s.requirements.map((r) => r.product_id)),
  );
  if (unsupported)
    throw issuesError("VALIDATION_FAILED", [
      { path: ["slots"], code: "NOT_ALLOWED", message: "该册无法交付产品 " + unsupported },
    ]);
  const refusal = checkStructure(
    slots,
    { slotIds: new Set(), cells: [] },
    await productStatusOf(tx, deps, gameId),
    ALBUM_LIMITS,
  );
  if (refusal !== null) throw issuesError(refusal.code, refusal.issues, refusal.detail);
  if (input.exporter === ASSET_PACK) {
    // Delivered as an asset pack (ADR-0044 §7): slot names are delivery keys, products must declare a mapping.
    const issues = [
      ...deliverySlotNameIssues(
        slots.map((s) => ({ name: s.name, checked: true })),
        (i) => ["slots", i, "name"],
      ),
      ...deliveryProductIssues(
        game,
        slots.flatMap((s, i) =>
          s.requirements.map((r, j) => ({
            product_id: r.product_id,
            path: ["slots", i, "requirements", j, "product_id"],
          })),
        ),
      ),
    ];
    if (issues.length > 0) throw issuesError("VALIDATION_FAILED", issues, "册位不能作为素材包交付");
  }
  const structure = expandStructure(slots, deps.newId);
  const album = await deps.store.insert(tx, {
    id: deps.newId(),
    game_id: gameId,
    name: input.name,
    exporter: input.exporter,
    slots: structure.slots,
    cells: structure.cells.map((c) => ({ ...c, item_id: null })),
  });
  await deps.audit.record(tx, {
    object: albumRef(album),
    action: "ALBUM_CREATE",
    after: {
      ...auditHead(album),
      exporter: album.exporter,
      slots: slots.map((s) => ({ name: s.name, requirements: s.requirements })),
    },
  });
  return album;
}
