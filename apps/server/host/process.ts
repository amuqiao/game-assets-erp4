// What every backend process opens first (ADR-0022): the strict configuration, the logger (readable on stdout when
// ERP4_LOG_PRETTY, JSON Lines in var/log either way), the database pool, object storage and the audit port.
import { fileURLToPath } from "node:url";
import type { JobsSettings } from "@erp4/jobs";
import type { AlbumsService } from "@erp4/mod-albums";
import type { GamesService } from "@erp4/mod-games";
import type { ItemsService } from "@erp4/mod-items";
import type { ProductsService } from "@erp4/mod-products";
import type { SystemSyncReport } from "@erp4/mod-schedules";
import {
  type Audit,
  createAudit,
  createDatabase,
  createLogger,
  createS3Storage,
  type Database,
  type Environment,
  type LoadedConfig,
  type Logger,
  loadConfig,
  newId,
  type PlatformConfig,
  runInContext,
  type S3Storage,
} from "@erp4/platform";
import type { GeminiAccount } from "@erp4/platform/gemini";
import type { OpenAIAccount } from "@erp4/platform/openai";
import type { z } from "zod";
import { type Host, MODULES } from "./index.ts";
import { requireSchedules } from "./system-schedules.ts";

export interface ProcessParts {
  readonly config: LoadedConfig;
  readonly logger: Logger;
  readonly database: Database;
  readonly storage: S3Storage;
  readonly audit: Audit;
  close(): Promise<void>;
}

export function openProcess(name: "api" | "worker" | "migrate", env: Environment): ProcessParts {
  const config = loadConfig(
    env,
    MODULES.flatMap(({ module }) =>
      module.settings === undefined ? [] : [{ name: module.name, settings: module.settings }],
    ),
  );
  const platform = config.platform;
  const logger = createLogger({
    level: platform.ERP4_LOG_LEVEL,
    file: `var/log/${name}.jsonl`,
    ...(platform.ERP4_LOG_PRETTY ? { pretty: fileURLToPath(import.meta.resolve("pino-pretty")) } : {}),
  });
  const database = createDatabase({
    url: platform.ERP4_DATABASE_URL,
    poolMax: platform.ERP4_DATABASE_POOL_MAX,
    logger,
  });
  const storage = createS3Storage({
    endpoint: platform.ERP4_S3_ENDPOINT,
    region: platform.ERP4_S3_REGION,
    forcePathStyle: platform.ERP4_S3_FORCE_PATH_STYLE,
    bucket: platform.ERP4_S3_BUCKET,
    accessKeyId: platform.ERP4_S3_ACCESS_KEY_ID,
    secretAccessKey: platform.ERP4_S3_SECRET_ACCESS_KEY,
  });
  return {
    config,
    logger,
    database,
    storage,
    audit: createAudit(),
    async close() {
      storage.close();
      await database.close();
    },
  };
}

/** The OpenAI account from the platform configuration (ADR-0019 §2); null when ERP4_OPENAI_API_KEY is unset. */
export function openaiAccount(platform: PlatformConfig): OpenAIAccount | null {
  if (platform.ERP4_OPENAI_API_KEY === undefined) return null;
  return { apiKey: platform.ERP4_OPENAI_API_KEY, baseUrl: platform.ERP4_OPENAI_BASE_URL ?? null };
}

/** The Gemini account from the platform configuration (ADR-0042 §7); null when ERP4_GEMINI_API_KEY is unset. */
export function geminiAccount(platform: PlatformConfig): GeminiAccount | null {
  if (platform.ERP4_GEMINI_API_KEY === undefined) return null;
  return { apiKey: platform.ERP4_GEMINI_API_KEY, baseUrl: platform.ERP4_GEMINI_BASE_URL ?? null };
}

export function jobsSettings(config: LoadedConfig): z.output<typeof JobsSettings> {
  return config.modules.jobs as z.output<typeof JobsSettings>;
}

/**
 * The worker's start-up check (ADR-0043 §2): the api has synced this code, so the effective declarations of the
 * products not frozen are the code's. A mismatch means the api runs other code or has not started: refuse to start.
 */
export async function assertProductsSynced(host: Host, parts: ProcessParts): Promise<void> {
  const games = host.assembled.services.get("games") as GamesService;
  const stale = await parts.database.transaction((tx) => games.staleGames(tx));
  if (stale.length > 0)
    throw new Error(
      `Product declarations of ${stale.join(", ")} differ from this code: start the api first (it syncs them)`,
    );
}

