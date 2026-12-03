// 定时生产's URL state (ADR-0031 §2): the name search, the state and Job type filters (schedules are read whole and
// filtered locally, ADR-0034 §1) and the open object — a schedule, or a Job / item reached from it inside the drawer.
// Without `state` the page hides finished one-off schedules (DONE, ADR-0017 §2). Parsed strictly.
import { z } from "zod";
import { openRefPattern } from "../../lib/open-ref.ts";

export const SCHEDULE_STATES = ["ACTIVE", "PAUSED", "EXPIRED", "DONE"] as const;
/** What the list shows without a state filter: everything but DONE. */
export const DEFAULT_STATES = ["ACTIVE", "PAUSED", "EXPIRED"] as const;

export const OPEN_REF = openRefPattern("schedule", "job", "item");

export const schedulesSearch = z.strictObject({
  // The router reads `q=12` as a number; a name is a string either way.
  q: z.union([z.string(), z.number()]).transform(String).pipe(z.string().min(1)).optional(),
  state: z.array(z.enum(SCHEDULE_STATES)).min(1).optional(),
  type: z.array(z.string().min(1)).min(1).optional(),
  open: z.string().regex(OPEN_REF).optional(),
});

export type SchedulesSearch = z.output<typeof schedulesSearch>;

/** A schedule's own page takes no search parameters. */
export const schedulePageSearch = z.strictObject({});
