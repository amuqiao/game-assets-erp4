// Share rules and tokens (ADR-0029 §3): the state computed on read (revoked first), the expiry per purpose, the revoke
// refusals `actions.revoke` shares, and tokens — share id + 256 random bits, only the SHA-256 kept, compared in
// constant time, anything malformed naming no share.
import { AppError } from "@erp4/platform";
import { describe, expect, test } from "vitest";
import { gatewayToken } from "../../application/gateway.ts";
import { bearerToken, issueToken, shareIdOf, tokenHash, tokenMatches } from "../../application/tokens.ts";
import { expiryOf, revokeRefusal, shareState, ttlAllowed } from "../../domain/share.ts";

const NOW = new Date("2026-11-29T08:00:00.000Z");
const later = (ms: number) => new Date(NOW.getTime() + ms);
const ID = "0190f3c4-8b4a-7c3e-9f00-0123456789ab";

describe("state and revoking", () => {
  test("ACTIVE until it expires, EXPIRED at the expiry, REVOKED whenever revoked (even after expiring)", () => {
    expect(shareState({ expires_at: later(1), revoked_at: null }, NOW)).toBe("ACTIVE");
    expect(shareState({ expires_at: NOW, revoked_at: null }, NOW)).toBe("EXPIRED");
    expect(shareState({ expires_at: later(-1), revoked_at: later(-2) }, NOW)).toBe("REVOKED");
    expect(shareState({ expires_at: later(60_000), revoked_at: later(-2) }, NOW)).toBe("REVOKED");
  });

  test("only an active share can be revoked", () => {
    expect(revokeRefusal({ expires_at: later(1), revoked_at: null }, NOW)).toBeNull();
    expect(revokeRefusal({ expires_at: later(-1), revoked_at: null }, NOW)).toEqual({ code: "PLAY_SHARE_EXPIRED" });
    expect(revokeRefusal({ expires_at: later(1), revoked_at: NOW }, NOW)).toEqual({
      code: "PLAY_SHARE_ALREADY_REVOKED",
    });
  });
});

describe("expiry", () => {
  test("PLAY lasts ttl_hours, 168 by default; PREVIEW a fixed 10 minutes and takes no ttl_hours", () => {
    expect(expiryOf("PLAY", 2, NOW)).toEqual(later(2 * 3_600_000));
    expect(expiryOf("PLAY", undefined, NOW)).toEqual(later(168 * 3_600_000));
    expect(expiryOf("PREVIEW", undefined, NOW)).toEqual(later(10 * 60_000));
    expect(ttlAllowed("PLAY", 720)).toBe(true);
    expect(ttlAllowed("PREVIEW", undefined)).toBe(true);
    expect(ttlAllowed("PREVIEW", 1)).toBe(false);
  });
});

describe("tokens", () => {
  test("a token names its share and matches only its own hash", () => {
    const token = issueToken(ID);
    expect(token).toMatch(new RegExp(`^${ID}\\.[A-Za-z0-9_-]{43}$`));
    expect(shareIdOf(token)).toBe(ID);
    const hash = tokenHash(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(tokenMatches(token, hash)).toBe(true);
    expect(tokenMatches(issueToken(ID), hash)).toBe(false);
    // Change the last character to one it is not (a random token ends in "A" one time in 64).
    const tampered = `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`;
    expect(tampered).not.toBe(token);
    expect(tokenMatches(tampered, hash)).toBe(false);
    // A stored value of another length never reaches timingSafeEqual (it would throw).
    expect(tokenMatches(token, hash.slice(2))).toBe(false);
  });

  test("two tokens of the same share differ (256 random bits each)", () => {
    expect(issueToken(ID)).not.toBe(issueToken(ID));
  });

  test("only `Bearer <token>` carries a token", () => {
    expect(bearerToken("Bearer abc")).toBe("abc");
    expect(bearerToken("bearer   abc ")).toBe("abc");
    expect(bearerToken(undefined)).toBeUndefined();
    expect(bearerToken("Basic dXNlcjpwYXNz")).toBeUndefined();
    expect(bearerToken("Bearer")).toBeUndefined();
    expect(bearerToken("Bearer a b")).toBeUndefined();
  });

  test.each([
    undefined,
    "",
    "Bearer",
    `Basic ${issueToken(ID)}`,
    "Bearer not-a-token",
    `Bearer ${ID}`,
    `Bearer ${ID}.short`,
    `Bearer ${ID.toUpperCase()}.${"a".repeat(43)}`,
    `Bearer ${ID}.${"a".repeat(44)}`,
    `Bearer ${ID}.${"a".repeat(42)}+`,
  ])("a malformed Authorization %j is the same 404 as any bad token", (header) => {
    let caught: unknown;
    try {
      gatewayToken(header);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AppError);
    expect((caught as AppError).code).toBe("PLAY_SHARE_NOT_FOUND");
  });

  test("a well-formed token passes to the share lookup", () => {
    const token = issueToken(ID);
    expect(gatewayToken(`Bearer ${token}`)).toEqual({ token, shareId: ID });
  });
});
