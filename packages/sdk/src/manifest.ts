// The slot manifest a game uploads (A20, ADR-0042 §10) and its digest. The pack a delivery exporter writes is the asset
// pack (`@erp4/sdk/asset-pack`, ADR-0044). Not the same canonical JSON as the generic ZIP's manifest
// (`modules/albums/domain/export.ts`, indented): this one is compact, because the digest is a contract with the game's
// tooling.
import { createHash } from "node:crypto";
import { canonicalJson } from "./canonical-json.ts";

export { canonicalJson } from "./canonical-json.ts";

export const SLOT_MANIFEST_FORMAT = "erp4.slot-manifest/1";

/** The characters of a pack key (`<skin>.art`, `promo.<platform>`): lower-case letters, digits and `. _ -`, ≤ 64. */
export const PACK_KEY = /^[a-z0-9][a-z0-9._-]{0,63}$/;
/** A slot name: one segment without `/`, `\`, `..` or control characters, at most 80 characters. */
export const SLOT_NAME_MAX = 80;

export interface ManifestSlot {
  readonly name: string;
  readonly renamed_from?: string;
  readonly product_id: string;
  readonly title?: string;
  readonly brief?: string;
  /** Which object of the game the slot is for (default: `name`); ERP4 never parses `name` (ADR-0044 §7). */
  readonly target?: string;
  /** The part name of a multi-file assembly (default: none). */
  readonly part?: string | null;
  /** The rotation number within `(target, part)`, from 1 (default 1). */
  readonly variant?: number;
  readonly spec: Readonly<Record<string, unknown>>;
}

/** What a game uploads for one pack. */
export interface SlotManifest {
  readonly format: typeof SLOT_MANIFEST_FORMAT;
  readonly game_id: string;
  readonly pack: string;
  readonly contract_digest?: string;
  readonly slots: readonly ManifestSlot[];
}

/** A slot with the members that only say the default left out: `target` equal to `name`, `part` null, `variant` 1. */
function withoutDefaults(slot: ManifestSlot): ManifestSlot {
  const { target, part, variant, ...rest } = slot;
  return {
    ...rest,
    ...(target === undefined || target === slot.name ? {} : { target }),
    ...(part === undefined || part === null ? {} : { part }),
    ...(variant === undefined || variant === 1 ? {} : { variant }),
  };
}

/**
 * SHA-256 (hex) of the compact canonical JSON of `{ format, game_id, pack, slots }`; the slot order is the manifest's.
 * Members that spell out a default (`target` = `name`, `part` null, `variant` 1) are left out first, so writing them
 * does not change the digest (ADR-0044 §7).
 */
export function slotManifestDigest(manifest: SlotManifest): string {
  const { format, game_id, pack, slots } = manifest;
  return createHash("sha256")
    .update(
      canonicalJson({
        format,
        game_id,
        pack,
        contract_digest: manifest.contract_digest,
        slots: slots.map(withoutDefaults),
      }),
    )
    .digest("hex");
}
