// Request schemas of the play routes (ADR-0040 §2.7). Business rules that answer 422 (a PREVIEW share given
// `ttl_hours`, a player that does not fit the item) are the use cases' to judge, not zod's (zod answers 400).
import { arrayParam, clientHeaders, integerParam, pageParams, sortParam } from "@erp4/platform";
import { z } from "zod";
import { PLAY_SHARE_LIMITS, PlayerUseSchema, PlayShareStateSchema } from "../contract/schemas.ts";

const dateTime = z.iso.datetime();

/** P1: PLAY lasts `ttl_hours` (default 168); PREVIEW lasts 10 minutes and takes no `ttl_hours` (422). */
export const PlayShareCreation = z
  .strictObject({
    item_id: z.string(),
    player_id: z.string(),
    purpose: PlayerUseSchema,
    ttl_hours: z.int32().min(PLAY_SHARE_LIMITS.ttlHoursMin).max(PLAY_SHARE_LIMITS.ttlHoursMax).optional(),
  })
  .meta({ id: "PlayShareCreation" });

/** P2 filters: `purpose` defaults to PLAY only; `state` is computed on read and filterable. */
export const PlayShareListQuery = z.strictObject({
  state: arrayParam(PlayShareStateSchema).optional(),
  purpose: arrayParam(PlayerUseSchema).optional(),
  item_id: z.string().optional(),
  player_id: z.string().optional(),
  created_at_from: dateTime.optional(),
  created_at_to: dateTime.optional(),
  sort: sortParam(["created_at", "expires_at"]).optional(),
  ...pageParams,
});

export const writeHeaders = clientHeaders;

/**
 * W1–W3: the token as `Authorization: Bearer <token>`. Optional in the schema on purpose: a missing or malformed
 * header is a 404 like any bad token (ADR-0029 §3), never a 400 that tells it apart.
 */
export const gatewayHeaders = z.looseObject({
  authorization: z.string().optional().meta({ description: "Bearer <令牌>；缺失、格式不对、过期、撤销一律 404" }),
});

/** W3: which source of the role (the order within a many-role), default 0. */
export const SourceQuery = z.strictObject({ position: integerParam(z.int32().min(0)).default(0) });

/** Bytes of a download (W2, W3). */
export const Binary = z.string().meta({ format: "binary" });
