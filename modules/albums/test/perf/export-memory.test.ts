// A rough memory peak of an export near the 512 MB bound (ADR-0026 §5), recorded, not asserted: 8 distinct originals
// packed on the thread pool, the RSS and external memory sampled while the Job runs. It takes several GB and seconds,
// so it lives in the `perf` layer, one file at a time (ADR-0037), on the integration export harness.
import { afterAll, beforeAll, expect, test } from "vitest";
import { type ExportHarness, openExportHarness, sha } from "../integration/export-harness.ts";

let h: ExportHarness;

beforeAll(async () => {
  h = await openExportHarness();
});

afterAll(async () => {
  await h?.close();
});

test("rough memory peak of an export near the 512 MB bound (recorded, not asserted)", async () => {
  // 8 distinct originals of 62 MiB (496 MiB in all, under 512 MiB), stored (level 0); each read builds fresh bytes,
  // as reading from object storage would.
  const size = 62 * 1024 * 1024;
  const ids: string[] = [];
  for (let i = 0; i < 8; i += 1) {
    const read = () => new Uint8Array(size).fill(i + 1);
    ids.push(h.addItem("image/png", read, sha(read()), size));
  }
  const album = await h.publishedAlbum(ids);
  h.recordEntries = false;
  const baseline = process.memoryUsage();
  let peakRss = baseline.rss;
  let peakExternal = baseline.external + baseline.arrayBuffers;
  const sampler = setInterval(() => {
    const now = process.memoryUsage();
    peakRss = Math.max(peakRss, now.rss);
    peakExternal = Math.max(peakExternal, now.external + now.arrayBuffers);
  }, 10);
  const started = Date.now();
  const job = await h.exportAlbum(album, "zip", 50_000);
  clearInterval(sampler);
  h.recordEntries = true;
  const zipBytes = (job.result as { files: { size_bytes: number }[] }).files[0]?.size_bytes as number;
  expect(zipBytes).toBeGreaterThan(8 * size);
  const mib = (n: number) => Math.round(n / 1024 / 1024);
  console.info(
    `[export memory] input ${mib(8 * size)} MiB, zip ${mib(zipBytes)} MiB, ${Date.now() - started} ms; ` +
      `rss baseline ${mib(baseline.rss)} MiB → peak ${mib(peakRss)} MiB (+${mib(peakRss - baseline.rss)}); ` +
      `external+arrayBuffers peak ${mib(peakExternal)} MiB; maxRSS ${mib(process.resourceUsage().maxRSS * 1024)} MiB`,
  );
});
