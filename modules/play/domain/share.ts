// Share rules (ADR-0029 §3, ADR-0040 §2.7): the state is computed on read (a revoked share is REVOKED even after its
// expiry), the expiry follows the purpose (PLAY: `ttl_hours`, default 168; PREVIEW: fixed 10 minutes), and revoking
// refuses a share that is no longer active. `actions.revoke` reads the same rule.
import { PLAY_SHARE_LIMITS, type PlayShareState } from "../contract/schemas.ts";

/** A share's purpose: the SDK's player uses (the domain depends on nothing outside the module's contract). */
type Purpose = "PLAY" | "PREVIEW";

export interface ShareTimes {
  readonly expires_at: Date;
  readonly revoked_at: Date | null;
}

export function shareState(share: ShareTimes, now: Date): PlayShareState {
  if (share.revoked_at !== null) return "REVOKED";
  return share.expires_at.getTime() <= now.getTime() ? "EXPIRED" : "ACTIVE";
}

export interface Refusal {
  readonly code: "PLAY_SHARE_ALREADY_REVOKED" | "PLAY_SHARE_EXPIRED";
}

/** Why the share cannot be revoked now, or null when it can. */
export function revokeRefusal(share: ShareTimes, now: Date): Refusal | null {
  switch (shareState(share, now)) {
    case "REVOKED":
      return { code: "PLAY_SHARE_ALREADY_REVOKED" };
    case "EXPIRED":
      return { code: "PLAY_SHARE_EXPIRED" };
    case "ACTIVE":
      return null;
  }
}

/** Whether `ttl_hours` may be given for the purpose: PREVIEW lasts a fixed 10 minutes and takes none. */
export function ttlAllowed(purpose: Purpose, ttlHours: number | undefined): boolean {
  return purpose === "PLAY" || ttlHours === undefined;
}

/** When a share created at `now` expires. */
export function expiryOf(purpose: Purpose, ttlHours: number | undefined, now: Date): Date {
  const ms =
    purpose === "PREVIEW"
      ? PLAY_SHARE_LIMITS.previewMinutes * 60_000
      : (ttlHours ?? PLAY_SHARE_LIMITS.ttlHoursDefault) * 3_600_000;
  return new Date(now.getTime() + ms);
}
