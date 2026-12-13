-- 册上的交付导出器迁到平台的 asset-pack（ADR-0044 §7）：旧的游戏导出器 bead-bus2.skin 与 bead-bus2.audio 随旧包格式
-- erp4.pack/1 一起移除。这是对 ADR-0040 A2「建册后导出器不能改」的一次性例外，对每本册写一条审计记录（删除了的册也写，
-- 记录里 before / after 是导出器）。已发布册的修订号与发布时间不变，再导出得到新格式的包。
INSERT INTO "audit"."records" ("id", "game_id", "request_id", "source", "object_kind", "object_id", "object_name", "action", "before", "after", "created_at")
SELECT gen_random_uuid(), a."game_id", 'migration-0029', 'STARTUP', 'ALBUM', a."id"::text, a."name", 'ALBUM_MIGRATE_EXPORTER',
       jsonb_build_object('exporter', a."exporter"), jsonb_build_object('exporter', 'asset-pack'), now()
FROM "albums"."albums" AS a
WHERE a."exporter" IN ('bead-bus2.skin', 'bead-bus2.audio');--> statement-breakpoint
UPDATE "albums"."albums" SET "exporter" = 'asset-pack' WHERE "exporter" IN ('bead-bus2.skin', 'bead-bus2.audio');
