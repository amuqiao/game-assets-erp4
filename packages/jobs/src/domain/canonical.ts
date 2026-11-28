// Canonical JSON and hashes: parameter hashes (idempotency, child reuse) and the code fingerprint must not depend on
// key order.
import { createHash } from "node:crypto";

/** JSON with object keys sorted at every level; `undefined` members are dropped like JSON.stringify does. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => (v === undefined ? "null" : canonicalJson(v))).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export function sha256Of(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** The hash of parsed parameters (same key + type + this hash = the same submission). */
export function paramsHash(type: string, params: unknown): string {
  return sha256Of(canonicalJson({ type, params }));
}

/** A 32-bit seed from a Job id. */
export function seedOf(jobId: string): number {
  return Number.parseInt(sha256Of(jobId).slice(0, 8), 16);
}
