// Process configuration (ADR-0022 §1): one strict parse of a `process.env` snapshot at start-up. Missing or invalid
// values and unknown `ERP4_*` keys all fail together, each listed once; values never appear in the messages.
import { z } from "zod";
import { LOG_LEVELS } from "../logging/logger.ts";
import { textBoolean, textInteger } from "../shared/preprocess.ts";

export const ENV_PREFIX = "ERP4_";

const port = textInteger(z.int().min(1).max(65_535));
const httpUrl = z.url({ protocol: /^https?$/ });

/** Platform variables (see `.env.example`). Optional ones are absent when unset; defaults are written here only. */
export const PlatformConfigSchema = z
  .strictObject({
    ERP4_DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    ERP4_DATABASE_POOL_MAX: textInteger(z.int().min(2).max(100)).default(10),
    ERP4_S3_ENDPOINT: httpUrl,
    ERP4_S3_REGION: z.string().min(1),
    ERP4_S3_FORCE_PATH_STYLE: textBoolean(),
    ERP4_S3_BUCKET: z.string().regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/),
    ERP4_S3_ACCESS_KEY_ID: z.string().min(1),
    ERP4_S3_SECRET_ACCESS_KEY: z.string().min(1),
    ERP4_WEB_PORT: port,
    ERP4_API_HOST: z.string().min(1),
    ERP4_API_PORT: port,
    ERP4_API_URL: httpUrl,
    /** LAN play listener (ADR-0029 §4): off while unset. */
    ERP4_PLAY_HOST: z.string().min(1).optional(),
    ERP4_PLAY_PORT: port,
    /** The `host:port` phones open; required once the LAN listener is on. */
    ERP4_PLAY_PUBLIC_HOST: z
      .string()
      .regex(/^[A-Za-z0-9.-]+:[0-9]{1,5}$/)
      .optional(),
    ERP4_DEV_ENDPOINTS: textBoolean(),
    ERP4_LOG_LEVEL: z.enum(LOG_LEVELS),
    /** Readable log lines on stdout (pino-pretty) for local development; JSON otherwise (ADR-0022 §2). */
    ERP4_LOG_PRETTY: textBoolean().default(false),
  })
  .superRefine((config, ctx) => {
    if (config.ERP4_PLAY_HOST !== undefined && config.ERP4_PLAY_PUBLIC_HOST === undefined)
      ctx.addIssue({
        code: "custom",
        path: ["ERP4_PLAY_PUBLIC_HOST"],
        message: "is required when ERP4_PLAY_HOST turns the LAN play listener on",
      });
  });

export type PlatformConfig = z.output<typeof PlatformConfigSchema>;

/** A module's settings declaration (`defineModule.settings`): lower snake keys read from `ERP4_<MODULE>_<KEY>`. */
export interface ModuleSettingsSource {
  readonly name: string;
  readonly settings: z.ZodObject;
}

export interface LoadedConfig {
  readonly platform: PlatformConfig;
  /** Each module's parsed settings, by module name; modules without settings are absent. */
  readonly modules: Readonly<Record<string, unknown>>;
}

export class ConfigError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`Invalid configuration (${problems.length}):\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "ConfigError";
    this.problems = problems;
  }
}

/** A process environment snapshot: `process.env`, or a test's fixed variables. */
export type Environment = Readonly<Record<string, string | undefined>>;

/** `ERP4_ITEMS_BLOB_RETENTION_DAYS` for module `items`, key `blob_retention_days`. */
export function moduleVariable(module: string, key: string): string {
  return `${ENV_PREFIX}${module.toUpperCase()}_${key.toUpperCase()}`;
}

/** The variables `names` picked from `env`, an empty value counting as unset. */
function pick(env: Environment, names: readonly string[]): Record<string, string | undefined> {
  const picked: Record<string, string | undefined> = {};
  for (const name of names) {
    const raw = env[name];
    picked[name] = raw === "" ? undefined : raw;
  }
  return picked;
}

/** One message per variable: required, or invalid with zod's reason (which never quotes the value). */
function problemsOf(error: z.ZodError, input: Record<string, string | undefined>): string[] {
  const problems: string[] = [];
  for (const issue of error.issues) {
    const name = String(issue.path[0] ?? "");
    if (issue.code === "custom") problems.push(`${name} ${issue.message}`);
    else if (input[name] === undefined) problems.push(`${name} is required`);
    else problems.push(`${name} is invalid: ${issue.message}`);
  }
  return problems;
}

/**
 * Parses the platform variables and every module's settings from `env`. Throws `ConfigError` listing every problem:
 * missing, invalid, and `ERP4_*` names nobody declared (a typo or a removed variable).
 */
export function loadConfig(env: Environment, modules: readonly ModuleSettingsSource[] = []): LoadedConfig {
  const problems: string[] = [];
  const known = new Set<string>(Object.keys(PlatformConfigSchema.shape));

  const platformInput = pick(env, [...known]);
  const platform = PlatformConfigSchema.safeParse(platformInput);
  if (!platform.success) problems.push(...problemsOf(platform.error, platformInput));

  const moduleValues: Record<string, unknown> = {};
  for (const module of modules) {
    const keys = Object.keys(module.settings.shape);
    const names = keys.map((key) => moduleVariable(module.name, key));
    for (const name of names) {
      if (known.has(name)) problems.push(`${name} is declared twice (module ${module.name})`);
      known.add(name);
    }
    const picked = pick(env, names);
    const input = Object.fromEntries(keys.map((key, i) => [key, picked[names[i] as string]]));
    const parsed = module.settings.safeParse(input);
    if (parsed.success) moduleValues[module.name] = parsed.data;
    else {
      const byName = Object.fromEntries(keys.map((key, i) => [names[i] as string, input[key]]));
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? "");
        const name = moduleVariable(module.name, key);
        problems.push(byName[name] === undefined ? `${name} is required` : `${name} is invalid: ${issue.message}`);
      }
    }
  }

  const unknown = Object.keys(env)
    .filter((name) => name.startsWith(ENV_PREFIX) && !known.has(name))
    .sort();
  for (const name of unknown) problems.push(`${name} is not a known variable`);

  if (problems.length > 0 || !platform.success) throw new ConfigError(problems);
  return { platform: platform.data, modules: moduleValues };
}
