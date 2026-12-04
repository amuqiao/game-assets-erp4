// worker process (ADR-0014): DBOS executor with the single wrapper workflow, the queues, the minute task (reconcile,
// heartbeat, scanners) and the thread pool.

import { IMAGE_PROVIDER_TIMEOUT_MS } from "@erp4/mod-images";
import { assembleHost, clipMatcher, createImageSends, createTextSends } from "../host/index.ts";
import {
  jobsSettings,
  onShutdown,
  openaiAccount,
  openProcess,
  syncGradeLadders,
  syncProducts,
} from "../host/process.ts";

const parts = openProcess("worker", process.env);
const sends = createImageSends();
const textSends = createTextSends();
const host = assembleHost({
  platform: { database: parts.database, storage: parts.storage, audit: parts.audit, logger: parts.logger },
  settings: parts.config.modules,
  engine: {
    databaseUrl: parts.config.platform.ERP4_DATABASE_URL,
    computeThreads: jobsSettings(parts.config).compute_threads,
  },
  images: { openai: openaiAccount(parts.config.platform), sends, matcher: clipMatcher() },
  texts: { openai: openaiAccount(parts.config.platform), sends: textSends },
});
const { engine } = host;
await syncProducts(host, parts);
await syncGradeLadders(host, parts, { regrade: false });
await engine.launchWorker();
parts.logger.info({ event: "worker.started", types: host.types.map((t) => t.type) }, "worker started");

onShutdown(parts.logger, async () => {
  // Only paid sends are drained (ADR-0015 §8): DBOS has no way to stop dequeuing, and a CPU leaf is deterministic, so
  // waiting for it costs as much as recomputing after recovery. Image and text sends drain at the same time, so the
  // two share one budget (the provider timeout, which PM2's `kill_timeout` also has to cover once).
  const [imagesDrained, textsDrained] = await Promise.all([
    sends.stop(IMAGE_PROVIDER_TIMEOUT_MS),
    textSends.stop(IMAGE_PROVIDER_TIMEOUT_MS),
  ]);
  if (!imagesDrained)
    parts.logger.warn({ event: "images.sends_not_drained", keys: sends.keys() }, "image sends still in flight");
  if (!textsDrained)
    parts.logger.warn(
      { event: "texts.sends_not_drained", in_flight: textSends.inFlight },
      "text sends still in flight",
    );
  // From here the engine is stopping: errors caused by the abort or the terminated threads are not failures of the
  // Jobs (ADR-0015 §8); DBOS recovers the workflows when the worker starts again.
  await engine.shutdown();
  await parts.close();
});
