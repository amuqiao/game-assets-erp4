// Error codes are values (ADR-0008 §2): platform, modules and games declare `{ code, status, title, hint?, retryable }`.
// Uniqueness and game prefixes are checked by the host's assembly validation, which reports every problem at once.

/**
 * One registered error code. `status` is null for codes that only ever appear as a Job failure; `title` is the Chinese
 * text every client shows as is; `hint` is an optional next step (Chinese, maintained by the backend); `retryable` is
 * the default hint, a Job failure record carries its own.
 */
export interface ErrorDefinition {
  readonly code: string;
  readonly status: number | null;
  readonly title: string;
  readonly hint?: string;
  readonly retryable: boolean;
}

/** UPPER_SNAKE, starting with a letter. */
export const ERROR_CODE_PATTERN = /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/;

/** HTTP statuses an error may carry: client and server errors only. */
export function isErrorStatus(status: number): boolean {
  return Number.isInteger(status) && status >= 400 && status <= 599;
}

/** Problems with one definition taken on its own (pattern, status, title); empty when it is well formed. */
export function errorDefinitionProblems(definition: ErrorDefinition): string[] {
  const problems: string[] = [];
  const name = `error code "${definition.code}"`;
  if (!ERROR_CODE_PATTERN.test(definition.code)) problems.push(`${name} must be UPPER_SNAKE`);
  if (definition.status !== null && !isErrorStatus(definition.status))
    problems.push(`${name} has status ${definition.status}; use a 4xx/5xx status or null for Job-only codes`);
  if (definition.title.trim() === "") problems.push(`${name} has no title`);
  if (definition.hint?.trim() === "") problems.push(`${name} has an empty hint; leave it out instead`);
  return problems;
}

/** Declares a group of error definitions; identity at runtime, kept for readable declarations and inference. */
export function defineErrors<const T extends readonly ErrorDefinition[]>(definitions: T): T {
  return definitions;
}
