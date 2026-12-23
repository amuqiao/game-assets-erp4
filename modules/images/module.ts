// The images module (ADR-0012 §1, ADR-0019): the image-buying child Job, evidence, the providers and each game's
// provider setting, the buy-once ledger and the purchase breaker. Depends on `jobs` (images.generate runs on the
// engine with the platform leaf contract `guard` / `recordCost` / `deadline_ms`; the cleanup reads `inputHolders` and
// `readJob`; the daily per-game cleanup is a maintenance Job with its system schedule). The host binds it to the process's options before building it (`imagesModuleWith`): the OpenAI account
// from the platform configuration (the module reads no environment variable) and the process's in-flight sends.

import {
  AppError,
  type Audit,
  type Database,
  defineModule,
  type FrozenRegistry,
  integerFromText,
  type Logger,
  newId,
  type ObjectStorage,
  sha256Hex,
} from "@erp4/platform";
import type { OpenAIAccount } from "@erp4/platform/openai";
import { z } from "zod";
import { type CleanupDeps, purgeExpiredImages } from "./application/cleanup.ts";
import {
  type EvidenceDeps,
  evidenceToDownload,
  listEvidence,
  lockEvidence,
  pinEvidence,
  readEvidence,
  uuidsOf,
} from "./application/evidence.ts";
import type { GenerateDeps } from "./application/generate.ts";
import type { ImageMatcher } from "./application/match.ts";
import type { ImageProvider, ImagesJobs } from "./application/ports.ts";
import type { ImageSends } from "./application/sends.ts";
import { frozenProvider, readSettings, type SettingsDeps, updateSettings } from "./application/settings.ts";
import { IMAGES_ERRORS } from "./contract/errors.ts";
import { IMAGES_MODULE_ID, type ImagesService } from "./contract/index.ts";
import type { ProviderId } from "./domain/models.ts";
import { createFakeProvider } from "./infrastructure/fake-provider.ts";
import { imagesGameData } from "./infrastructure/game-data.ts";
import { callStore, evidenceStore, settingsStore } from "./infrastructure/images-store.ts";
import { createOpenAIProvider } from "./infrastructure/openai-provider.ts";
import { pngSize } from "./infrastructure/png.ts";
import { imageProviderChecker } from "./interface/config-checker.ts";
import { checkModel, imagesJobTypes, PURGE_EVIDENCE_SCHEDULE } from "./interface/jobs.ts";
import { type ImagesUseCases, imagesRoutes } from "./interface/routes.ts";

export { type CleanupReport, purgeExpiredImages } from "./application/cleanup.ts";
export type { Failpoint } from "./application/generate.ts";
export type { ImageMatcher, RgbImage } from "./application/match.ts";
export { createImageSends, type ImageSends, type ImageSendsOptions } from "./application/sends.ts";
export {
  CLIP_MODEL,
  CLIP_MODEL_NAME,
  type ClipMatcherOptions,
  clipModelDir,
  createClipMatcher,
} from "./infrastructure/clip-matcher.ts";
export { createFakeMatcher, FAKE_MATCHER_MODEL, type FakeMatcherOptions } from "./infrastructure/fake-matcher.ts";
export { createFakeProvider, type FakeAction, type FakeProviderOptions } from "./infrastructure/fake-provider.ts";

/** Module settings (`ERP4_IMAGES_EVIDENCE_RETENTION_DAYS`): not set keeps evidence and the ledger for ever (user 2026-12-13, ADR-0018 §4). */
export const ImagesSettings = z.strictObject({
  evidence_retention_days: z.preprocess(integerFromText, z.int().min(1)).optional(),
});

/** What the host binds the module to (one value per process). */
export interface ImagesModuleOptions {
  /** The OpenAI account from the platform configuration; null when ERP4_OPENAI_API_KEY is unset (not configured). */
  readonly openai: OpenAIAccount | null;
  /** This process's in-flight sends; the worker stops them before the engine (`stop`). */
  readonly sends: ImageSends;
  /**
   * The image–text matcher of `images.match` (ADR-0019 §16): the processes pass the local CLIP matcher (loaded on first
   * use), tests a fake one. Required: no default, so a test never loads the real model by accident.
   */
  readonly matcher: ImageMatcher;
  /** The engine's clock (tests pass the same test clock to both). */
  readonly now?: () => Date;
  /** Tests only: adapters replacing the built-in ones (scripted fake failures, a paid stand-in). */
  readonly providers?: Partial<Record<ProviderId, ImageProvider>>;
  /** Tests only: pause points of the send (crash windows). */
  readonly failpoint?: GenerateDeps["failpoint"];
  /** Waits between object write tries; tests resolve at once. */
  readonly delay?: (ms: number) => Promise<void>;
}

export interface ImagesPartsOptions extends ImagesModuleOptions {
  /** Days evidence and ledger rows are kept after creation (`evidence_retention_days`); null keeps them for ever. */
  readonly evidenceRetentionDays: number | null;
  readonly registry: Pick<FrozenRegistry, "game">;
  readonly database: Pick<Database, "transaction">;
  readonly storage: ObjectStorage;
  readonly audit: Audit;
  readonly logger: Logger;
  readonly jobs: ImagesJobs;
}

