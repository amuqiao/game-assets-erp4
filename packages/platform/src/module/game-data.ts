// What a module keeps per game, for the retirement of a game (ADR-0043 §8). Every module that owns rows with a
// `game_id` (or objects under a game prefix) registers one `GameData`; the registry is built before phase 2 and frozen
// with the rest like the trash kinds. A module counts and deletes only its own schema's rows and its own prefixes.
import type { Tx } from "../db/tx.ts";

/** A spending total as Jobs and attempts carry it (ADR-0019 §6); the images ledger is the only source here. */
export interface GameDataCost {
  readonly status: "CONFIRMED" | "PENDING";
  readonly micros: Readonly<Record<string, number>>;
}

/** What one module holds of one game. */
export interface GameDataInventory {
  readonly rows: number;
  readonly objects: number;
  readonly bytes: number;
  /** The accumulated spending of the rows to delete (image purchases); null when the module records none. */
  readonly cost: GameDataCost | null;
}

export const EMPTY_GAME_DATA: GameDataInventory = Object.freeze({ rows: 0, objects: 0, bytes: 0, cost: null });

/** One module's share of a game's data. */
export interface GameData {
  /** The registering module's name; unique among the registrations. */
  readonly owner: string;
  /** Owners purged before this one (referrers first; `jobs` last). */
  readonly after: readonly string[];
  /** Counts what `purge` would remove; reads only. */
  inventory(tx: Tx, gameId: string): Promise<GameDataInventory>;
  /**
   * Removes the module's rows of the game and its objects under the game's prefixes, in the caller's transaction. Safe
   * to run again after an interruption: what is gone is not an error.
   */
  purge(tx: Tx, gameId: string): Promise<void>;
}

/** The registered game data in purge order (the retirement reads it). */
export interface GameDataRegistry {
  /** In purge order: every owner after the ones its `after` names. */
  ordered(): readonly GameData[];
}

/** Problems of a set of registrations (assembly reports them): duplicate owners, unknown `after`, cycles. */
export function gameDataProblems(registered: readonly GameData[]): string[] {
  const problems: string[] = [];
  const owners = new Set<string>();
  for (const { owner } of registered) {
    if (owners.has(owner)) problems.push(`game data of ${owner} is registered twice`);
    owners.add(owner);
  }
  for (const { owner, after } of registered)
    for (const before of after) {
      if (before === owner) problems.push(`game data of ${owner} runs after itself`);
      else if (!owners.has(before)) problems.push(`game data of ${owner} runs after unknown owner ${before}`);
    }
  if (problems.length === 0 && orderGameData(registered).length < registered.length)
    problems.push("game data `after` has a cycle");
  return problems;
}

/** Kahn's algorithm, ties by owner; members of a cycle are left out (callers compare lengths). */
export function orderGameData(registered: readonly GameData[]): GameData[] {
  const pending = new Map(registered.map((g) => [g.owner, new Set(g.after)]));
  const byOwner = new Map(registered.map((g) => [g.owner, g]));
  const ordered: GameData[] = [];
  for (;;) {
    const ready = [...pending].filter(([, deps]) => deps.size === 0).map(([owner]) => owner);
    if (ready.length === 0) return ordered;
    ready.sort();
    const next = ready[0] as string;
    pending.delete(next);
    ordered.push(byOwner.get(next) as GameData);
    for (const deps of pending.values()) deps.delete(next);
  }
}
