// 自定义生图 `images.custom`（ADR-0019 §1）在真实引擎上：按张数提交必需的 `images.generate` 子 Job，结果按调用键顺序
// 列出各张证据；质量不填为 low；任一张被拒，本 Job 以 `JOB_CHILD_FAILED` 失败（引擎对必需子 Job 的统一处理），已买到的图仍是证据。

import { createTestDatabase, type TestDatabase } from "@erp4/testkit";
import { applyJobsSchema, asClient, submit, testStorageOptions, waitForJob } from "@erp4/testkit/jobs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { fakeImage } from "../../infrastructure/fake-provider.ts";
import { createImagesHarness, type ImagesHarness } from "./harness.ts";

let testDb: TestDatabase;
let h: ImagesHarness;
let sql: pg.Pool;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await applyJobsSchema(testDb.url);
  h = createImagesHarness({ databaseUrl: testDb.url, storage: testStorageOptions() });
  await h.storage.ensureBucket();
  await h.engine.launchWorker();
  sql = new pg.Pool({ connectionString: testDb.url, max: 2 });
  await asClient(() =>
    h.database.transaction(async (tx) => {
      const current = await h.parts.useCases.readSettings(tx, "example");
      return h.parts.useCases.updateSettings(tx, "example", current.etag, {
        provider: "FAKE",
        default_model: "fake-flat",
      });
    }),
  );
});

afterAll(async () => {
  await sql?.end();
  await h?.close();
  await testDb?.drop();
});

const custom = async (params: Record<string, unknown>) =>
  (await submit(h.engine, h.database, "images.custom", params, { source: "CLI" })).job.id;
const childParams = async (rootId: string) =>
  (
    await sql.query<{ call_key: string; params: Record<string, unknown> }>(
      "SELECT call_key, params FROM jobs.jobs WHERE parent_job_id = $1 ORDER BY call_key",
      [rootId],
    )
  ).rows;

describe("images.custom", () => {
  test("buys one image per count, each a required child with the same request; the result lists the evidence in order", async () => {
    const id = await custom({ prompt: "plain:custom", size: "1024x1536", count: 2, background: "opaque" });
    const job = await waitForJob(h.engine, h.database, id, "SUCCEEDED");
    expect(job.basis.flow).toMatchObject([{ kind: "CHILD", child_types: ["images.generate"], paid: true }]);
    expect(await childParams(id)).toEqual([
      {
        call_key: "image_1",
        params: { prompt: "plain:custom", size: "1024x1536", quality: "low", background: "opaque" },
      },
      {
        call_key: "image_2",
        params: { prompt: "plain:custom", size: "1024x1536", quality: "low", background: "opaque" },
      },
    ]);
    const { images } = job.result as { images: { evidence_id: string; model: string }[] };
    expect(images).toHaveLength(2);
    expect(images.map((i) => i.model)).toEqual(["fake-flat", "fake-flat"]);
    expect(new Set(images.map((i) => i.evidence_id)).size).toBe(2);
    const content = await h.parts.service.readEvidence("example", images[0]?.evidence_id as string);
    expect(
      Buffer.from(content.content).equals(
        Buffer.from(fakeImage({ model: "fake-flat", prompt: "plain:custom", size: "1024x1536", background: "opaque" })),
      ),
    ).toBe(true);
  });

  test("a refused image fails the Job as JOB_CHILD_FAILED; the child keeps its own code", async () => {
    const id = await custom({ prompt: "reject:custom", size: "1024x1024" });
    const job = await waitForJob(h.engine, h.database, id, "FAILED");
    expect(job.failure?.code).toBe("JOB_CHILD_FAILED");
    const [child] = await sql
      .query<{ failure: { code: string } }>("SELECT failure FROM jobs.jobs WHERE parent_job_id = $1", [id])
      .then((r) => r.rows);
    expect(child?.failure.code).toBe("IMAGE_PROVIDER_REJECTED");
  });
});