const realDelay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref());

/** The wired parts: Job types, routes, the service and the cleanup use case (tests use the same). */
export function imagesParts(options: ImagesPartsOptions) {
  const now = options.now ?? (() => new Date());
  const calls = callStore();
  const evidence = evidenceStore();
  const retentionMs = options.evidenceRetentionDays === null ? null : options.evidenceRetentionDays * 86_400_000;
  const fake = options.providers?.FAKE ?? createFakeProvider();
  const openai = options.providers?.OPENAI ?? (options.openai === null ? null : createOpenAIProvider(options.openai));
  const settingsDeps: SettingsDeps = {
    settings: settingsStore(),
    audit: options.audit,
    openaiConfigured: options.openai !== null || options.providers?.OPENAI !== undefined,
    now,
  };
  const evidenceDeps: EvidenceDeps = {
    evidence,
    objects: options.storage,
    sha256: sha256Hex,
    now,
    retention_ms: retentionMs,
  };
  const generateDeps: GenerateDeps = {
    database: options.database,
    calls,
    evidence,
    objects: options.storage,
    jobs: options.jobs,
    provider: (id) => {
      const adapter = id === "FAKE" ? fake : openai;
      if (adapter === null) throw new AppError("IMAGE_PROVIDER_NOT_CONFIGURED", { detail: id });
      return adapter;
    },
    sends: options.sends,
    now,
    newId,
    sha256: sha256Hex,
    pngSize,
    delay: options.delay ?? realDelay,
    logger: options.logger,
    ...(options.failpoint === undefined ? {} : { failpoint: options.failpoint }),
  };
  const cleanupDeps: CleanupDeps = {
    database: options.database,
    calls,
    evidence,
    objects: options.storage,
    jobs: options.jobs,
    now,
    retention_ms: retentionMs,
    logger: options.logger,
  };
  const requireGame = (gameId: string) => {
    if (options.registry.game(gameId) === undefined) throw new AppError("GAME_NOT_FOUND", { detail: gameId });
  };
  const useCases: ImagesUseCases = {
    requireGame,
    listEvidence: (tx, gameId, query) => listEvidence(tx, evidenceDeps, gameId, query),
    evidenceToDownload: (tx, gameId, id) => evidenceToDownload(tx, evidenceDeps, gameId, id),
    readSettings: (tx, gameId) => readSettings(tx, settingsDeps, gameId),
    updateSettings: (tx, gameId, ifMatch, body) => updateSettings(tx, settingsDeps, gameId, ifMatch, body),
  };
  const service: ImagesService = {
    frozenProvider: (tx, gameId) => frozenProvider(tx, settingsDeps, gameId),
    checkModel,
    lockEvidence: (tx, gameId, ids) => lockEvidence(tx, evidenceDeps, gameId, ids),
    readEvidence: (gameId, id) => readEvidence(options.database, evidenceDeps, gameId, id),
    pinEvidence: (tx, gameId, itemId, ids) => pinEvidence(tx, evidenceDeps, gameId, itemId, ids),
    unpinItems: (tx, itemIds) => evidenceDeps.evidence.unpinItems(tx, uuidsOf(itemIds)),
  };
  const routes = imagesRoutes({ database: options.database, storage: options.storage, useCases });
  const purge = (gameId: string) => purgeExpiredImages(cleanupDeps, gameId);
  const jobs = imagesJobTypes({ generate: generateDeps, matcher: options.matcher, settings: settingsDeps, purge });
  const configChecker = imageProviderChecker({ registry: options.registry, settings: settingsDeps.settings });
  return { routes, service, jobs, useCases, configChecker, purge };
}

const declaration = { name: IMAGES_MODULE_ID, depends: ["jobs"], errors: IMAGES_ERRORS } as const;

/** The images module bound to this process's options; the host builds this one. */
export function imagesModuleWith(options: ImagesModuleOptions) {
  return defineModule<typeof ImagesSettings, ImagesService>({
    settings: ImagesSettings,
    ...declaration,
    depends: [...declaration.depends],
    build(ctx) {
      const { routes, service, jobs, configChecker } = imagesParts({
        ...options,
        evidenceRetentionDays: ctx.settings.evidence_retention_days ?? null,
        registry: ctx.registry,
        database: ctx.platform.database,
        storage: ctx.platform.storage,
        audit: ctx.platform.audit,
        logger: ctx.platform.logger,
        jobs: ctx.use<ImagesJobs>("jobs"),
      });
      return {
        routes,
        service,
        jobs: jobs.types,
        queues: jobs.queues,
        schedules: [PURGE_EVIDENCE_SCHEDULE],
        configCheckers: [configChecker],
        gameData: [imagesGameData(ctx.platform.storage)],
      };
    },
  });
}

/**
 * The declaration the host lists (name, dependencies, error codes). It has no process options: building it unbound is
 * a wiring bug, not a fallback to "OpenAI not configured".
 */
export const imagesModule = defineModule({
  settings: ImagesSettings,
  ...declaration,
  depends: [...declaration.depends],
  build() {
    throw new Error("The images module is built through imagesModuleWith(options): the host binds its options first");
  },
});
