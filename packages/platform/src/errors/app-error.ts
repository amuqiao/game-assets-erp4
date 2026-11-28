import type { FieldError } from "../shared/schemas.ts";

export interface AppErrorOptions {
  /** This occurrence's specific reason (Chinese); the title comes from the registry. */
  readonly detail?: string;
  /** Field-level problems (`INVALID_REQUEST`, `VALIDATION_FAILED` and module 422s). */
  readonly errors?: readonly FieldError[];
  /** Extension members registered for this code (ADR-0040 §1.5), e.g. `{ holders: [...] }`. */
  readonly extensions?: Readonly<Record<string, unknown>>;
  readonly cause?: unknown;
}

/** The one business error: thrown with a registered code, turned into problem+json (or a Job failure) by the platform. */
export class AppError extends Error {
  readonly code: string;
  readonly detail: string | undefined;
  readonly errors: readonly FieldError[] | undefined;
  readonly extensions: Readonly<Record<string, unknown>>;

  constructor(code: string, options: AppErrorOptions = {}) {
    super(options.detail === undefined ? code : `${code}: ${options.detail}`, { cause: options.cause });
    this.name = "AppError";
    this.code = code;
    this.detail = options.detail;
    this.errors = options.errors;
    this.extensions = options.extensions ?? {};
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}
