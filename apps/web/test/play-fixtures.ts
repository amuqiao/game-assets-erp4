// Play fixtures (ADR-0037 §1): card-lab's card has a PLAY and a PREVIEW player; a playable card item; play shares as P1
// answers them. Checked against the contract with `satisfies`. Shared by the jsdom tests and the layout checks.
import type { components } from "@erp4/api-types";
import { page } from "./fixtures.ts";
import { CARD_ITEM, itemId } from "./item-fixtures.ts";

type Schemas = components["schemas"];

export const PLAYERS = page([
  { id: "card_play", title: "卡牌试玩", product_ids: ["card"], uses: ["PLAY"], entry: "play.html" },
  { id: "card_preview", title: "卡牌预览", product_ids: ["card"], uses: ["PREVIEW"], entry: "preview.html" },
] satisfies Schemas["Player"][]);

export const PLAYABLE_ITEM = {
  ...CARD_ITEM,
  actions: { delete: { allowed: true }, play: { allowed: true } },
} satisfies Schemas["Item"];

export const PLAYER_ORIGIN = "http://127.0.0.1:5401";
export const LAN_ORIGIN = "http://192.168.1.5:5402";

/** P1's answer for `purpose` (n distinguishes shares), with or without a LAN address. */
export const playShare = (
  purpose: Schemas["PlayerUse"],
  n: number,
  lan: boolean,
  createdAt = "2026-11-29T06:00:00.000Z",
): Schemas["PlayShareCreated"] => {
  const token = `0190f3c4-8b4a-7c3e-9f00-${String(n).padStart(12, "0")}.${"t".repeat(43)}`;
  const entry = purpose === "PLAY" ? "play.html" : "preview.html";
  const minutes = purpose === "PLAY" ? 120 : 10;
  return {
    id: `0190f3c4-8b4a-7c3e-9f00-${String(n).padStart(12, "0")}`,
    item: {
      id: itemId(1),
      product_id: "card",
      title: "fire-21-1",
      grade: "challenge",
      recommended: true,
      thumbnail: null,
      deleted_at: null,
      purged: false,
    },
    player_id: purpose === "PLAY" ? "card_play" : "card_preview",
    purpose,
    state: "ACTIVE",
    created_at: createdAt,
    expires_at: new Date(Date.parse(createdAt) + minutes * 60_000).toISOString(),
    revoked_at: null,
    actions: { revoke: { allowed: true } },
    token,
    play_url: `${PLAYER_ORIGIN}/players/card-lab/${entry}#token=${token}`,
    lan_url: lan ? `${LAN_ORIGIN}/players/card-lab/${entry}#token=${token}` : null,
  };
};

/** card-lab's card with a second PLAY player after the first (the first declared is the default, ADR-0029 §1). */
export const PLAYERS_TWO_PLAY = page([
  ...PLAYERS.items,
  { id: "card_study", title: "学习版", product_ids: ["card"], uses: ["PLAY"], entry: "study.html" },
] satisfies Schemas["Player"][]);
