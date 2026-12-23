// 游戏登记与升级台账（`games.games`、`games.upgrades`）的仓储。
import type { Tx } from "@erp4/platform";
import { connOf } from "@erp4/platform/connection";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { GameRegistrations, GameRow, UpgradeLedger, UpgradeRow } from "../application/game-ports.ts";
import { games, upgrades } from "./tables.ts";

/** 升级台账的咨询锁类别（"games.upgrades"），游戏 id 取散列作键。 */
const UPGRADE_LOCK = 0x67757067;

export function gameRegistrations(): GameRegistrations {
  return {
    async see(tx, seen, now) {
      if (seen.length === 0) return;
      await connOf(tx)
        .db.insert(games)
        .values(seen.map((g) => ({ id: g.id, title: g.title, first_seen_at: now, last_seen_at: now })))
        .onConflictDoUpdate({
          target: games.id,
          set: {
            title: sql`excluded.title`,
            last_seen_at: sql`greatest(excluded.last_seen_at, ${games.last_seen_at} + interval '1 millisecond')`,
          },
        });
    },

    async list(tx: Tx): Promise<GameRow[]> {
      return connOf(tx).db.select().from(games).orderBy(asc(games.id));
    },

    async find(tx, gameId, lock) {
      const query = connOf(tx).db.select().from(games).where(eq(games.id, gameId));
      const [row] = lock === "UPDATE" ? await query.for("update") : await query;
      return row ?? null;
    },

    async remove(tx, gameId) {
      await connOf(tx).db.delete(games).where(eq(games.id, gameId));
    },
  };
}

export function upgradeLedger(): UpgradeLedger {
  return {
    async lock(tx, gameId) {
      await connOf(tx).db.execute(sql`SELECT pg_advisory_xact_lock(${UPGRADE_LOCK}, hashtext(${gameId}))`);
    },

    async list(tx, gameId): Promise<UpgradeRow[]> {
      return connOf(tx).db.select().from(upgrades).where(eq(upgrades.game_id, gameId));
    },

    async put(tx, row) {
      await connOf(tx)
        .db.insert(upgrades)
        .values({ ...row, succeeded_at: null })
        .onConflictDoUpdate({
          target: [upgrades.game_id, upgrades.upgrade_id],
          set: {
            digest: row.digest,
            job_id: row.job_id,
            submitted_at: row.submitted_at,
            succeeded_at: null,
          },
        });
    },

    async markSucceeded(tx, gameId, upgradeId, jobId, now) {
      const done = await connOf(tx)
        .db.update(upgrades)
        .set({ succeeded_at: now })
        .where(
          and(
            eq(upgrades.game_id, gameId),
            eq(upgrades.upgrade_id, upgradeId),
            eq(upgrades.job_id, jobId),
            isNull(upgrades.succeeded_at),
          ),
        )
        .returning({ id: upgrades.upgrade_id });
      return done.length > 0;
    },
  };
}
