// 试玩分享's URL state (ADR-0031 §2): the state, purpose and player filters, the sort, the page and the open object (a
// share's item in the drawer, or a Job reached from it). Without `purpose` the server lists only PLAY shares (ADR-0040
// P2); preview shares are filtered in on purpose. Parsed strictly: an unknown key or a malformed value is an error page.
import { z } from "zod";

export const PAGE_SIZE = 50;
export const SHARE_STATES = ["ACTIVE", "EXPIRED", "REVOKED"] as const;
export const PURPOSES = ["PLAY", "PREVIEW"] as const;
export const SORTS = ["-created_at", "created_at", "-expires_at", "expires_at"] as const;

export const playSharesSearch = z.strictObject({
  state: z.array(z.enum(SHARE_STATES)).min(1).optional(),
  purpose: z.array(z.enum(PURPOSES)).min(1).optional(),
  player: z.string().min(1).optional(),
  sort: z.enum(SORTS).optional(),
  page: z.int().min(1).optional(),
  open: z
    .string()
    .regex(/^(item|job):[0-9a-f-]{36}$/)
    .optional(),
});

export type PlaySharesSearch = z.output<typeof playSharesSearch>;
