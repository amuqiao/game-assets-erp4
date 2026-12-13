// The offline OpenAPI export (ADR-0005 §2): assemble every module and game and build the api routes without touching
// the database, object storage or DBOS — any use of them throws — then read the document. tooling/export-openapi
// writes it to packages/api-types; the contract tests regenerate it to catch drift.
import { Writable } from "node:stream";
import { createLogger, type Logger, type PlatformBase } from "@erp4/platform";
import { configIssueSource } from "./config-issues.ts";
import { createApiApp } from "./http/api-app.ts";
import type { PlayerBuild } from "./http/players.ts";
import { assembleHost, clipMatcher, createAudioSends, createImageSends, MODULES } from "./index.ts";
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

/** The real assembly with no database, storage, audit or engine behind it (anything that touches them throws). */
export function offlineAssembly(logger: Logger = createLogger({ level: "fatal", destination: discard() })) {
  const platform: PlatformBase = {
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
    images: { openai: null, sends: createImageSends(), matcher: clipMatcher() },
    audio: { gemini: null, sends: createAudioSends() },
    texts: { openai: null },
  });
  return {
    logger,
    errors: host.assembled.registry.errors,
    routes: host.assembled.routes.map((r) => r.value),
    configIssues: configIssueSource(host, platform.database),
  };
}

function discard(): Writable {
  return new Writable({ write: (_chunk, _encoding, done) => done() });
}

/**
 * The api app over the offline assembly (routes that would touch the database or storage throw). `status` stands in
 * for the system status probe (http tests pass a fake); `options` let http tests serve player builds and capture logs.
 */
export async function createOfflineApiApp(
  status: () => Promise<SystemStatus> = untouchable("system status"),
  options: { readonly players?: readonly PlayerBuild[]; readonly logger?: Logger } = {},
) {
  return createApiApp({ ...offlineAssembly(options.logger), status, players: options.players ?? [] });
}

export async function buildOpenApiDocument(): Promise<Record<string, unknown>> {
  const app = await createOfflineApiApp();
  try {
    return app.swagger() as unknown as Record<string, unknown>;
  } finally {
    await app.close();
  }
}
