// The audio module (ADR-0012 §1, ADR-0042 §7): the clip-buying child Job, evidence, the providers and each game's
// provider setting, the buy-once ledger and the purchase breaker, parallel to `images`. Depends on `jobs`
// (audio.generate runs on the engine with the platform leaf contract `guard` / `recordCost` / `deadline_ms`; the cleanup
// reads `inputHolders` and `readJob`; the daily per-game cleanup is a maintenance Job with its system schedule). The host
// binds it to the process's options before building it (`audioModuleWith`): the Gemini account from the platform
// configuration (the module reads no environment variable) and the process's in-flight sends.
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
import type { GeminiAccount } from "@erp4/platform/gemini";
import { z } from "zod";
import { type CleanupDeps, purgeExpiredAudio } from "./application/cleanup.ts";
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
import type { AudioJobs, AudioProviderAdapter } from "./application/ports.ts";
import type { AudioSends } from "./application/sends.ts";
import { frozenProviders, readSettings, type SettingsDeps, updateSettings } from "./application/settings.ts";
import { AUDIO_ERRORS } from "./contract/errors.ts";
import { AUDIO_MODULE_ID, type AudioProvider, type AudioService } from "./contract/index.ts";
import { callStore, evidenceStore, settingsStore } from "./infrastructure/audio-store.ts";
import { createFakeProvider } from "./infrastructure/fake-provider.ts";
import { createGeminiProvider } from "./infrastructure/gemini-provider.ts";
import { audioProviderChecker } from "./interface/config-checker.ts";
import { audioJobTypes, checkModel, PURGE_EVIDENCE_SCHEDULE } from "./interface/jobs.ts";
import { type AudioUseCases, audioRoutes } from "./interface/routes.ts";

export { type CleanupReport, purgeExpiredAudio } from "./application/cleanup.ts";
export type { Failpoint } from "./application/generate.ts";
export { type AudioSends, type AudioSendsOptions, createAudioSends } from "./application/sends.ts";
export {
  createFakeProvider,
  type FakeAction,
  type FakeProviderOptions,
  fakeAudio,
} from "./infrastructure/fake-provider.ts";

/** Module settings (`ERP4_AUDIO_EVIDENCE_RETENTION_DAYS`): not set keeps evidence and the ledger for ever (user 2026-12-13, ADR-0018 §4). */
export const AudioSettings = z.strictObject({
  evidence_retention_days: z.preprocess(integerFromText, z.int().min(1)).optional(),
});

/** What the host binds the module to (one value per process). */
export interface AudioModuleOptions {
  /** The Gemini account from the platform configuration; null when ERP4_GEMINI_API_KEY is unset (not configured). */
  readonly gemini: GeminiAccount | null;
  /** This process's in-flight sends; the worker stops them before the engine (`stop`). */
  readonly sends: AudioSends;
  /** The engine's clock (tests pass the same test clock to both). */
  readonly now?: () => Date;
  /** Tests only: adapters replacing the built-in ones (scripted fake failures, a paid stand-in). */
  readonly providers?: Partial<Record<AudioProvider, AudioProviderAdapter>>;
  /** Tests only: pause points of the send (crash windows). */
  readonly failpoint?: GenerateDeps["failpoint"];
  /** Waits between object write tries; tests resolve at once. */
  readonly delay?: (ms: number) => Promise<void>;
}

export interface AudioPartsOptions extends AudioModuleOptions {
  /** Days evidence and ledger rows are kept after creation (`evidence_retention_days`); null keeps them for ever. */
  readonly evidenceRetentionDays: number | null;
  readonly registry: Pick<FrozenRegistry, "game">;
  readonly database: Pick<Database, "transaction">;
  readonly storage: ObjectStorage;
  readonly audit: Audit;
  readonly logger: Logger;
  readonly jobs: AudioJobs;
}

const realDelay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref());

