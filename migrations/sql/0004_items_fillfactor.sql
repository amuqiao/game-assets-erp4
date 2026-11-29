-- Hand-written (drizzle-kit cannot express storage parameters): half of each items page stays free, so a regrade
-- (ADR-0023 §4, one UPDATE … CASE over a product's items) writes the new row version on the same page as a heap-only
-- update; `grade` is in no index (see modules/items/infrastructure/tables.ts), so no index entry is rewritten.
ALTER TABLE "items"."items" SET (fillfactor = 50);
