// Process configuration (ADR-0022 §1): one strict parse of a `process.env` snapshot at start-up. Missing or invalid
// values and unknown `ERP4_*` keys all fail together, each listed once; values never appear in the messages. A few
// vendor variables are checked too (ADR-0019 §2, ADR-0039 §2): `OPENAI_CUSTOM_HEADERS` refuses start-up (the OpenAI
// SDK merges it into every request and has no switch to stop that). The vendor's own `OPENAI_API_KEY` is neither read
// nor reported: other tools on the machine use it, and the adapter passes `ERP4_OPENAI_API_KEY` explicitly.
import { isIP } from "node:net";
import { networkInterfaces } from "node:os";
import { z } from "zod";
import { LOG_LEVELS } from "../logging/logger.ts";
import { textBoolean, textInteger } from "../shared/preprocess.ts";
import { lanBindProblem, type NetworkInterfaces, publicHostProblem, resolvePlayHost } from "./lan-address.ts";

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
    /**
     * LAN play listener (ADR-0029 §4): off while unset; a private address of this machine only, written as the address
     * or as the network interface carrying it (`en0`, resolved at start-up by `loadConfig`).
     */
    ERP4_PLAY_HOST: z.string().min(1).optional(),
    ERP4_PLAY_PORT: port,
    /** The `host:port` phones open (port included, compared with `Host` without case); `<play host>:<play port>` when unset. */
    ERP4_PLAY_PUBLIC_HOST: z.string().min(1).optional(),
    /** OpenAI image provider (ADR-0019 §2): passed to the SDK explicitly; unset means the provider is not configured. */
    ERP4_OPENAI_API_KEY: z.string().min(1).optional(),
    ERP4_OPENAI_BASE_URL: httpUrl.optional(),
    ERP4_DEV_ENDPOINTS: textBoolean(),
    ERP4_LOG_LEVEL: z.enum(LOG_LEVELS),
    /** Readable log lines on stdout (pino-pretty) for local development; JSON otherwise (ADR-0022 §2). */
    ERP4_LOG_PRETTY: textBoolean().default(false),
  })
  .superRefine((config, ctx) => {
    const bind = config.ERP4_PLAY_HOST === undefined ? null : lanBindProblem(config.ERP4_PLAY_HOST);
    if (bind !== null) ctx.addIssue({ code: "custom", path: ["ERP4_PLAY_HOST"], message: bind });
    const publicHost =
      config.ERP4_PLAY_PUBLIC_HOST === undefined ? null : publicHostProblem(config.ERP4_PLAY_PUBLIC_HOST);
    if (publicHost !== null) ctx.addIssue({ code: "custom", path: ["ERP4_PLAY_PUBLIC_HOST"], message: publicHost });
  });

export type PlatformConfig = z.output<typeof PlatformConfigSchema>;

/** A module's settings declaration (`defineModule.settings`): lower snake keys read from `ERP4_<MODULE>_<KEY>`. */
export interface ModuleSettingsSource {
  readonly name: string;
  readonly settings: z.ZodObject;
}

/** A process-level configuration problem that does not stop start-up (Y1 `config_issues`). */
export interface ProcessConfigIssue {
  readonly code: string;
  readonly title: string;
  readonly detail: string | null;
}

export interface LoadedConfig {
  readonly platform: PlatformConfig;
  /** Each module's parsed settings, by module name; modules without settings are absent. */
  readonly modules: Readonly<Record<string, unknown>>;
  /** Problems reported in the system status instead of refusing to start. */
  readonly issues: readonly ProcessConfigIssue[];
}

/** Vendor variables read only to warn or refuse (ADR-0019 §2, ADR-0039 §2); their values are never read. */
function vendorChecks(env: Environment): { problems: string[]; issues: ProcessConfigIssue[] } {
  const set = (name: string) => (env[name] ?? "").trim() !== "";
  const problems: string[] = [];
  const issues: ProcessConfigIssue[] = [];
  if (set("OPENAI_CUSTOM_HEADERS"))
    problems.push(
      "OPENAI_CUSTOM_HEADERS is set: the OpenAI SDK adds its lines to every request and cannot be told not to; unset it",
    );
  return { problems, issues };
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
export function loadConfig(
  env: Environment,
  modules: readonly ModuleSettingsSource[] = [],
  interfaces: NetworkInterfaces = networkInterfaces(),
): LoadedConfig {
  const problems: string[] = [];
  const known = new Set<string>(Object.keys(PlatformConfigSchema.shape));

  const platformInput = pick(env, [...known]);
  if (platformInput.ERP4_PLAY_HOST !== undefined) {
    const play = resolvePlayHost(platformInput.ERP4_PLAY_HOST, interfaces);
    if ("problem" in play) {
      problems.push(`ERP4_PLAY_HOST ${play.problem}`);
      platformInput.ERP4_PLAY_HOST = undefined;
    } else platformInput.ERP4_PLAY_HOST = play.address;
  }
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

  const vendor = vendorChecks(env);
  problems.push(...vendor.problems);

  if (problems.length > 0 || !platform.success) throw new ConfigError(problems);
  const { ERP4_PLAY_HOST: playHost, ERP4_PLAY_PORT: playPort } = platform.data;
  const playPublicHost =
    platform.data.ERP4_PLAY_PUBLIC_HOST ??
    (playHost === undefined ? undefined : `${isIP(playHost) === 6 ? `[${playHost}]` : playHost}:${playPort}`);
  return {
    platform: { ...platform.data, ...(playPublicHost === undefined ? {} : { ERP4_PLAY_PUBLIC_HOST: playPublicHost }) },
    modules: moduleValues,
    issues: vendor.issues,
  };
}
