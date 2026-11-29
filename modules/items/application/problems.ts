// Domain issues → the platform's business error with field-level problems (ADR-0008 §1).
import { AppError, jsonPointer } from "@erp4/platform";
import type { Issue } from "../domain/issues.ts";

export function issuesError(
  code: string,
  issues: readonly Issue[],
  prefix: readonly (string | number)[] = [],
): AppError {
  return new AppError(code, {
    errors: issues.map((i) => ({ pointer: jsonPointer([...prefix, ...i.path]), code: i.code, message: i.message })),
  });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Item ids are UUIDs: anything else names no item (lookups skip it instead of sending it to a uuid column). */
export function isItemId(value: string): boolean {
  return UUID.test(value);
}
