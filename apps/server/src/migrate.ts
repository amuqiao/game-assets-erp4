// `./run.sh migrate` (ADR-0016 §3): business schemas from migrations/, the DBOS system schema, the bucket.
import { migrateEngine } from "@erp4/jobs";
import { runMigrations } from "@erp4/migrations";
import { openProcess } from "../host/process.ts";

const parts = openProcess("migrate", process.env);
try {
  await runMigrations(parts.config.platform.ERP4_DATABASE_URL);
  await migrateEngine(parts.config.platform.ERP4_DATABASE_URL);
  const bucket = await parts.storage.ensureBucket();
  parts.logger.info({ event: "migrate.done", bucket }, "migrations applied");
} finally {
  await parts.close();
}
