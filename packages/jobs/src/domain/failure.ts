// Failure records (ADR-0014 §5): `{ code, title, hint, retryable, detail? }`; `retryable` is decided per failure, the
// registry's value is only the default.
import {
  type AppError,
  checkedExtensions,
  type ErrorRegistry,
  type ExportProblem,
  FAILURE_EXTENSIONS,
  isAppError,
} from "@erp4/platform";

/**
 * Extension members a failure record may carry (ADR-0040 §1.5, the 「Job failure」 rows): each only under the codes
 * registered for it in `FAILURE_EXTENSIONS` (`problems[]` under ALBUM_EXPORT_REJECTED).
 */
export interface FailureExtensions {
  readonly problems?: ExportProblem[];
}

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

/** The stored form of anything thrown by execution code: registered codes it may use, otherwise INTERNAL_ERROR. */
export function storedErrorOf(error: unknown, allowed: ReadonlySet<string>): StoredError {
  if (isAppError(error)) {
    const appError = error as AppError;
    if (allowed.has(appError.code))
      return appError.detail === undefined ? { code: appError.code } : { code: appError.code, detail: appError.detail };
    return { code: "INTERNAL_ERROR", detail: `undeclared error code ${appError.code}` };
  }
  return { code: "INTERNAL_ERROR" };
}

export function failureOf(registry: ErrorRegistry, error: StoredError): FailureRecord {
  const definition = registry.get(error.code);
  if (definition === undefined) throw new Error(`Failure code ${error.code} is not registered`);
  return {
    code: error.code,
    title: definition.title,
    hint: definition.hint ?? null,
    retryable: error.retryable ?? definition.retryable,
    ...(error.detail === undefined ? {} : { detail: error.detail }),
  };
}

/** Whether the money an execution spent is known (COST_UNKNOWN stops every retry, ADR-0015 §5, ADR-0019 §3). */
export function costKnown(error: StoredError): boolean {
  return error.code !== COST_UNKNOWN;
}
