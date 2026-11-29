// Public contract of the play module (pure declarations): its id, errors, limits, the gateway's route group and the
// resource schemas. No service yet: nothing calls play (ADR-0012 §1, play depends on items and games).
export const PLAY_MODULE_ID = "play";

/**
 * A game's player build (ADR-0029 §1), relative to the game's package directory: `pnpm players:build` builds
 * `player/vite.config.ts` into `outDir` and writes `manifest` there — the digests of `sources` it was built from (a dot
 * file, so static hosting with `dotfiles: "deny"` never serves it). The api refuses to start when a game declares
 * players and the build is missing or its manifest no longer matches the sources.
 */
export const PLAYER_BUILD = {
  config: "player/vite.config.ts",
  outDir: "dist/player",
  sources: ["src/shared", "player"],
  manifest: ".erp4-sources.json",
} as const;

export { PLAY_ERRORS, type PlayErrorCode } from "./errors.ts";
export {
  PLAY_GATEWAY_GROUP,
  PLAY_SHARE_LIMITS,
  PLAY_SHARE_STATES,
  Player,
  PlayerUseSchema,
  PlayShare,
  PlayShareContext,
  PlayShareCreated,
  type PlayShareState,
  PlayShareStateSchema,
} from "./schemas.ts";
