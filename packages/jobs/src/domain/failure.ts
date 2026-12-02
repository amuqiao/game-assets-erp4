// Failure records (ADR-0014 §5): `{ code, title, hint, retryable, detail? }`; `retryable` is decided per failure, the
// registry's value is only the default.
import {
  AppError,
  type AppErrorOptions,
  checkedExtensions,
  type ErrorRegistry,
  type ExportProblem,
  FAILURE_EXTENSIONS,
  isAppError,
  ProblemMappingError,
} from "@erp4/platform";
import type { ZodError } from "zod";
import { diagnosticOf, isInfrastructureError, isProgramError, issuesDetail } from "./classify.ts";

/**
 * Extension members a failure record may carry (ADR-0040 §1.5, the 「Job failure」 rows): each only under the codes
 * registered for it in `FAILURE_EXTENSIONS` (`problems[]` under ALBUM_EXPORT_REJECTED).
 */
export type FailureExtensions = {
  readonly problems?: ExportProblem[];
};

export interface FailureRecord extends FailureExtensions {
  readonly code: string;
  readonly title: string;
  readonly hint: string | null;
  readonly retryable: boolean;
  readonly detail?: string;
}

/**
 * An execution's error as a checkpoint stores it: plain data, no class, so a replay does not depend on `instanceof`
 * (ADR-0014 §5). `extensions` are the AppError's extension members, kept only when registered for the code.
 */
export interface StoredError {
  readonly code: string;
  readonly detail?: string;
  /** Overrides the registry's default. */
  readonly retryable?: boolean;
  readonly extensions?: FailureExtensions;
}

/**
 * The failure extension members of `code`, each checked against its registered schema. Throws ProblemMappingError for
 * a member not registered for the code or not matching its schema: a programming error of the type that raised it.
 */
export function failureExtensionsOf(code: string, extensions: Readonly<Record<string, unknown>>): FailureExtensions {
  return checkedExtensions(code, extensions, FAILURE_EXTENSIONS) as FailureExtensions;
}

export const COST_UNKNOWN = "COST_UNKNOWN";

/** 引擎专用码：只有引擎自己写进失败记录，业务代码不能经 `ctx.fail` 使用（ADR-0014 §5）。 */
export const ENGINE_ONLY_CODES: ReadonlySet<string> = new Set([
  "JOB_TIMEOUT",
  "JOB_LOST",
  "JOB_BASIS_CHANGED",
  "JOB_RESULT_INVALID",
  "JOB_EXECUTION_ERROR",
  "JOB_CHILD_FAILED",
  "JOB_CHILD_MISMATCH",
  "JOB_CANCELED",
]);

/** 失败的结果不合类型的 schema（四处结果边界，ADR-0014 §5）：不可重试，`detail` 为字段路径。 */
export function resultInvalid(error: ZodError): StoredError {
  return { code: "JOB_RESULT_INVALID", detail: issuesDetail(error) };
}

/**
 * An AppError that states its own retryability instead of the registry's default: a failure that takes over another
 * Job's failure (a batch ending with an entry's code) carries that Job's `retryable` along (ADR-0015 §4, M7).
 */
export class AppFailure extends AppError {
  readonly retryable: boolean;

  constructor(code: string, retryable: boolean, options: AppErrorOptions = {}) {
    super(code, options);
    this.retryable = retryable;
  }
}

/** Where an error came from: Job code (an execution or orchestration body, a thread task) or the engine itself. */
export type ErrorOrigin = "code" | "engine";

/**
 * The stored form of anything thrown by execution code: registered codes it may use; infrastructure errors and
 * everything unclassified are INTERNAL_ERROR (retryable, no detail); a program error of Job code (`origin` "code")
 * is JOB_EXECUTION_ERROR (not retryable, with a diagnostic; ADR-0014 §5). An AppError's extension members are kept
 * as plain data when registered for its code; a member that is not (or does not match its schema) is a programming
 * error of the type and records INTERNAL_ERROR instead.
 */
export function storedErrorOf(error: unknown, allowed: ReadonlySet<string>, origin: ErrorOrigin): StoredError {
  if (!isAppError(error)) {
    if (isInfrastructureError(error)) return { code: "INTERNAL_ERROR" };
    if (origin === "code" && isProgramError(error)) return { code: "JOB_EXECUTION_ERROR", detail: diagnosticOf(error) };
    return { code: "INTERNAL_ERROR" };
  }
  const appError = error as AppError;
  if (!allowed.has(appError.code)) return { code: "INTERNAL_ERROR", detail: `undeclared error code ${appError.code}` };
  const detail = appError.detail === undefined ? {} : { detail: appError.detail };
  const retry = error instanceof AppFailure ? { retryable: error.retryable } : {};
  if (Object.keys(appError.extensions).length === 0) return { code: appError.code, ...detail, ...retry };
  try {
    return {
      code: appError.code,
      ...detail,
      ...retry,
      extensions: failureExtensionsOf(appError.code, appError.extensions),
    };
  } catch (mapping) {
    if (!(mapping instanceof ProblemMappingError)) throw mapping;
    return { code: "INTERNAL_ERROR", detail: mapping.message };
  }
}

/**
 * The failure record of a stored error. Its extension members came back through a checkpoint as plain JSON: they are
 * checked against the registry again, so a record never carries a member its code does not register.
 */
export function failureOf(registry: ErrorRegistry, error: StoredError): FailureRecord {
  const definition = registry.get(error.code);
  if (definition === undefined) throw new Error(`Failure code ${error.code} is not registered`);
  return {
    code: error.code,
    title: definition.title,
    hint: definition.hint ?? null,
    retryable: error.retryable ?? definition.retryable,
    ...(error.detail === undefined ? {} : { detail: error.detail }),
    ...(error.extensions === undefined ? {} : failureExtensionsOf(error.code, error.extensions)),
  };
}

/** Whether the money an execution spent is known (COST_UNKNOWN stops every retry, ADR-0015 §5, ADR-0019 §3). */
export function costKnown(error: StoredError): boolean {
  return error.code !== COST_UNKNOWN;
}
