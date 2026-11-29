// The export's ZIP packing on the thread pool (ADR-0026 §5, ADR-0014 §4) with the real engine, worker and thread
// pool on PostgreSQL + MinIO (`export-harness.ts`). Covered: cancel aborts a running packing and nothing is written;
// the same revision exported twice gives the same bytes, and packing on a thread started in another time zone gives
// them too; small pooled Buffers and two entries sharing one buffer move without DataCloneError, the moved copies are
// detached while the caller's bytes stay intact, and the ZIP comes back moved (`move` from @erp4/jobs/compute-task); a
// game exporter's files are packed on the pool as well. The memory peak near the 512 MB bound is measured in the perf
// layer (`test/perf/export-memory.test.ts`).
import { randomFillSync } from "node:crypto";
import { Worker } from "node:worker_threads";
import { waitForJob, waitUntil } from "@erp4/testkit/jobs";
import { unzipSync } from "fflate";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { ZipEntry, ZipTaskInput } from "../../infrastructure/zip.ts";
import { zipTaskInput } from "../../infrastructure/zip-pool.ts";
import { type ExportHarness, ended, openExportHarness, type PackCall, sha, shared } from "./export-harness.ts";

let h: ExportHarness;

beforeAll(async () => {
  h = await openExportHarness();
});

afterAll(async () => {
  await h?.close();
});

/**
 * Packs on a plain thread started in `zone`; returns the ZIP and the thread's local hour of 2020-01-01T00:00Z. The
 * zone is process-wide (ICU): a thread takes the one set when it starts and keeps it, so TZ is switched around the
 * thread's whole life and restored after it exits.
 */
async function packInZone(entries: readonly ZipEntry[], zone: string): Promise<{ zip: Uint8Array; hour: number }> {
  const previous = process.env.TZ;
  process.env.TZ = zone;
  try {
    const worker = new Worker(new URL("./fixtures/zip-thread.ts", import.meta.url), {
      workerData: zipTaskInput(entries),
    });
    const exited = new Promise((resolve) => worker.once("exit", resolve));
    const message = await new Promise<{ zip: Uint8Array; hour: number }>((resolve, reject) => {
      worker.once("message", resolve);
      worker.once("error", reject);
    });
    await exited;
    return message;
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
}

test("small pooled Buffers and two entries sharing one buffer move to the thread; the caller's bytes stay intact", async () => {
  // Each read hands out the same objects: one small Buffer from Node's shared pool, one buffer behind two items.
  const pooled = Buffer.from("tiny original");
  const twice = new TextEncoder().encode("one buffer, two items");
  const one = h.addItem("text/plain", () => pooled);
  const a = h.addItem("image/png", () => twice);
  const b = h.addItem("image/png", () => twice, sha(twice), twice.byteLength);
  const album = await h.publishedAlbum([one, a, b]);
  const before = h.packs.length;
  const job = await h.exportAlbum(album);
  const call = h.packs[before] as PackCall;
  expect(call.outcome).toBe("ok");
  // The thread got exact-length copies, moved (detached here), and the main thread never reads them again.
  const moved = (call.inputs[0] as ZipTaskInput).entries;
  expect(moved.map((e) => e.bytes.byteLength)).toEqual(moved.map(() => 0));
  expect(pooled.buffer.byteLength).toBeGreaterThan(pooled.byteLength);
  expect(pooled.toString()).toBe("tiny original");
  expect(new TextDecoder().decode(twice)).toBe("one buffer, two items");
  // The ZIP came back moved: piscina unwrapped the marker into the bytes themselves (a lost marker would arrive as a
  // cloned wrapper object, not a Uint8Array).
  expect(call.output).toBeInstanceOf(Uint8Array);
  // The ZIP holds every entry intact.
  const unpacked = unzipSync(await h.zipOf(job));
  expect(Buffer.from(unpacked[`items/${one}.txt`] as Uint8Array).toString()).toBe("tiny original");
  expect(new TextDecoder().decode(unpacked[`items/${a}.png`])).toBe("one buffer, two items");
  expect(new TextDecoder().decode(unpacked[`items/${b}.png`])).toBe("one buffer, two items");
});

test("the same revision exported twice gives the same bytes, and a thread in another time zone packs them too", async () => {
  const random = new Uint8Array(4096);
  randomFillSync(random);
  const album = await h.publishedAlbum([
    h.addItem("text/plain", () => new TextEncoder().encode("hello hello hello")),
    h.addItem("image/png", () => random),
  ]);
  const before = h.packs.length;
  const first = await h.zipOf(await h.exportAlbum(album));
  const second = await h.zipOf(await h.exportAlbum(album));
  expect(Buffer.from(first).equals(Buffer.from(second))).toBe(true);
  // The pool's threads run in the test zone (Asia/Shanghai); the same entries packed on threads started in UTC and in
  // America/Los_Angeles give the same bytes.
  const entries = (h.packs[before] as PackCall).entries ?? [];
  const utc = await packInZone(entries, "UTC");
  const la = await packInZone(entries, "America/Los_Angeles");
  expect(new Date(Date.UTC(2020, 0, 1)).getHours()).toBe(8);
  expect([utc.hour, la.hour]).toEqual([0, 16]);
  expect(Buffer.from(utc.zip).equals(Buffer.from(first))).toBe(true);
  expect(Buffer.from(la.zip).equals(Buffer.from(first))).toBe(true);
});

test("a game exporter runs in the leaf step and its files are packed on the pool", async () => {
  const album = await h.publishedAlbum([h.addItem("text/plain", () => Buffer.from("x"))]);
  const before = h.packs.length;
  const job = await h.exportAlbum(album, "g.files");
  expect((h.packs[before] as PackCall).outcome).toBe("ok");
  const unpacked = unzipSync(await h.zipOf(job));
  expect(Object.keys(unpacked)).toEqual(["a.txt", "b.txt", "count.txt"]);
  expect(new TextDecoder().decode(unpacked["b.txt"])).toBe("same bytes twice");
  expect(new TextDecoder().decode(unpacked["count.txt"])).toBe("1");
  expect(new TextDecoder().decode(shared)).toBe("same bytes twice");
});

test("cancel aborts a running packing: the thread stops, the Job is CANCELED and no file is written", async () => {
  // 192 MB of random bytes deflated at level 6 take seconds on one thread.
  const big = new Uint8Array(192 * 1024 * 1024);
  randomFillSync(big);
  const album = await h.publishedAlbum([h.addItem("text/plain", () => big)]);
  const before = h.packs.length;
  const { job } = await h.submitExport(album, "zip");
  await waitUntil(() => (h.packs[before]?.inputs.length ?? 0) > 0, 20_000, "packing started");
  const started = Date.now();
  await h.engine.cancel(job.id);
  const done = await waitForJob(h.engine, h.database, job.id, ended);
  expect(done.state).toBe("CANCELED");
  await waitUntil(() => h.packs[before]?.outcome !== undefined, 5_000, "packing settled");
  expect(h.packs[before]?.outcome).toBe("aborted");
  expect(Date.now() - started).toBeLessThan(5_000);
  expect(done.result).toBeNull();
  expect(await h.storage.list(`exports/${job.id}/`)).toEqual([]);
  // The pool replaced the terminated thread: the next export packs normally.
  await h.exportAlbum(await h.publishedAlbum([h.addItem("text/plain", () => Buffer.from("after cancel"))]));
});
