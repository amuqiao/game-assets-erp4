// The offline OpenAPI export (ADR-0005 §2): assemble every module and game and build the api routes without touching
// the database, object storage or DBOS — any use of them throws — then read the document. tooling/export-openapi
// writes it to packages/api-types; the contract tests regenerate it to catch drift.
import { Writable } from "node:stream";
import { createLogger, type PlatformServices } from "@erp4/platform";
import { createApiApp } from "./http/api-app.ts";
import { assembleHost, createImageSends, MODULES } from "./index.ts";
import type { SystemStatus } from "./system-status.ts";

function untouchable<T>(part: string): T {
  return new Proxy(
    {},
    {
      get: (_target, name) => {
        throw new Error(`The offline OpenAPI export touched the ${part} (${String(name)})`);
      },
    },
  ) as T;
}

/** Module settings at their defaults: the export reads no environment. */
function defaultSettings(): Record<string, unknown> {
  return Object.fromEntries(
    MODULES.flatMap(({ module }) => (module.settings === undefined ? [] : [[module.name, module.settings.parse({})]])),
  );
}

/**
 * The api app over the real assembly with no database, storage, audit or engine behind it (routes that would touch
 * them throw). `status` stands in for the system status probe (http tests pass a fake).
 */
export async function createOfflineApiApp(status: () => Promise<SystemStatus> = untouchable("system status")) {
  const discard = new Writable({ write: (_chunk, _encoding, done) => done() });
  const logger = createLogger({ level: "fatal", destination: discard });
  const platform: PlatformServices = {
    database: untouchable("database"),
    storage: untouchable("object storage"),
    audit: untouchable("audit"),
    logger,
  };
  // The engine is created and frozen but never connected: the URL is never dialed.
  const host = assembleHost({
    platform,
    settings: defaultSettings(),
    engine: { databaseUrl: "postgres://offline.invalid/erp4", computeThreads: 1 },
    images: { openai: null, sends: createImageSends() },
  });
  return createApiApp({
    logger,
    errors: host.assembled.registry.errors,
    routes: host.assembled.routes.map((r) => r.value),
    status,
  });
}

export async function buildOpenApiDocument(): Promise<Record<string, unknown>> {
  const app = await createOfflineApiApp();
  try {
    return app.swagger() as unknown as Record<string, unknown>;
  } finally {
    await app.close();
  }
}
