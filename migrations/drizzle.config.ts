// drizzle-kit (ADR-0016 §3): one migrations directory for every module schema. Generate with `pnpm db:generate`,
// review the SQL, commit it. Hand-written SQL (triggers drizzle-kit cannot express) goes in `--custom` migrations.
// DBOS migrates its own `dbos` schema (`migrateEngine`), outside this list.
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: ["../packages/platform/src/tables.ts", "../packages/jobs/src/tables.ts", "../modules/*/tables.ts"],
  out: "./sql",
  schemaFilter: ["audit", "jobs", "games", "items", "albums", "images", "audio", "texts", "play", "schedules"],
  migrations: { schema: "drizzle", table: "migrations" },
});
