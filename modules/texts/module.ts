// The texts module (ADR-0019 §8–§15, ADR-0012 §1): the text-generation child Job `texts.generate`, its providers and each
// game's provider setting. Depends on `jobs` (it runs on the engine with the platform leaf contract `guard` /
// `deadline_ms` / `signal` and the root admission hook). No other module depends on it: games submit it as a child by
// type name. The host binds it to the process's options before building it (`textsModuleWith`): the OpenAI account
// from the platform configuration (the module reads no environment variable), shared with images.
import { AppError, type Audit, type Database, defineModule, type FrozenRegistry, type Logger } from "@erp4/platform";
import type { OpenAIAccount } from "@erp4/platform/openai";
import type { GenerateDeps } from "./application/generate.ts";
import type { TextSends } from "./application/sends.ts";
import { readSettings, type SettingsDeps, updateSettings } from "./application/settings.ts";
import { TEXTS_ERRORS } from "./contract/errors.ts";
import { TEXTS_MODULE_ID } from "./contract/index.ts";
import { createFakeTextProvider, type FakeTextOptions } from "./infrastructure/fake-provider.ts";
import { textsGameData } from "./infrastructure/game-data.ts";
import { createOpenAITextProvider } from "./infrastructure/openai-provider.ts";
import { settingsStore } from "./infrastructure/texts-store.ts";
import { textProviderChecker } from "./interface/config-checker.ts";
import { textsJobTypes } from "./interface/jobs.ts";
import { type TextsUseCases, textsRoutes } from "./interface/routes.ts";

export type { TextOutcome, TextRequest } from "./application/ports.ts";
export { createTextSends, type TextSends } from "./application/sends.ts";
export { createFakeTextProvider, type FakeTextOptions, fakeOutcome } from "./infrastructure/fake-provider.ts";

/** What the host binds the module to (one value per process). */
export interface TextsModuleOptions {
  /** The OpenAI account from the platform configuration; null when ERP4_OPENAI_API_KEY is unset (not configured). */
  readonly openai: OpenAIAccount | null;
  /** The engine's clock (tests pass the same test clock to both). */
  readonly now?: () => Date;
  /** Tests only: the fake provider's script (refusals, unavailability, unusable output, waits). */
  readonly fake?: FakeTextOptions;
  /** The worker's in-flight requests, drained when it stops (ADR-0015 §8); only the worker executes Jobs. */
  readonly sends?: TextSends;
}

export interface TextsPartsOptions extends TextsModuleOptions {
  readonly registry: Pick<FrozenRegistry, "game">;
  readonly database: Pick<Database, "transaction">;
  readonly audit: Audit;
  readonly logger: Logger;
}

/** The wired parts: Job types, routes and the use cases (tests use the same). */
export function textsParts(options: TextsPartsOptions) {
  const now = options.now ?? (() => new Date());
  const fake = createFakeTextProvider(options.fake);
  const openai = options.openai === null ? null : createOpenAITextProvider(options.openai);
  const settingsDeps: SettingsDeps = {
    settings: settingsStore(),
    audit: options.audit,
    openaiConfigured: options.openai !== null,
    now,
  };
  const generateDeps: GenerateDeps = {
    database: options.database,
    provider: (id) => {
      const adapter = id === "FAKE" ? fake : openai;
      if (adapter === null) throw new AppError("TEXT_PROVIDER_NOT_CONFIGURED", { detail: id });
      return adapter;
    },
    now,
    logger: options.logger,
    ...(options.sends === undefined ? {} : { sends: options.sends }),
  };
  const useCases: TextsUseCases = {
    requireGame: (gameId) => {
      if (options.registry.game(gameId) === undefined) throw new AppError("GAME_NOT_FOUND", { detail: gameId });
    },
    readSettings: (tx, gameId) => readSettings(tx, settingsDeps, gameId),
    updateSettings: (tx, gameId, ifMatch, body) => updateSettings(tx, settingsDeps, gameId, ifMatch, body),
  };
  const routes = textsRoutes({ database: options.database, useCases });
  const jobs = textsJobTypes({ generate: generateDeps, settings: settingsDeps });
  const configChecker = textProviderChecker({ registry: options.registry, settings: settingsDeps.settings });
  return { routes, jobs, useCases, configChecker };
}

const declaration = { name: TEXTS_MODULE_ID, depends: ["jobs"], errors: TEXTS_ERRORS } as const;

/** The texts module bound to this process's options; the host builds this one. */
export function textsModuleWith(options: TextsModuleOptions) {
  return defineModule({
    ...declaration,
    depends: [...declaration.depends],
    build(ctx) {
      const { routes, jobs, configChecker } = textsParts({
        ...options,
        registry: ctx.registry,
        database: ctx.platform.database,
        audit: ctx.platform.audit,
        logger: ctx.platform.logger,
      });
      return {
        routes,
        jobs: jobs.types,
        queues: jobs.queues,
        configCheckers: [configChecker],
        gameData: [textsGameData()],
      };
    },
  });
}

/**
 * The declaration the host lists (name, dependencies, error codes). It has no process options: building it unbound is
 * a wiring bug, not a fallback to "OpenAI not configured".
 */
export const textsModule = defineModule({
  ...declaration,
  depends: [...declaration.depends],
  build() {
    throw new Error("The texts module is built through textsModuleWith(options): the host binds its options first");
  },
});
