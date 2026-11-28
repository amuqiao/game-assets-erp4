// api process (ADR-0039 §1): Fastify on the loopback address only; Job admission through the DBOS client.
import { createApiApp } from "../host/http/api-app.ts";
import { assembleHost, createEngine } from "../host/index.ts";
import { jobsSettings, onShutdown, openProcess, syncProducts } from "../host/process.ts";
import { systemStatusProbe } from "../host/system-status.ts";

const parts = openProcess("api", process.env);
const { platform } = parts.config;
if (platform.ERP4_PLAY_HOST !== undefined)
  throw new Error("ERP4_PLAY_HOST: the LAN play listener arrives in M4; leave it empty until then");

const host = assembleHost({
  platform: { database: parts.database, storage: parts.storage, audit: parts.audit, logger: parts.logger },
  settings: parts.config.modules,
});
const engine = createEngine(host, {
  database: parts.database,
  databaseUrl: platform.ERP4_DATABASE_URL,
  logger: parts.logger,
  audit: parts.audit,
  computeThreads: jobsSettings(parts.config).compute_threads,
});
await engine.connect();
await syncProducts(host, parts);

const app = await createApiApp({
  logger: parts.logger,
  errors: host.assembled.registry.errors,
  routes: host.assembled.routes.map((r) => r.value),
  status: systemStatusProbe({ pool: parts.database.pool, storage: parts.storage, logger: parts.logger }),
});
await app.listen({ host: platform.ERP4_API_HOST, port: platform.ERP4_API_PORT });

onShutdown(parts.logger, async () => {
  await app.close();
  await engine.shutdown();
  await parts.close();
});
