// Per-browser preferences (ADR-0031 §3): what this browser remembers across pages — the last game, saved views, the
// last parameters and the drafts of 新建生产. Every key is `erp4:<kind>:<part>…`, and every per-game value carries the
// game id among its parts. Values are JSON checked against a zod schema on read; a value that is not JSON or does not
// match (an older shape, a hand edit) is removed and reported as `discarded`, so the caller tells the viewer instead of
// silently starting over (use-local-storage-state and usehooks-ts fall back to the default without a word). Writes
// that the browser refuses (quota, private mode) throw.
import type { z } from "zod";

const LAST_GAME = "erp4:last-game";

export const readLastGame = (): string | null => localStorage.getItem(LAST_GAME);
export const rememberGame = (gameId: string): void => localStorage.setItem(LAST_GAME, gameId);

/** A preference key: `erp4:<kind>:<part>…`; parts must not be empty or hold a colon, so keys never collide. */
export function preferenceKey(kind: string, ...parts: readonly string[]): string {
  for (const part of [kind, ...parts])
    if (part === "" || part.includes(":")) throw new Error(`invalid preference key part: "${part}"`);
  return ["erp4", kind, ...parts].join(":");
}

export type Stored<T> =
  | { readonly status: "missing" }
  | { readonly status: "ok"; readonly value: T }
  /** The stored text was not JSON or did not match the schema; it has been removed. */
  | { readonly status: "discarded" };

/** Reads `key` against `schema`; a broken value is removed and reported, never returned. */
export function readPreference<T>(key: string, schema: z.ZodType<T>): Stored<T> {
  const raw = localStorage.getItem(key);
  if (raw === null) return { status: "missing" };
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    localStorage.removeItem(key);
    return { status: "discarded" };
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    localStorage.removeItem(key);
    return { status: "discarded" };
  }
  return { status: "ok", value: parsed.data };
}

export const writePreference = (key: string, value: unknown): void => localStorage.setItem(key, JSON.stringify(value));

export const removePreference = (key: string): void => localStorage.removeItem(key);
