-- Hand-written (drizzle-kit cannot express deferrable constraints): one item takes at most one cell per album
-- (ADR-0026 §1). Checked at once by default; `:set-cells` and `:apply-plan` run `SET CONSTRAINTS cells_album_item
-- DEFERRED` so a swap inside one transaction passes, then switch it back to IMMEDIATE in a savepoint to map a 23505
-- to a 409 conflict. Empty cells (item_id NULL) never collide. Its index also serves the album's cell reads.
ALTER TABLE "albums"."cells" ADD CONSTRAINT "cells_album_item" UNIQUE ("album_id", "item_id") DEFERRABLE INITIALLY IMMEDIATE;
