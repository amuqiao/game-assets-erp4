// Structured logging (ADR-0022 §2): pino, the ambient context merged into every line through pino's `mixin`, secrets
// removed by pino's `redact`. Event names are `<domain>.<event>`, passed as the `event` field.
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import pino, { type Logger } from "pino";
import { currentContext } from "../context/request-context.ts";

export type { Logger } from "pino";

export const LOG_LEVELS = ["trace", "debug", "info", "warn", "error", "fatal"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/**
 * Paths pino removes from every line (secrets, tokens, authorization headers). One level of wildcard covers the usual
 * nesting (`err.config.headers.authorization` is not logged at all: request bodies and provider payloads never are).
 */
export const REDACT_PATHS: readonly string[] = [
  "authorization",
  "password",
  "secret",
  "token",
  "api_key",
  "apiKey",
  "access_key_id",
  "secret_access_key",
  "*.authorization",
  "*.password",
  "*.secret",
  "*.token",
  "*.api_key",
  "*.apiKey",
  "*.secret_access_key",
  "headers.authorization",
  "headers.cookie",
  "*.headers.authorization",
  "*.headers.cookie",
];

export interface LoggerOptions {
  readonly level: LogLevel;
  /** Also append every line to this JSON Lines file (e.g. `var/log/api.jsonl`); its directory is created. */
  readonly file?: string;
  /** Where lines go instead of stdout (tests capture lines with it). */
  readonly destination?: pino.DestinationStream;
  /**
   * Module path of pino-pretty (resolved by the process that has it as a dev dependency): stdout becomes readable text
   * for local development; the file keeps JSON Lines (ADR-0022 §2).
   */
  readonly pretty?: string;
}

/** The context fields that are set, in a fixed order, for `mixin`. */
function contextFields(): Record<string, unknown> {
  const context = currentContext();
  if (context === undefined) return {};
  const fields: Record<string, unknown> = { request_id: context.request_id };
  if (context.source !== undefined) fields.source = context.source;
  if (context.game_id !== undefined) fields.game_id = context.game_id;
  if (context.job_id !== undefined) fields.job_id = context.job_id;
  if (context.attempt !== undefined) fields.attempt = context.attempt;
  if (context.job_type !== undefined) fields.job_type = context.job_type;
  if (context.module !== undefined) fields.module = context.module;
  return fields;
}

export function createLogger(options: LoggerOptions): Logger {
  const stdout =
    options.destination ??
    (options.pretty === undefined
      ? process.stdout
      : pino.transport({
          target: options.pretty,
          options: { colorize: true, translateTime: "SYS:HH:MM:ss.l", ignore: "pid,hostname" },
        }));
  const streams: pino.StreamEntry[] = [{ stream: stdout }];
  if (options.file !== undefined) {
    mkdirSync(dirname(options.file), { recursive: true });
    streams.push({ stream: pino.destination({ dest: options.file, append: true, sync: false }) });
  }
  return pino(
    {
      level: options.level,
      base: null,
      timestamp: pino.stdTimeFunctions.isoTime,
      mixin: contextFields,
      redact: { paths: [...REDACT_PATHS], censor: "[REDACTED]" },
    },
    pino.multistream(streams.map((s) => ({ ...s, level: options.level }))),
  );
}
