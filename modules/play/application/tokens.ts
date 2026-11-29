// Share tokens (ADR-0029 §3): `<share id>.<256 random bits, base64url>`. The share id only locates the row; the
// database keeps the SHA-256 of the whole token, compared in constant time. Anything that is not a well-formed token
// names no share, so the gateway answers it like every other bad token (404).
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

const TOKEN = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/;
const BEARER = /^Bearer +(\S+)$/i;

/** A new token for the share `shareId` (a UUID). */
export function issueToken(shareId: string): string {
  return `${shareId}.${randomBytes(32).toString("base64url")}`;
}

/** The stored form: SHA-256 of the whole token, lower-case hex. */
export function tokenHash(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** The share id a well-formed token names; undefined for anything else. */
export function shareIdOf(token: string): string | undefined {
  return TOKEN.exec(token)?.[1];
}

/** Whether `token` hashes to `storedHash` (hex), compared with `timingSafeEqual`. */
export function tokenMatches(token: string, storedHash: string): boolean {
  const expected = Buffer.from(storedHash, "hex");
  const actual = createHash("sha256").update(token, "utf8").digest();
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** The token of an `Authorization: Bearer <token>` header; undefined when the header is missing or not Bearer. */
export function bearerToken(header: string | undefined): string | undefined {
  return header === undefined ? undefined : BEARER.exec(header.trim())?.[1];
}
