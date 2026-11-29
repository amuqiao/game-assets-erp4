// The play resources (ADR-0040 §1.6, §2.1 G8, §2.7, ADR-0029), defined once: players, shares, the creation response
// with its token, and the gateway's W1 representation. Declarations only.
import { Product } from "@erp4/mod-games";
import { AttributeValue, ItemSummary } from "@erp4/mod-items";
import { ActionState } from "@erp4/platform";
import { PLAYER_USES } from "@erp4/sdk";
import { z } from "zod";

/** A share's state, computed on read from `expires_at` / `revoked_at` (ADR-0040 §1.6). */
export const PLAY_SHARE_STATES = ["ACTIVE", "EXPIRED", "REVOKED"] as const;
export type PlayShareState = (typeof PLAY_SHARE_STATES)[number];

/** Share limits (ADR-0029 §3): PLAY 1–720 hours, default 168; PREVIEW fixed at 10 minutes. */
export const PLAY_SHARE_LIMITS = {
  ttlHoursMin: 1,
  ttlHoursMax: 720,
  ttlHoursDefault: 168,
  previewMinutes: 10,
} as const;

/** The route group of the gateway (W1–W3): registered by the host in its own prefixed scope (ADR-0013 §3). */
export const PLAY_GATEWAY_GROUP = "play-gateway";

export const PlayerUseSchema = z.enum(PLAYER_USES).meta({ id: "PlayerUse" });
export const PlayShareStateSchema = z.enum(PLAY_SHARE_STATES).meta({ id: "PlayShareState" });

/** A player a game declares (G8); its page is `/players/{game_id}/{entry}`. */
export const Player = z
  .strictObject({
    id: z.string(),
    title: z.string(),
    product_ids: z.array(z.string()),
    uses: z.array(PlayerUseSchema),
    entry: z.string(),
  })
  .meta({ id: "Player" });

export const PlayShare = z
  .strictObject({
    id: z.string(),
    item: ItemSummary,
    player_id: z.string(),
    purpose: PlayerUseSchema,
    state: PlayShareStateSchema,
    created_at: z.iso.datetime(),
    expires_at: z.iso.datetime(),
    revoked_at: z.iso.datetime().nullable(),
    actions: z.strictObject({ revoke: ActionState }),
  })
  .meta({ id: "PlayShare" });

/**
 * P1's response: the share plus its token (only here, only once; the database keeps its SHA-256) and the absolute
 * player addresses the backend builds: `play_url` on the local listener, `lan_url` on the LAN one (null when off).
 */
export const PlayShareCreated = PlayShare.extend({
  token: z.string(),
  play_url: z.string(),
  lan_url: z.string().nullable(),
}).meta({ id: "PlayShareCreated" });

/** W1: what a player reads at start-up through its token. */
export const PlayShareContext = z
  .strictObject({
    share: z.strictObject({
      id: z.string(),
      player_id: z.string(),
      purpose: PlayerUseSchema,
      expires_at: z.iso.datetime(),
    }),
    game: z.strictObject({ id: z.string(), title: z.string() }),
    product: Product,
    item: z.strictObject({
      id: z.string(),
      title: z.string(),
      attributes: z.record(z.string(), AttributeValue),
      content: z.strictObject({ media_type: z.string(), size_bytes: z.int().min(0) }),
    }),
    sources: z.array(
      z.strictObject({
        role: z.string(),
        position: z.int32().nullable(),
        item_id: z.string(),
        media_type: z.string(),
      }),
    ),
  })
  .meta({ id: "PlayShareContext" });
