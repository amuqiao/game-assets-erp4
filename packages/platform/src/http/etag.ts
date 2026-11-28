// Optimistic concurrency (ADR-0009 §1, RFC 9110): `ETag` is an opaque hash of the resource's revision inputs; writes
// to such a resource must send `If-Match` (missing → 428, mismatch → 412); a `validate_only` check may leave it out.
import { createHash } from "node:crypto";
import { AppError } from "../errors/app-error.ts";

/** A strong entity tag over the revision inputs (e.g. the revision number, or revision + code-default digest). */
export function etagOf(...inputs: readonly (string | number)[]): string {
  const digest = createHash("sha256").update(JSON.stringify(inputs)).digest("base64url").slice(0, 27);
  return `"${digest}"`;
}

/** The entity tags of an `If-Match` value; `*` stands for any current representation. */
function listedTags(header: string): string[] {
  return header
    .split(",")
    .map((tag) => tag.trim())
    .filter((tag) => tag !== "");
}

/**
 * Checks `If-Match` against the current entity tag. Strong comparison (RFC 9110 §13.1.1): a weak tag never matches.
 * Throws `PRECONDITION_REQUIRED` when the header is missing (unless `optional`, as for `validate_only` checks) and
 * `PRECONDITION_FAILED` when no listed tag matches.
 */
export function checkIfMatch(header: string | undefined, current: string, options: { optional?: boolean } = {}): void {
  if (header === undefined || header.trim() === "") {
    if (options.optional) return;
    throw new AppError("PRECONDITION_REQUIRED");
  }
  const tags = listedTags(header);
  if (tags.includes("*") || tags.includes(current)) return;
  throw new AppError("PRECONDITION_FAILED");
}
