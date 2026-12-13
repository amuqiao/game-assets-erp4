ALTER TABLE "albums"."slots" ADD COLUMN "target" text;--> statement-breakpoint
ALTER TABLE "albums"."slots" ADD COLUMN "part" text;--> statement-breakpoint
ALTER TABLE "albums"."slots" ADD COLUMN "variant" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
-- 一次性回填（ADR-0044 §7），对全部册生效，含回收站里的册与手动 :set-slots 的册，按旧规则：
-- ① 去掉轮换后缀 `.n`（n 为不带前导零的正整数，至多 9 位）得到 target 与 variant；
-- ② 去掉轮换后的名字是「另一个分层本体的槽名 + 已知零件名」（doorL、doorR，不分大小写）的，拆出 part，target 取本体的槽名；
--    分层本体 = 同册里 spec 为空（手动册，看不出是否分层，按名字认）或 spec 带 layers 的槽。
UPDATE "albums"."slots"
SET "target" = regexp_replace("name", '\.[1-9][0-9]{0,8}$', ''),
    "variant" = substring("name" from '\.([1-9][0-9]{0,8})$')::integer
WHERE "name" ~ '^.+\.[1-9][0-9]{0,8}$';--> statement-breakpoint
UPDATE "albums"."slots" SET "target" = "name" WHERE "target" IS NULL;--> statement-breakpoint
UPDATE "albums"."slots" AS s
SET "part" = substr(s."target", length(b."name") + 2),
    "target" = b."name"
FROM "albums"."slots" AS b
WHERE b."album_id" = s."album_id"
  AND b."id" <> s."id"
  AND lower(s."target") IN (lower(b."name") || '.doorl', lower(b."name") || '.doorr')
  AND (b."spec" IS NULL OR b."spec" ? 'layers');--> statement-breakpoint
-- 交付键只用小写（ADR-0044 §4）：交付给素材包的册里带大写的册位名改成小写；slot_id 不变，target 与 part 保留原样，
-- 所以匹配名（`<target>.<part>`）不变、件的 target_slot 不用改。改小写会与同册另一个名字重名的不改，留给发布时报问题。
UPDATE "albums"."slots" AS s
SET "name" = lower(s."name")
FROM "albums"."albums" AS a
WHERE a."id" = s."album_id"
  AND a."exporter" IN ('bead-bus2.skin', 'bead-bus2.audio', 'asset-pack')
  AND s."name" <> lower(s."name")
  AND NOT EXISTS (
    SELECT 1 FROM "albums"."slots" AS o
    WHERE o."album_id" = s."album_id" AND o."id" <> s."id" AND lower(o."name") = lower(s."name")
  );--> statement-breakpoint
ALTER TABLE "albums"."slots" ALTER COLUMN "target" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "albums"."slots" ADD CONSTRAINT "slots_variant" CHECK ("albums"."slots"."variant" >= 1);
