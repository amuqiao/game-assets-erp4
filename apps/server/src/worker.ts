// worker process (ADR-0014): DBOS executor with the single wrapper workflow, the queues, the minute task (reconcile,
// heartbeat, scanners) and the thread pool.
import { assembleHost } from "../host/index.ts";
import { jobsSettings, onShutdown, openProcess, syncGradeLadders, syncProducts } from "../host/process.ts";

const parts = openProcess("worker", process.env);
const host = assembleHost({
  platform: { database: parts.database, storage: parts.storage, audit: parts.audit, logger: parts.logger },
  settings: parts.config.modules,
  engine: {
    databaseUrl: parts.config.platform.ERP4_DATABASE_URL,
    computeThreads: jobsSettings(parts.config).compute_threads,
  },
});
const { engine } = host;
await syncProducts(host, parts);
await syncGradeLadders(host, parts, { regrade: false });
await engine.launchWorker();
parts.logger.info({ event: "worker.started", types: host.types.map((t) => t.type) }, "worker started");

onShutdown(parts.logger, async () => {
  await engine.shutdown();
  await parts.close();
});
