// The production records' URL state (ADR-0031 §2): Job type, state, source, created-after, the item a Job took or
// made (按件反查), whether internal types show, the short-code search, page, view and the open object (a Job, or an item
// reached from a Job inside the drawer). Parsed strictly: an unknown key or a malformed value is an error page.
import { z } from "zod";

export const JOB_STATES = ["QUEUED", "RUNNING", "SUCCEEDED", "FAILED", "CANCELED"] as const;
export const REQUEST_SOURCES = ["WORKBENCH", "CLI", "SCHEDULE", "JOB", "STARTUP", "DEV"] as const;
export const PAGE_SIZE = 50;

const uuid = /^[0-9a-f-]{36}$/;
export const OPEN_REF = /^(job|item):[0-9a-f-]{36}$/;

export const jobsSearch = z.strictObject({
  type: z.array(z.string().min(1)).min(1).optional(),
  state: z.array(z.enum(JOB_STATES)).min(1).optional(),
  source: z.array(z.enum(REQUEST_SOURCES)).min(1).optional(),
  from: z.iso.datetime().optional(),
  item: z.string().regex(uuid).optional(),
  item_role: z.enum(["input", "output"]).optional(),
  internal: z.literal(true).optional(),
  // The router reads `q=12` as a number; a short code is a string either way.
  q: z.union([z.string(), z.number()]).transform(String).pipe(z.string().min(1)).optional(),
  page: z.int().min(1).optional(),
  view: z.enum(["table", "card"]).optional(),
  open: z.string().regex(OPEN_REF).optional(),
});

export type JobsSearch = z.output<typeof jobsSearch>;

/** A Job's own page takes no search parameters. */
export const jobPageSearch = z.strictObject({});
