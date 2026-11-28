// @erp4/testkit: test environments (ADR-0037). Integration tests get shared containers from the global setup
// (`src/global-setup.ts`, wired in vitest.config.ts) and isolate themselves per file.
export {
  createTestDatabase,
  migrateDatabase,
  type TestDatabase,
  type TestServices,
  testServices,
  uniqueBucketName,
} from "./environment.ts";
export { MINIO_IMAGE, POSTGRES_IMAGE } from "./images.ts";
