// A Job's temporary files on a launched worker (ADR-0014 §6, ADR-0018 §2–§4): written by the leaf step under
// `exports/<job_id>/<name>`, registered by the success transaction with `expires_at`, listed in the shell's
// `result.files[]` after the type's own result; names checked before anything is written (EXPORT_OUTPUT_INVALID);
// downloads answer 410 once expired, before and after the deletion use case, which also removes unregistered objects.
import { connOf } from "@erp4/platform/connection";
import { createTestDatabase, type TestDatabase } from "@erp4/testkit";
import {
  applyJobsSchema,
  createFixtureEngine,
  type EngineParts,
  submit,
  waitForJob,
  waitUntil,
} from "@erp4/testkit/jobs";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import { FILE_TTL_MS } from "../../src/application/files.ts";

let testDb: TestDatabase;
let parts: EngineParts;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await applyJobsSchema(testDb.url);
  parts = createFixtureEngine({ databaseUrl: testDb.url });
  await parts.storage.ensureBucket();
  await parts.engine.launchWorker();
});

afterAll(async () => {
  await parts.engine.shutdown();
  await parts.probe.close();
  await parts.database.close();
  parts.storage.close();
  await testDb.drop();
});

type FileSpec = { name: string; media_type: string; text: string };
const zip = (name: string, text = "zip"): FileSpec => ({ name, media_type: "application/zip", text });

const run = (type: string, params: Record<string, unknown>) =>
  submit(parts.engine, parts.database, type, params).then((a) => a.job.id);
const wait = (id: string, until: Parameters<typeof waitForJob>[3]) =>
  waitForJob(parts.engine, parts.database, id, until);

/** The file's bytes through the engine's download use case (what J12 streams). */
async function download(jobId: string, name: string): Promise<{ text: string; media_type: string; size: number }> {
  const file = await parts.database.transaction((tx) => parts.engine.openFile(tx, jobId, name));
  const chunks: Buffer[] = [];
  for await (const chunk of file.body) chunks.push(chunk as Buffer);
  return { text: Buffer.concat(chunks).toString("utf8"), media_type: file.media_type, size: file.size_bytes };
}

const opening = (jobId: string, name: string) =>
  parts.database.transaction((tx) => parts.engine.openFile(tx, jobId, name));

const rows = (jobId?: string) =>
  parts.database.transaction(async (tx) => {
    const result = await connOf(tx).db.execute<{
      job_id: string;
      name: string;
      storage_key: string;
      expires_at: string;
    }>(
      jobId === undefined
        ? sql`SELECT job_id, name, storage_key, to_json(expires_at) #>> '{}' AS expires_at FROM jobs.job_files ORDER BY job_id, name`
        : sql`SELECT job_id, name, storage_key, to_json(expires_at) #>> '{}' AS expires_at FROM jobs.job_files WHERE job_id = ${jobId} ORDER BY name`,
    );
    // Raw rows keep timestamptz as text: compare instants.
    return result.rows.map((r) => ({ ...r, expires_at: new Date(r.expires_at) }));
  });

const objects = async (jobId: string) => (await parts.storage.list(`exports/${jobId}/`)).map((o) => o.key).sort();

test("files are written, registered with expires_at = success + 24 h and listed after the type's result", async () => {
  const id = await run("fixture.files", {
    files: [zip("册 1.zip"), { name: "表.csv", media_type: "text/csv", text: "a,b" }],
  });
  const job = await wait(id, "SUCCEEDED");
  const finished = job.finished_at as Date;
  const expires = new Date(finished.getTime() + FILE_TTL_MS).toISOString();
  expect(job.result).toEqual({
    count: 2,
    files: [
      { name: "册 1.zip", media_type: "application/zip", size_bytes: 5, expires_at: expires },
      { name: "表.csv", media_type: "text/csv", size_bytes: 5, expires_at: expires },
    ],
  });
  expect(await rows(id)).toEqual([
    { job_id: id, name: "册 1.zip", storage_key: `exports/${id}/册 1.zip`, expires_at: new Date(expires) },
    { job_id: id, name: "表.csv", storage_key: `exports/${id}/表.csv`, expires_at: new Date(expires) },
  ]);
  // Downloading does not delete: it can be downloaded again.
  expect(await download(id, "册 1.zip")).toEqual({ text: "zip#1", media_type: "application/zip", size: 5 });
  expect(await download(id, "册 1.zip")).toMatchObject({ text: "zip#1" });
  expect(await download(id, "表.csv")).toMatchObject({ text: "a,b#1", media_type: "text/csv" });
  await expect(opening(id, "other.zip")).rejects.toMatchObject({ code: "JOB_FILE_NOT_FOUND" });
});

