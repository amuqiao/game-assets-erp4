// api process (ADR-0039 §1): Fastify on the loopback address only; Job admission through the DBOS client. Player
// builds are checked before anything else starts (ADR-0029 §1); the LAN play listener (ADR-0029 §4) is a second
// Fastify instance with the play gateway and the player builds only, started when ERP4_PLAY_HOST is set.
import { configIssueSource } from "../host/config-issues.ts";
import { createApiApp, servedRoutes } from "../host/http/api-app.ts";
import { createLanApp } from "../host/http/lan-app.ts";
import { playerBuilds } from "../host/http/players.ts";
import { assembleHost, clipMatcher, createAudioSends, createImageSends } from "../host/index.ts";
import {
  geminiAccount,
  jobsSettings,
  migrateExporters,
  onShutdown,
  openaiAccount,
  openProcess,
  registerGames,
  submitUpgrades,
  syncGradeLadders,
  syncProducts,
  syncSystemSchedules,
} from "../host/process.ts";
import { lanGatewayStatus, systemStatusProbe } from "../host/system-status.ts";

const parts = openProcess("api", process.env);
const { platform } = parts.config;
// The configuration requires the public host whenever ERP4_PLAY_HOST turns the listener on.
const lan =
  platform.ERP4_PLAY_HOST === undefined || platform.ERP4_PLAY_PUBLIC_HOST === undefined
    ? null
    : {
        host: platform.ERP4_PLAY_HOST,
        publicHost: platform.ERP4_PLAY_PUBLIC_HOST,
        publicUrl: `http://${platform.ERP4_PLAY_PUBLIC_HOST}`,
      };

const host = assembleHost({
  platform: { database: parts.database, storage: parts.storage, audit: parts.audit, logger: parts.logger },
  settings: parts.config.modules,
  engine: { databaseUrl: platform.ERP4_DATABASE_URL, computeThreads: jobsSettings(parts.config).compute_threads },
  play: { apiUrl: platform.ERP4_API_URL.replace(/\/+$/, ""), lanUrl: lan?.publicUrl ?? null },
  images: { openai: openaiAccount(platform), sends: createImageSends(), matcher: clipMatcher() },
  audio: { gemini: geminiAccount(platform), sends: createAudioSends() },
  texts: { openai: openaiAccount(platform) },
});
const players = playerBuilds(host.assembled.registry.games);
const { engine } = host;
await engine.connect();
await registerGames(host, parts);
await syncProducts(host, parts);
await migrateExporters(host, parts);
await syncGradeLadders(host, parts, { regrade: true });
// 升级在产品同步之后：有待确认的产品计划时不提交（ADR-0043 §8）。
await submitUpgrades(host, parts);
// Only the api syncs system schedules (ADR-0017 §1); the worker's scan handles the rows that exist.
await syncSystemSchedules(host, parts, new Date());

// D1 is in the offline OpenAPI export always, but served only with ERP4_DEV_ENDPOINTS=true (ADR-0040 §5.2).
const routes = servedRoutes(
  host.assembled.routes.map((r) => r.value),
  { devEndpoints: platform.ERP4_DEV_ENDPOINTS },
);
const errors = host.assembled.registry.errors;
const lanApp =
  lan === null
    ? null
    : await createLanApp({ logger: parts.logger, errors, routes, players, publicHost: lan.publicHost });

const app = await createApiApp({
  logger: parts.logger,
  errors,
  routes,
  players,
  configIssues: configIssueSource(host, parts.database),
  status: systemStatusProbe({
    database: parts.database,
    storage: parts.storage,
    jobs: engine,
    logger: parts.logger,
    ...(lanApp === null || lan === null ? {} : { playGateway: lanGatewayStatus(lanApp.server, lan.publicUrl) }),
  }),
});
await app.listen({ host: platform.ERP4_API_HOST, port: platform.ERP4_API_PORT });
if (lanApp !== null && lan !== null) {
  await lanApp.listen({ host: lan.host, port: platform.ERP4_PLAY_PORT });
  parts.logger.info({ event: "play.lan_listening", address: lan.publicUrl }, "LAN play listener started");
}

onShutdown(parts.logger, async () => {
  await lanApp?.close();
  await app.close();
  await engine.shutdown();
  await parts.close();
});
