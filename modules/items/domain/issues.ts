// A field-level problem found by a domain check: a path relative to the checked value and a field error code from the
// platform's closed set (ADR-0040 §1.6 `FieldErrorCode`). The application prefixes the path and turns it into a
// JSON Pointer.

export type IssueCode =
  | "REQUIRED"
  | "TYPE_MISMATCH"
  | "OUT_OF_RANGE"
  | "TOO_LONG"
  | "TOO_SHORT"
  | "UNKNOWN_FIELD"
  | "UNKNOWN_ATTRIBUTE"
  | "NOT_ALLOWED"
  | "DUPLICATE"
  | "REF_NOT_FOUND"
  | "REF_PRODUCT_MISMATCH";

export interface Issue {
  readonly path: readonly (string | number)[];
  readonly code: IssueCode;
  readonly message: string;
}

export function issue(path: readonly (string | number)[], code: IssueCode, message: string): Issue {
  return { path, code, message };
}

/** Prefixes every issue's path. */
export function under(prefix: readonly (string | number)[], issues: readonly Issue[]): Issue[] {
  return issues.map((i) => ({ ...i, path: [...prefix, ...i.path] }));
}
