// 生产记录的网址状态（ADR-0031 §2）：Job 类型、状态、来源、创建时间、按件反查的件、失败 Job 是否已处理（J7）、是否显示
// 内部类型、短码搜索、页码、视图与打开的对象（Job，或在抽屉内从 Job 进入的件）。严格解析：未知键或值不合法即错误页。
import { z } from "zod";

export const JOB_STATES = ["QUEUED", "RUNNING", "SUCCEEDED", "FAILED", "CANCELED"] as const;
export const REQUEST_SOURCES = ["WORKBENCH", "CLI", "SCHEDULE", "JOB", "STARTUP", "DEV"] as const;
export const PAGE_SIZE = 50;

const uuid = /^[0-9a-f-]{36}$/;
export const OPEN_REF = /^(job|item):[0-9a-f-]{36}$/;

export const jobsSearch = z.strictObject({
  type: z.array(z.string().min(1)).min(1).optional(),
  output_type: z.string().min(1).optional(),
  output_type_known: z.boolean().optional(),
  state: z.array(z.enum(JOB_STATES)).min(1).optional(),
  source: z.array(z.enum(REQUEST_SOURCES)).min(1).optional(),
  from: z.iso.datetime().optional(),
  item: z.string().regex(uuid).optional(),
  item_role: z.enum(["input", "output"]).optional(),
  handled: z.boolean().optional(),
  internal: z.literal(true).optional(),
  // The router reads `q=12` as a number; a short code is a string either way.
  q: z.union([z.string(), z.number()]).transform(String).pipe(z.string().min(1)).optional(),
  page: z.int().min(1).optional(),
  view: z.enum(["table", "card"]).optional(),
  open: z.string().regex(OPEN_REF).optional(),
});

export type JobsSearch = z.output<typeof jobsSearch>;

/**
 * What a saved view of the records keeps (ADR-0034 §1): filters and view, not page or drawer. The time filter is left
 * out: it is stored as an absolute instant (`from`), which a view reopened days later would turn into a stale range.
 */
export const jobsViewSearch = jobsSearch.omit({ page: true, open: true, from: true });

export type JobsView = z.output<typeof jobsViewSearch>;

/** The saved-view part of the URL state, absent keys left out. */
export const jobsViewOf = (search: JobsSearch): JobsView => {
  const { page: _page, open: _open, from: _from, ...view } = search;
  return view;
};

/** A Job's own page takes no search parameters. */
export const jobPageSearch = z.strictObject({});