/** 启动时登记代码里的游戏（ADR-0043 §8），api 进程，STARTUP 工作单元、自己的事务；先于产品同步。 */
export async function registerGames(host: Host, parts: ProcessParts): Promise<void> {
  const games = host.assembled.services.get("games") as GamesService;
  await runInContext({ request_id: newId(), source: "STARTUP" }, () =>
    parts.database.transaction((tx) => games.registerGames(tx)),
  );
  parts.logger.info({ event: "games.registered" }, "games registered");
}

/** 启动时把册上登记的旧导出器换成新名（ADR-0043 §8），api 进程；旧名仍被发布记录引用的不动，列在配置问题里。 */
export async function migrateExporters(host: Host, parts: ProcessParts): Promise<void> {
  const albums = host.assembled.services.get("albums") as AlbumsService;
  const migrated = await runInContext({ request_id: newId(), source: "STARTUP" }, () =>
    parts.database.transaction((tx) => albums.migrateExporters(tx)),
  );
  parts.logger.info({ event: "albums.exporters_migrated", albums: Object.fromEntries(migrated) }, "exporters migrated");
}

/** 启动时提交每个游戏的下一个数据升级（ADR-0043 §8），api 进程，在产品同步之后。 */
export async function submitUpgrades(host: Host, parts: ProcessParts): Promise<void> {
  const games = host.assembled.services.get("games") as GamesService;
  const submitted = await runInContext({ request_id: newId(), source: "STARTUP" }, () =>
    parts.database.transaction((tx) => games.submitUpgrades(tx)),
  );
  parts.logger.info({ event: "games.upgrades_submitted", submitted }, "game upgrades submitted");
}

/** The start-up product sync (ADR-0023 §2, ADR-0043), api process only, as a STARTUP unit of work in its own transaction. */
export async function syncProducts(host: Host, parts: ProcessParts): Promise<void> {
  const games = host.assembled.services.get("games") as GamesService;
  const products = host.assembled.services.get("products") as ProductsService;
  const report = await runInContext({ request_id: newId(), source: "STARTUP" }, () =>
    parts.database.transaction((tx) => games.syncProducts(tx)),
  );
  // Counting reads every item of a product with a pending entry: its own transaction, after the sync's locks are released.
  for (const { id } of host.assembled.registry.games)
    await runInContext({ request_id: newId(), source: "STARTUP", game_id: id }, () =>
      parts.database.transaction((tx) => products.countImpact(tx, id)),
    );
  parts.logger.info({ event: "games.products_synced", ...report }, "products synced");
}

/**
 * The start-up ladder sync (ADR-0023 §4), after the product sync, as a STARTUP unit of work in its own transaction:
 * every declared product gets a ladder row; only the api process (`regrade: true`) regrades a product whose code
 * default changed.
 */
export async function syncGradeLadders(
  host: Host,
  parts: ProcessParts,
  options: { readonly regrade: boolean },
): Promise<void> {
  const items = host.assembled.services.get("items") as ItemsService;
  const report = await runInContext({ request_id: newId(), source: "STARTUP" }, () =>
    parts.database.transaction((tx) => items.syncGradeLadders(tx, options)),
  );
  parts.logger.info({ event: "items.grade_ladders_synced", ...report }, "grade ladders synced");
}

/**
 * The start-up sync of system schedules (ADR-0017 §1), api process only, as a STARTUP unit of work in its own
 * transaction: the declared rows upserted at `now` (paused ones stay paused, an unchanged rule keeps its next ring),
 * the undeclared ones deleted. A worker started before it scans only the rows already there.
 */
export async function syncSystemSchedules(
  host: Host,
  parts: Pick<ProcessParts, "database" | "logger">,
  now: Date,
): Promise<SystemSyncReport> {
  const schedules = requireSchedules(host.assembled);
  const report = await runInContext({ request_id: newId(), source: "STARTUP" }, () =>
    parts.database.transaction((tx) => schedules.syncSystem(tx, host.systemSchedules, now)),
  );
  parts.logger.info({ event: "schedules.system_synced", ...report }, "system schedules synced");
  return report;
}

/** Runs `stop` once on SIGINT / SIGTERM, then exits. */
export function onShutdown(logger: Logger, stop: () => Promise<void>): void {
  let stopping = false;
  const handler = (signal: NodeJS.Signals) => {
    if (stopping) return;
    stopping = true;
    logger.info({ event: "process.stopping", signal }, "stopping");
    stop().then(
      () => process.exit(0),
      (error: unknown) => {
        logger.error({ event: "process.stop_failed", err: error }, "stop failed");
        process.exit(1);
      },
    );
  };
  process.once("SIGINT", handler);
  process.once("SIGTERM", handler);
}
