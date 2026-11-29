// Vitest global setup of the integration, perf and e2e projects: one PostgreSQL and one MinIO for the whole run
// (Testcontainers), handed to test files with `provide` / `inject`. Test files isolate themselves (createTestDatabase,
// uniqueBucketName).
import { MinioContainer } from "@testcontainers/minio";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import type { TestProject } from "vitest/node";
import { MINIO_IMAGE, POSTGRES_IMAGE } from "./images.ts";

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const [postgres, minio] = await Promise.all([
    new PostgreSqlContainer(POSTGRES_IMAGE).withDatabase("postgres").withUsername("erp4").withPassword("erp4").start(),
    new MinioContainer(MINIO_IMAGE).withUsername("erp4").withPassword("erp4-test-secret").start(),
  ]);
  project.provide("erp4Services", {
    postgresUrl: postgres.getConnectionUri(),
    s3: {
      endpoint: minio.getConnectionUrl(),
      region: "us-east-1",
      accessKeyId: minio.getUsername(),
      secretAccessKey: minio.getPassword(),
    },
  });
  return async () => {
    await Promise.all([postgres.stop(), minio.stop()]);
  };
}
