// Play representations (ADR-0040 §1.6, §2.1 G8, §2.7): players, shares with `actions.revoke` from the same rule the
// revoke use case refuses with (ADR-0010), and the product declaration W1 hands to the player.
import type { ItemSummary } from "@erp4/mod-items";
import type { ActionState, ErrorRegistry } from "@erp4/platform";
import type { AttributeDeclaration, PlayerDeclaration, ProductDeclaration } from "@erp4/sdk";
import type { z } from "zod";
import type { Player, PlayShare, PlayShareContext } from "../contract/schemas.ts";
import { type Refusal, revokeRefusal, shareState } from "../domain/share.ts";
import type { ShareRecord } from "./ports.ts";

export function actionState(errors: ErrorRegistry, refusal: Refusal | null): ActionState {
  if (refusal === null) return { allowed: true };
  const definition = errors.get(refusal.code);
  if (definition === undefined) throw new Error(`Action reason ${refusal.code} is not a registered error code`);
  return { allowed: false, reason_code: refusal.code, reason: definition.title };
}

export function playerView(player: PlayerDeclaration): z.output<typeof Player> {
  return {
    id: player.id,
    title: player.title,
    product_ids: [...player.products],
    uses: [...player.uses],
    entry: player.entry,
  };
}

export function shareView(
  errors: ErrorRegistry,
  share: ShareRecord,
  item: ItemSummary,
  now: Date,
): z.output<typeof PlayShare> {
  return {
    id: share.id,
    item,
    player_id: share.player_id,
    purpose: share.purpose,
    state: shareState(share, now),
    created_at: share.created_at.toISOString(),
    expires_at: share.expires_at.toISOString(),
    revoked_at: share.revoked_at?.toISOString() ?? null,
    actions: { revoke: actionState(errors, revokeRefusal(share, now)) },
  };
}

type ProductView = z.output<typeof PlayShareContext>["product"];

function attributeView(attribute: AttributeDeclaration): ProductView["attributes"][number] {
  return {
    name: attribute.name,
    title: attribute.title,
    type: attribute.type,
    item_type: attribute.item_type ?? null,
    constraints: { ...attribute.constraints },
    enum_values: attribute.enum_values?.map(({ value, title }) => ({ value, title })) ?? null,
    required: attribute.required,
    source: attribute.source,
    unit: attribute.unit ?? null,
    description: attribute.description ?? null,
    key: attribute.key ?? false,
  };
}

/**
 * A declared product as `Product` (the G2 representation) for W1. The share's player declares the product, so it is
 * always a product in the code (`deactivated_at: null`). The http test compares it with G2's row for the same product.
 */
export function productView(product: ProductDeclaration): ProductView {
  return {
    id: product.id,
    title: product.title,
    description: product.description ?? null,
    attributes: product.attributes.map(attributeView),
    title_attribute: product.title_attribute,
    media: { content: [...product.media.content], report: product.media.report ? [...product.media.report] : null },
    sources: (product.sources ?? []).map((source) => ({
      role: source.role,
      title: source.title,
      product_id: source.product,
      required: source.required,
      many: source.many ? { min: source.many.min, max: source.many.max } : null,
    })),
    appearance: product.appearance
      ? { icon: product.appearance.icon ?? null, color: product.appearance.color ?? null }
      : null,
    deactivated_at: null,
  };
}
