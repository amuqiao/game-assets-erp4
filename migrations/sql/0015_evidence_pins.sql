CREATE TABLE "images"."evidence_pins" (
	"evidence_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	CONSTRAINT "evidence_pins_pk" PRIMARY KEY("evidence_id","item_id")
);
--> statement-breakpoint
ALTER TABLE "images"."evidence_pins" ADD CONSTRAINT "evidence_pins_evidence_fk" FOREIGN KEY ("evidence_id") REFERENCES "images"."evidence"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "evidence_pins_item_idx" ON "images"."evidence_pins" USING btree ("item_id");