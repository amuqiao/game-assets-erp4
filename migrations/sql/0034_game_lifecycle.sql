CREATE TABLE "albums"."archives" (
	"sha256" text PRIMARY KEY NOT NULL,
	"size_bytes" bigint NOT NULL,
	"unreferenced_since" timestamp with time zone,
	CONSTRAINT "archives_sha256" CHECK ("albums"."archives"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "archives_size" CHECK ("albums"."archives"."size_bytes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "games"."games" (
	"id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"first_seen_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "games"."upgrades" (
	"game_id" text NOT NULL,
	"upgrade_id" text NOT NULL,
	"digest" text NOT NULL,
	"job_id" uuid NOT NULL,
	"submitted_at" timestamp with time zone NOT NULL,
	"succeeded_at" timestamp with time zone,
	CONSTRAINT "upgrades_game_id_upgrade_id_pk" PRIMARY KEY("game_id","upgrade_id")
);
--> statement-breakpoint
CREATE INDEX "archives_unreferenced" ON "albums"."archives" USING btree ("unreferenced_since") WHERE "albums"."archives"."unreferenced_since" IS NOT NULL;--> statement-breakpoint
-- 回填（ADR-0043 §8、ADR-0026）：登记已有数据里出现过的游戏；登记现有发布归档；删除已撤回的发布记录后再删列。
INSERT INTO games.games (id, title, first_seen_at, last_seen_at)
SELECT game_id, game_id, now(), now()
FROM (
  SELECT game_id FROM albums.albums
  UNION SELECT game_id FROM albums.releases
  UNION SELECT game_id FROM audio.calls
  UNION SELECT game_id FROM audio.evidence
  UNION SELECT game_id FROM audio.settings
  UNION SELECT game_id FROM audit.records
  UNION SELECT game_id FROM audit.settings
  UNION SELECT game_id FROM games.products
  UNION SELECT game_id FROM games.product_plans
  UNION SELECT game_id FROM games.product_changes
  UNION SELECT game_id FROM images.calls
  UNION SELECT game_id FROM images.evidence
  UNION SELECT game_id FROM images.settings
  UNION SELECT game_id FROM items.items
  UNION SELECT game_id FROM items.grade_ladders
  UNION SELECT game_id FROM items.grade_tombstones
  UNION SELECT game_id FROM items.render_presets
  UNION SELECT game_id FROM jobs.jobs
  UNION SELECT game_id FROM play.shares
  UNION SELECT game_id FROM schedules.schedules
  UNION SELECT game_id FROM texts.settings
) AS seen
WHERE game_id IS NOT NULL
ON CONFLICT (id) DO NOTHING;
--> statement-breakpoint
INSERT INTO albums.archives (sha256, size_bytes, unreferenced_since)
SELECT a->>'sha256', max((a->>'size')::bigint), NULL
FROM albums.releases r, jsonb_array_elements(r.archives) AS a
WHERE r.withdrawn_at IS NULL
GROUP BY a->>'sha256'
ON CONFLICT (sha256) DO NOTHING;
--> statement-breakpoint
INSERT INTO albums.archives (sha256, size_bytes, unreferenced_since)
SELECT a->>'sha256', max((a->>'size')::bigint), now()
FROM albums.releases r, jsonb_array_elements(r.archives) AS a
WHERE r.withdrawn_at IS NOT NULL
GROUP BY a->>'sha256'
ON CONFLICT (sha256) DO NOTHING;
--> statement-breakpoint
DELETE FROM albums.releases WHERE withdrawn_at IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "albums"."releases" DROP COLUMN "withdrawn_at";