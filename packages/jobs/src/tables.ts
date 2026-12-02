// @erp4/jobs/tables: the `jobs` schema for migrations only (drizzle-kit schemaFilter covers `jobs`), and the SQL
// drizzle-kit cannot generate (the state-change trigger).
export { JOB_CHANGED_CHANNEL, JOBS_NOTIFY_SQL } from "./infrastructure/ddl.ts";
export {
  attempts,
  jobFiles,
  jobInputs,
  jobOutputs,
  jobs,
  jobsSchema,
  orchestrationRunSeq,
  workers,
} from "./infrastructure/tables.ts";
