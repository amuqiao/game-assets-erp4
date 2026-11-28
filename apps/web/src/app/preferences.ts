// Per-browser preferences (ADR-0031 §3): the last game the viewer worked in.
const LAST_GAME = "erp4:last-game";

export const readLastGame = (): string | null => localStorage.getItem(LAST_GAME);
export const rememberGame = (gameId: string): void => localStorage.setItem(LAST_GAME, gameId);
