// Play representations (ADR-0040 §1.6, §2.1 G8, §2.7): players and shares with `actions.revoke` from the same rule
// the revoke use case refuses with (ADR-0010). W1's product comes from the games service (`declaredProduct`).
import type { ItemSummary } from "@erp4/mod-items";
import type { ActionState, ErrorRegistry } from "@erp4/platform";
import type { PlayerDeclaration } from "@erp4/sdk";
import type { z } from "zod";
import type { Player, PlayShare } from "../contract/schemas.ts";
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