test("with a success hook: the hook sees the value only and the shell still gets files[]", async () => {
  const id = await run("fixture.files_commit", { files: [zip("out.zip")] });
  const job = await wait(id, "SUCCEEDED");
  expect(job.result).toMatchObject({ count: 1, files: [{ name: "out.zip", size_bytes: 5 }] });
  expect(job.outputs).toEqual({ count: 1, first: { ref_kind: "ITEM", ref_id: `file-${id}` } });
  expect(await rows(id)).toHaveLength(1);
});

test.each([
  ["a path", [zip("../escape.zip")]],
  ["a separator", [zip("a/b.zip")]],
  ["an extension not agreeing with the media type", [{ name: "x.png", media_type: "application/zip", text: "x" }]],
  ["a media type not allowed", [{ name: "x.exe", media_type: "application/x-msdownload", text: "x" }]],
  ["a duplicate name", [zip("same.zip"), zip("same.zip")]],
  ["a control character", [zip("bad\u0007.zip")]],
  ["a name over 128 characters", [zip(`${"长".repeat(125)}.zip`)]],
])("a name with %s fails EXPORT_OUTPUT_INVALID (not retryable) and leaves nothing registered", async (_, files) => {
  const id = await run("fixture.files", { files });
  const job = await wait(id, "FAILED");
  expect(job.failure).toMatchObject({ code: "EXPORT_OUTPUT_INVALID", retryable: false });
  expect(job.result).toBeNull();
  expect(await rows(id)).toEqual([]);
  // The refused name itself was never written (a duplicate leaves its first, unregistered, write behind).
  expect(await objects(id)).toEqual(files.length === 2 ? [`exports/${id}/same.zip`] : []);
});

test("a refused name fails the execution even when the code catches it and goes on", async () => {
  const id = await run("fixture.files", { files: [zip("../x.zip"), zip("fine.zip")], swallow: true });
  const job = await wait(id, "FAILED");
  expect(job.failure).toMatchObject({ code: "EXPORT_OUTPUT_INVALID", detail: expect.stringContaining("../x.zip") });
  expect(await objects(id)).toEqual([]);
});

test("returning a file it never wrote fails EXPORT_OUTPUT_INVALID; what it wrote stays unregistered", async () => {
  const id = await run("fixture.files", { files: [zip("real.zip")], unwritten: true });
  const job = await wait(id, "FAILED");
  expect(job.failure).toMatchObject({ code: "EXPORT_OUTPUT_INVALID", detail: expect.stringContaining("ghost.txt") });
  expect(await rows(id)).toEqual([]);
  expect(await objects(id)).toEqual([`exports/${id}/real.zip`]);
});

test("expiry: 410 before and after the deletion, which removes expired files and old orphans but not a running Job's", async () => {
  // A registered file, an orphan (the success transaction refused), and a running Job's written file.
  const done = await run("fixture.files", { files: [zip("keep.zip")] });
  await wait(done, "SUCCEEDED");
  const refused = await run("fixture.files_commit", { files: [zip("orphan.zip")], reject: true });
  expect((await wait(refused, "FAILED")).failure).toMatchObject({ code: "FIXTURE_BROKEN" });
  expect(await objects(refused)).toEqual([`exports/${refused}/orphan.zip`]);
  const running = await run("fixture.files", { files: [zip("late.zip")], gate: "files-late" });
  await waitUntil(async () => (await objects(running)).length === 1, 15_000, "running Job wrote its file");

  // Before the time to live: nothing is deleted.
  expect(await parts.engine.purgeExpiredFiles()).toEqual({ files: 0, orphans: 0 });
  expect(await download(done, "keep.zip")).toMatchObject({ text: "zip#1" });

  parts.clock.advance(FILE_TTL_MS + 60_000);
  await expect(opening(done, "keep.zip")).rejects.toMatchObject({ code: "JOB_FILE_EXPIRED" });
  const registered = (await rows()).length;
  const report = await parts.engine.purgeExpiredFiles();
  expect(report.files).toBe(registered);
  expect(report.orphans).toBeGreaterThanOrEqual(1);
  expect(await rows()).toEqual([]);
  expect(await objects(done)).toEqual([]);
  expect(await objects(refused)).toEqual([]);
  // Only the running Job's object is left under exports/.
  expect((await parts.storage.list("exports/")).map((o) => o.key)).toEqual([`exports/${running}/late.zip`]);
  // Still 410 after the physical deletion (the shell lists the file with its expiry); unknown names stay 404.
  await expect(opening(done, "keep.zip")).rejects.toMatchObject({ code: "JOB_FILE_EXPIRED" });
  await expect(opening(done, "never.zip")).rejects.toMatchObject({ code: "JOB_FILE_NOT_FOUND" });

  // The running Job finishes later and registers its file for another 24 h.
  await parts.probe.openGate("files-late");
  await wait(running, "SUCCEEDED");
  expect(await download(running, "late.zip")).toMatchObject({ text: "zip#1" });
  expect(await parts.engine.purgeExpiredFiles()).toEqual({ files: 0, orphans: 0 });
});
