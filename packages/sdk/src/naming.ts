// Names the platform derives from a game id (ADR-0013, ADR-0027 §2). Pure: the CLI scaffold imports only this file.

/** The error code prefix of a game: its id upper-cased with `-` → `_` (`space-cats` → `SPACE_CATS`). */
export function gameErrorPrefix(gameId: string): string {
  return gameId.toUpperCase().replaceAll("-", "_");
}

/** The one namespace of a game's Job types: its id with `-` → `_` (`space-cats` → `space_cats`). */
export function jobNamespace(gameId: string): string {
  return gameId.replaceAll("-", "_");
}
