// Plain URLs of byte endpoints, loaded through `<img>` / `<a>` without headers (ADR-0031 §3): building one is not a
// request, so pages and display components share them from here.

/** I6: an item's original (also its thumbnail, ADR-0024 §4). */
export const itemContentUrl = (gameId: string, itemId: string): string =>
  `/api/games/${encodeURIComponent(gameId)}/items/${encodeURIComponent(itemId)}/content`;