/** The wired parts: Job types, routes, the service and the cleanup use case (tests use the same). */
export function audioParts(options: AudioPartsOptions) {
  const now = options.now ?? (() => new Date());
  const calls = callStore();
  const evidence = evidenceStore();
  const retentionMs = options.evidenceRetentionDays === null ? null : options.evidenceRetentionDays * 86_400_000;
  const settings = settingsStore();
  const fake = options.providers?.FAKE ?? createFakeProvider();
  const gemini = options.providers?.GEMINI ?? (options.gemini === null ? null : createGeminiProvider(options.gemini));
  const settingsDeps: SettingsDeps = {
    settings,
    audit: options.audit,
    geminiConfigured: options.gemini !== null || options.providers?.GEMINI !== undefined,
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
      const adapter = id === "FAKE" ? fake : gemini;
      if (adapter === null) throw new AppError("AUDIO_PROVIDER_NOT_CONFIGURED", { detail: id });
      return adapter;
    },
    sends: options.sends,
    now,
    newId,
    sha256: sha256Hex,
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
  const useCases: AudioUseCases = {
    requireGame,
    listEvidence: (tx, gameId, query) => listEvidence(tx, evidenceDeps, gameId, query),
    evidenceToDownload: (tx, gameId, id) => evidenceToDownload(tx, evidenceDeps, gameId, id),
    readSettings: (tx, gameId) => readSettings(tx, settingsDeps, gameId),
    updateSettings: (tx, gameId, ifMatch, body) => updateSettings(tx, settingsDeps, gameId, ifMatch, body),
  };
  const service: AudioService = {
    frozenProviders: (tx, gameId) => frozenProviders(tx, settingsDeps, gameId),
    checkModel,
    lockEvidence: (tx, gameId, ids) => lockEvidence(tx, evidenceDeps, gameId, ids),
    readEvidence: (gameId, id) => readEvidence(options.database, evidenceDeps, gameId, id),
    pinEvidence: (tx, gameId, itemId, ids) => pinEvidence(tx, evidenceDeps, gameId, itemId, ids),
    unpinItems: (tx, itemIds) => evidenceDeps.evidence.unpinItems(tx, uuidsOf(itemIds)),
  };
  const routes = audioRoutes({ database: options.database, storage: options.storage, useCases });
  const purge = (gameId: string) => purgeExpiredAudio(cleanupDeps, gameId);
  const jobs = audioJobTypes({ generate: generateDeps, settings: settingsDeps, purge });
  const configChecker = audioProviderChecker({ registry: options.registry, settings });
  return { routes, service, jobs, useCases, configChecker, purge };
}

const declaration = { name: AUDIO_MODULE_ID, depends: ["jobs"], errors: AUDIO_ERRORS } as const;

/** The audio module bound to this process's options; the host builds this one. */
export function audioModuleWith(options: AudioModuleOptions) {
  return defineModule<typeof AudioSettings, AudioService>({
    settings: AudioSettings,
    ...declaration,
    depends: [...declaration.depends],
    build(ctx) {
      const { service, jobs, configChecker } = audioParts({
        ...options,
        evidenceRetentionDays: ctx.settings.evidence_retention_days ?? null,
        registry: ctx.registry,
        database: ctx.platform.database,
        storage: ctx.platform.storage,
        audit: ctx.platform.audit,
        logger: ctx.platform.logger,
        jobs: ctx.use<AudioJobs>("jobs"),
      });
      return {
        // V1–V4 (`audioParts().routes`) are recorded M11 in ADR-0040; the contract milestone is still earlier, and the
        // 0040 ↔ OpenAPI comparison refuses an endpoint after the delivered milestone. They join here (`routes`) when
        // the milestone moves to M11.
        service,
        jobs: jobs.types,
        queues: jobs.queues,
        schedules: [PURGE_EVIDENCE_SCHEDULE],
        configCheckers: [configChecker],
      };
    },
  });
}

/**
 * The declaration the host lists (name, dependencies, error codes). It has no process options: building it unbound is
 * a wiring bug, not a fallback to "Gemini not configured".
 */
export const audioModule = defineModule({
  settings: AudioSettings,
  ...declaration,
  depends: [...declaration.depends],
  build() {
    throw new Error("The audio module is built through audioModuleWith(options): the host binds its options first");
  },
});
