// worker process (ADR-0014): DBOS executor with the single wrapper workflow, the queues, the minute task (reconcile,
// heartbeat, scanners) and the thread pool.

import { IMAGE_PROVIDER_TIMEOUT_MS } from "@erp4/mod-images";
import { assembleHost, createImageSends } from "../host/index.ts";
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
const host = assembleHost({
  platform: { database: parts.database, storage: parts.storage, audit: parts.audit, logger: parts.logger },
  settings: parts.config.modules,
  engine: {
    databaseUrl: parts.config.platform.ERP4_DATABASE_URL,
    computeThreads: jobsSettings(parts.config).compute_threads,
  },
  images: { openai: openaiAccount(parts.config.platform), sends },
  texts: { openai: openaiAccount(parts.config.platform) },
});
const { engine } = host;
await syncProducts(host, parts);
await syncGradeLadders(host, parts, { regrade: false });
await engine.launchWorker();
parts.logger.info({ event: "worker.started", types: host.types.map((t) => t.type) }, "worker started");

onShutdown(parts.logger, async () => {
  // In-flight image sends first (ADR-0019 §3): refuse new ones, wait for the rest up to the provider timeout.
  const drained = await sends.stop(IMAGE_PROVIDER_TIMEOUT_MS);
  if (!drained)
    parts.logger.warn({ event: "images.sends_not_drained", keys: sends.keys() }, "image sends still in flight");
  await engine.shutdown();
  await parts.close();
});
