// 试玩分享的网址状态（ADR-0031 §2）：状态、用途、试玩器、创建时间与件的筛选，排序、页码与打开的对象（分享的件，或从它
// 进入的 Job）。不带 `purpose` 时服务端只列试玩分享（ADR-0040 P2），预览分享要主动筛出。严格解析：未知键或值不合法即错误页。
import { z } from "zod";
import { openRefPattern } from "../../lib/open-ref.ts";

export const PAGE_SIZE = 50;
export const SHARE_STATES = ["ACTIVE", "EXPIRED", "REVOKED"] as const;
export const PURPOSES = ["PLAY", "PREVIEW"] as const;
export const SORTS = ["-created_at", "created_at", "-expires_at", "expires_at"] as const;

export const playSharesSearch = z.strictObject({
  state: z.array(z.enum(SHARE_STATES)).min(1).optional(),
  purpose: z.array(z.enum(PURPOSES)).min(1).optional(),
  player: z.string().min(1).optional(),
  from: z.iso.datetime().optional(),
  item: z
    .string()
    .regex(/^[0-9a-f-]{36}$/)
    .optional(),
  sort: z.enum(SORTS).optional(),
  page: z.int().min(1).optional(),
  open: z.string().regex(openRefPattern("item", "job")).optional(),
});

export type PlaySharesSearch = z.output<typeof playSharesSearch>;
