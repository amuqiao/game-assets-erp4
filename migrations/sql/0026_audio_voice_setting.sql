ALTER TABLE "audio"."settings" ALTER COLUMN "sfx_provider" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "audio"."settings" ALTER COLUMN "sfx_model" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "audio"."settings" ALTER COLUMN "music_provider" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "audio"."settings" ALTER COLUMN "music_model" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "audio"."settings" ADD COLUMN "voice_provider" text;--> statement-breakpoint
ALTER TABLE "audio"."settings" ADD COLUMN "voice_model" text;--> statement-breakpoint
ALTER TABLE "audio"."settings" ADD CONSTRAINT "settings_voice_provider" CHECK ("audio"."settings"."voice_provider" IN ('GEMINI', 'FAKE'));--> statement-breakpoint
ALTER TABLE "audio"."settings" ADD CONSTRAINT "settings_sfx_pair" CHECK (("audio"."settings"."sfx_provider" IS NULL) = ("audio"."settings"."sfx_model" IS NULL));--> statement-breakpoint
ALTER TABLE "audio"."settings" ADD CONSTRAINT "settings_music_pair" CHECK (("audio"."settings"."music_provider" IS NULL) = ("audio"."settings"."music_model" IS NULL));--> statement-breakpoint
ALTER TABLE "audio"."settings" ADD CONSTRAINT "settings_voice_pair" CHECK (("audio"."settings"."voice_provider" IS NULL) = ("audio"."settings"."voice_model" IS NULL));