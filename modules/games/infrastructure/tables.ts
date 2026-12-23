// The `games` schema (ADR-0012 §1, ADR-0043 §1): product registrations with the declaration in effect, the current plan
// of each game and the changes that took effect. A product that left the code stays registered (frozen, with its
// effective declaration) until a confirmed plan entry deletes it.
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

export const gamesSchema = pgSchema("games");

const at = (name: string) => timestamp(name, { withTimezone: true });

/**
 * 每个出现过的游戏（ADR-0043 §8）：api 启动时登记代码里的游戏；已登记而代码里不再声明的游戏处于待下线。下线确认
 * 执行完删除登记，同一 id 再出现就是全新的游戏。
 */
export const games = gamesSchema.table("games", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  first_seen_at: at("first_seen_at").notNull(),
  /** 最近一次在代码里见到它；下线计划的摘要由它算出，游戏回到代码再离开会让旧确认失效。 */
  last_seen_at: at("last_seen_at").notNull(),
});

/**
 * 数据升级台账（ADR-0043 §8）：每个游戏的每个升级一行，记提交它的摘要与 Job；`succeeded_at` 由 `games.upgrade` 的
 * 成功事务写入。摘要变了而上次失败，重新提交时替换这一行。
 */
export const upgrades = gamesSchema.table(
  "upgrades",
  {
    game_id: text("game_id").notNull(),
    upgrade_id: text("upgrade_id").notNull(),
    /** 升级的 id、title 与 `run` 源码的摘要。 */
    digest: text("digest").notNull(),
    job_id: uuid("job_id").notNull(),
    submitted_at: at("submitted_at").notNull(),
    succeeded_at: at("succeeded_at"),
  },
  (t) => [primaryKey({ columns: [t.game_id, t.upgrade_id] })],
);

export const products = gamesSchema.table(
  "products",
  {
    game_id: text("game_id").notNull(),
    product_id: text("product_id").notNull(),
    /** The declaration in effect, normalised (the G2 representation without `pending`); changed only by a sync or a confirmed plan entry. */
    declaration: jsonb("declaration").notNull(),
    /** Its index in the game's declaration at the last sync that saw it. */
    position: integer("position").notNull(),
    registered_at: at("registered_at").notNull(),
    /** A plan entry waits for confirmation (ADR-0043 §4): no admission, import or placement; reads stay. */
    frozen: boolean("frozen").notNull().default(false),
    /** The frozen target of a pending rename: the old product's id. */
    renamed_from: text("renamed_from"),
  },
  (t) => [primaryKey({ columns: [t.game_id, t.product_id] })],
);

/** One row per game: the entries waiting for confirmation (ADR-0043 §1). */
export const productPlans = gamesSchema.table(
  "product_plans",
  {
    game_id: text("game_id").primaryKey(),
    /** `ProductPlanEntry[]`. */
    entries: jsonb("entries").notNull(),
    /** Digest of the game's products as the code declares them when the plan was computed. */
    code_digest: text("code_digest").notNull(),
    computed_at: at("computed_at").notNull(),
  },
  (t) => [check("product_plans_entries", sql`jsonb_typeof(${t.entries}) = 'array'`)],
);

/** Changes that took effect, newest last (ADR-0043 §1). */
export const productChanges = gamesSchema.table(
  "product_changes",
  {
    id: uuid("id").primaryKey(),
    game_id: text("game_id").notNull(),
    product_id: text("product_id").notNull(),
    category: text("category").notNull(),
    changes: jsonb("changes").notNull(),
    items_affected: integer("items_affected").notNull(),
    items_trashed: integer("items_trashed").notNull(),
    source: text("source").notNull(),
    job_id: uuid("job_id"),
    created_at: at("created_at").notNull(),
  },
  (t) => [
    check("product_changes_category", sql`${t.category} IN ('REGISTER', 'LOSSLESS', 'IMPACT', 'RENAME', 'DELETE')`),
    index("product_changes_product").on(t.game_id, t.product_id, t.created_at),
  ],
);
