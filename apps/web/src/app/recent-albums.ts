// The albums this browser opened last, per game (ADR-0036 §2 首页「继续上次的册」): the editor records an album when
// its head loads, the home page lists them, newest first. Kept as a preference (`erp4:recent-albums:<game>`), checked
// on read like every preference; a broken value is dropped and reported.
import { z } from "zod";
import { preferenceKey, readPreference, type Stored, writePreference } from "./preferences.ts";

export const RECENT_ALBUMS = 5;

const recentAlbums = z.array(z.strictObject({ id: z.string().min(1), name: z.string() })).max(RECENT_ALBUMS);

export type RecentAlbum = z.output<typeof recentAlbums>[number];

const keyOf = (gameId: string) => preferenceKey("recent-albums", gameId);

export const readRecentAlbums = (gameId: string): Stored<RecentAlbum[]> => readPreference(keyOf(gameId), recentAlbums);

/** Puts the album first (with its current name), dropping its older entry and anything beyond the limit. */
export function rememberAlbum(gameId: string, album: RecentAlbum): void {
  const stored = readRecentAlbums(gameId);
  const before = stored.status === "ok" ? stored.value : [];
  writePreference(keyOf(gameId), [album, ...before.filter((entry) => entry.id !== album.id)].slice(0, RECENT_ALBUMS));
}
