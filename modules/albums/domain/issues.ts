// A field-level problem a domain rule found: a path relative to the request body and a code from the platform's closed
// set (ADR-0040 §1.6 `FieldErrorCode`); the application turns the path into a JSON Pointer.

export type IssueCode =
  | "OUT_OF_RANGE"
  | "DUPLICATE"
  | "REF_NOT_FOUND"
  | "NOT_ALLOWED"
  | "REQUIRED"
  | "TYPE_MISMATCH"
  | "UNKNOWN_FIELD";

export interface Issue {
  readonly path: readonly (string | number)[];
  readonly code: IssueCode;
  readonly message: string;
}
