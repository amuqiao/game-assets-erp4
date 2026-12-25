// 操作记录's URL state (ADR-0031 §2, ADR-0021 §3): the scope (本游戏, or 平台 for records without a game), the filters
// the server applies — object kind and id, action, source, time range, the request and the Job a record belongs to —
// and the page. Parsed strictly: an unknown key or a malformed value is an error page.
import type { components } from "@erp4/api-types";
import { z } from "zod";

type Schemas = components["schemas"];

export const PAGE_SIZE = 50;

export const OBJECT_KINDS = [
  "ITEM",
  "ALBUM",
  "JOB",
  "SCHEDULE",
  "PLAY_SHARE",
  "GRADE_LADDER",
  "IMAGE_SETTINGS",
  "TEXT_SETTINGS",
  "AUDIO_SETTINGS",
  "AUDIT_SETTINGS",
  "PRODUCT",
  "JOB_TYPE",
  "PRESET",
  "PLAYER",
  "GAME",
] as const satisfies readonly Schemas["ObjectKind"][];

export const AUDIT_ACTIONS = [
  "JOB_SUBMIT",
  "JOB_RETRY",
  "JOB_CANCEL",
  "JOB_SET_HANDLED",
  "ITEM_CREATE",
  "ITEM_IMPORT",
  "ITEM_REVIEW",
  "ITEM_DELETE",
  "ITEM_RESTORE",
  "ITEM_PURGE",
  "ITEM_CLEAR",
  "GRADE_LADDER_SAVE",
  "GRADE_LADDER_RESET",
  "IMAGE_SETTINGS_UPDATE",
  "TEXT_SETTINGS_UPDATE",
  "AUDIO_SETTINGS_UPDATE",
  "ALBUM_CREATE",
  "ALBUM_RENAME",
  "ALBUM_SET_SLOTS",
  "ALBUM_APPLY_MANIFEST",
  "ALBUM_MIGRATE_EXPORTER",
  "ALBUM_SET_CELLS",
  "ALBUM_PUBLISH",
  "ALBUM_WITHDRAW",
  "ALBUM_COPY",
  "ALBUM_APPLY_PLAN",
  "ALBUM_DELETE",
  "ALBUM_RESTORE",
  "ALBUM_PURGE",
  "SCHEDULE_CREATE",
  "SCHEDULE_UPDATE",
  "SCHEDULE_DELETE",
  "SCHEDULE_PAUSE",
  "SCHEDULE_RESUME",
  "SCHEDULE_TRIGGER",
  "PLAY_SHARE_CREATE",
  "PLAY_SHARE_REVOKE",
  "AUDIT_SETTINGS_UPDATE",
] as const satisfies readonly Schemas["AuditAction"][];

export const REQUEST_SOURCES = [
  "WORKBENCH",
  "CLI",
  "SCHEDULE",
  "JOB",
  "STARTUP",
  "DEV",
] as const satisfies readonly Schemas["RequestSource"][];

const uuid = /^[0-9a-f-]{36}$/;

export const auditSearch = z.strictObject({
  scope: z.literal("PLATFORM").optional(),
  kind: z.array(z.enum(OBJECT_KINDS)).min(1).optional(),
  object: z.string().min(1).optional(),
  action: z.array(z.enum(AUDIT_ACTIONS)).min(1).optional(),
  source: z.array(z.enum(REQUEST_SOURCES)).min(1).optional(),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
  request: z.string().min(1).optional(),
  job: z.string().regex(uuid).optional(),
  page: z.int().min(1).optional(),
});

export type AuditSearch = z.output<typeof auditSearch>;

/** The filters' part of the URL, all cleared (the scope stays: it is the page's tab). */
export const CLEARED: Partial<AuditSearch> = {
  kind: undefined,
  object: undefined,
  action: undefined,
  source: undefined,
  from: undefined,
  to: undefined,
  request: undefined,
  job: undefined,
};
