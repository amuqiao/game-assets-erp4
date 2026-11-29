// In-memory stand-ins for the unit layer (docs/guides/testing.md: business rules on an in-memory store): the schedule
// store with savepoints (a snapshot restored on error), a jobs service that admits, replays, refuses and finishes Jobs
// on demand, an items service with a settable stock, and the module wired over them with a pinned clock.
import type { JobSummaryView, JobView, SubmitRequest } from "@erp4/jobs";
import { JOBS_ERRORS } from "@erp4/jobs";
import {
  AppError,
  type AuditEntry,
  createErrorRegistry,
  type FrozenRegistry,
  fieldErrorsFromZod,
  PLATFORM_ERRORS,
  runInContext,
  type Tx,
} from "@erp4/platform";
import { z } from "zod";

type GameDeclaration = FrozenRegistry["games"][number];

import type {
  ListPlan,
  RunListFilter,
  RunRecord,
  ScheduleListFilter,
  ScheduleRecord,
  ScheduleStore,
} from "../../application/ports.ts";
import { FAILURE_WINDOW } from "../../application/ports.ts";
import { SCHEDULES_ERRORS } from "../../contract/errors.ts";
import { schedulesParts } from "../../module.ts";

export const tx = {} as Tx;
export const GAME = "cards";

interface State {
  schedules: Map<string, ScheduleRecord>;
  runs: Map<string, RunRecord>;
}

const byKey =
  <T>(key: (t: T) => number | string, desc = false) =>
  (a: T, b: T) => {
    const [x, y] = [key(a), key(b)];
    return (x < y ? -1 : x > y ? 1 : 0) * (desc ? -1 : 1);
  };

export function memoryStore() {
  let state: State = { schedules: new Map(), runs: new Map() };
  const identity = (s: ScheduleRecord) => `${s.game_id ?? ""}/${s.owner}/${s.key}`;
  const ofGame = (gameId: string, id: string) => {
    const s = state.schedules.get(id);
    return s !== undefined && (s.game_id === gameId || s.game_id === null) ? s : undefined;
  };
  const store: ScheduleStore = {
    find: async (_tx, gameId, id) => ofGame(gameId, id),
    lock: async (_tx, gameId, id) => ofGame(gameId, id),
    get: async (_tx, id) => state.schedules.get(id),
    lockDue: async (_tx, now, limit) =>
      [...state.schedules.values()]
        .filter((s) => s.state === "ACTIVE" && s.next_run_at !== null && s.next_run_at <= now)
        .sort((a, b) => byKey<ScheduleRecord>((s) => s.next_run_at?.getTime() ?? 0)(a, b) || (a.id < b.id ? -1 : 1))
        .slice(0, limit)
        .map((s) => s.id),
    insert: async (_tx, record) => {
      state.schedules.set(record.id, record);
    },
    insertSystem: async (_tx, record) => {
      if ([...state.schedules.values()].some((s) => s.origin === "SYSTEM" && identity(s) === identity(record)))
        return false;
      state.schedules.set(record.id, record);
      return true;
    },
    update: async (_tx, id, change) => {
      const current = state.schedules.get(id);
      if (current === undefined) throw new Error(`schedule ${id} missing`);
      const defined = Object.fromEntries(Object.entries(change).filter(([, v]) => v !== undefined));
      const next = { ...current, ...defined } as ScheduleRecord;
      state.schedules.set(id, next);
      return next;
    },
    remove: async (_tx, id) => {
      state.schedules.delete(id);
      for (const run of [...state.runs.values()]) if (run.schedule_id === id) state.runs.delete(run.id);
    },
    list: async (_tx, plan: ListPlan<ScheduleListFilter>) => {
      const f = plan.filter;
      const rows = [...state.schedules.values()]
        .filter((s) => s.game_id === f.game_id && f.states.includes(s.state))
        .filter((s) => f.origins === undefined || f.origins.includes(s.origin))
        .filter((s) => f.job_types === undefined || f.job_types.includes(s.job.type))
        .filter((s) => f.q === undefined || s.name.toLowerCase().includes(f.q.toLowerCase()))
        .sort(byKey((s) => s.created_at.getTime(), true));
      return { rows: rows.slice(plan.offset, plan.offset + plan.limit), total: rows.length };
    },
    ofGame: async (_tx, gameId) => [...state.schedules.values()].filter((s) => s.game_id === gameId),
    lockSystem: async () => [...state.schedules.values()].filter((s) => s.origin === "SYSTEM"),
    insertRun: async (_tx, run) => {
      state.runs.set(run.id, run);
    },
    unsettledRuns: async (_tx, scheduleId) =>
      [...state.runs.values()]
        .filter((r) => r.schedule_id === scheduleId && r.job_id !== null && r.settled_at === null)
        .sort(byKey((r) => r.created_at.getTime())),
    settleRuns: async (_tx, settled) => {
      for (const s of settled) {
        const run = state.runs.get(s.id);
        if (run !== undefined) state.runs.set(s.id, { ...run, settled_at: s.settled_at, job_state: s.job_state });
      }
    },
    lastRuns: async (_tx, ids) => {
      const map = new Map<string, RunRecord>();
      for (const run of [...state.runs.values()].sort(byKey((r) => r.created_at.getTime())))
        if (ids.includes(run.schedule_id)) map.set(run.schedule_id, run);
      return map;
    },
    countedRuns: async (_tx, ids) => {
      const map = new Map<string, RunRecord[]>();
      for (const id of ids) {
        const schedule = state.schedules.get(id);
        if (schedule === undefined) continue;
        const counted = [...state.runs.values()]
          .filter(
            (r) =>
              r.schedule_id === id &&
              !r.manual &&
              r.created_at >= schedule.counted_from &&
              (r.outcome === "REJECTED" || r.settled_at !== null),
          )
          .sort(byKey((r) => r.due_at.getTime(), true))
          .slice(0, FAILURE_WINDOW);
        if (counted.length > 0) map.set(id, counted);
      }
      return map;
    },
    listRuns: async (_tx, plan: ListPlan<RunListFilter>) => {
      const f = plan.filter;
      const rows = [...state.runs.values()]
        .filter((r) => r.schedule_id === f.schedule_id)
        .filter((r) => f.outcomes === undefined || f.outcomes.includes(r.outcome))
        .sort(byKey((r) => r.due_at.getTime(), plan.sort[0] === "-due_at"));
      return { rows: rows.slice(plan.offset, plan.offset + plan.limit), total: rows.length };
    },
  };
  return {
    store,
    schedules: () => [...state.schedules.values()],
    schedule: (id: string) => {
      const s = state.schedules.get(id);
      if (s === undefined) throw new Error(`schedule ${id} missing`);
      return s;
    },
    runs: (scheduleId: string) =>
      [...state.runs.values()].filter((r) => r.schedule_id === scheduleId).sort(byKey((r) => r.created_at.getTime())),
    async savepoint<T>(_tx: Tx, work: () => Promise<T>): Promise<T> {
      const saved = structuredClone(state);
      try {
        return await work();
      } catch (error) {
        state = saved;
        throw error;
      }
    },
  };
}

interface FakeType {
  readonly visibility: "PUBLIC" | "INTERNAL";
  readonly kind: "PLAIN" | "OBJECT_ACTION";
  readonly params: z.ZodType;
}

export interface FakeJob extends JobSummaryView {
  readonly game_id: string | null;
  readonly params: unknown;
  readonly idempotency_key: string | null;
  readonly source: string;
  readonly source_ref: { readonly kind: string; readonly id: string } | null;
  readonly request_id: string;
}

export const TYPES: Record<string, FakeType> = {
  "cards.draw": { visibility: "PUBLIC", kind: "PLAIN", params: z.strictObject({ count: z.int().min(1) }) },
  "cards.sell": { visibility: "PUBLIC", kind: "PLAIN", params: z.strictObject({}) },
  "cards.internal": { visibility: "INTERNAL", kind: "PLAIN", params: z.strictObject({}) },
  "cards.object": { visibility: "PUBLIC", kind: "OBJECT_ACTION", params: z.strictObject({}) },
  "other.draw": { visibility: "PUBLIC", kind: "PLAIN", params: z.strictObject({}) },
  "items.reclaim": { visibility: "INTERNAL", kind: "PLAIN", params: z.strictObject({}) },
};

export function fakeJobs(now: () => Date) {
  const types = new Map(Object.entries(TYPES));
  const jobs = new Map<string, FakeJob>();
  let sequence = 0;
  /** Admission refusals by type (a business error of the type's hook). */
  const refusals = new Map<string, AppError | Error>();
  const engine = {
    checkDefinition(type: string, params: unknown) {
      const declared = types.get(type);
      if (declared === undefined) throw new AppError("JOB_TYPE_NOT_FOUND", { detail: type });
      const parsed = declared.params.safeParse(params);
      if (!parsed.success)
        throw new AppError("VALIDATION_FAILED", {
          errors: fieldErrorsFromZod(parsed.error.issues, params, ["params"]),
        });
      return { visibility: declared.visibility, kind: declared.kind };
    },
    async validate() {},
    async admit(_tx: Tx, request: SubmitRequest) {
      if (request.idempotency_key !== undefined) {
        const existing = [...jobs.values()].find(
          (j) => j.idempotency_key === request.idempotency_key && j.game_id === request.game_id,
        );
        if (existing !== undefined) return { job: { id: existing.id } as never, replayed: true };
      }
      const declared = types.get(request.type);
      if (declared === undefined) throw new AppError("JOB_TYPE_NOT_FOUND", { detail: request.type });
      await request.precheck?.(_tx);
      const refusal = refusals.get(request.type);
      if (refusal !== undefined) throw refusal;
      sequence += 1;
      const id = `00000000-0000-7000-8000-${String(sequence).padStart(12, "0")}`;
      jobs.set(id, {
        id,
        type: request.type,
        state: "QUEUED",
        created_at: now(),
        finished_at: null,
        failure: null,
        game_id: request.game_id,
        params: request.params,
        idempotency_key: request.idempotency_key ?? null,
        source: request.source,
        source_ref: request.source_ref ?? null,
        request_id: request.request_id,
      });
      return { job: { id } as never, replayed: false };
    },
    async readJob(_tx: Tx, id: string) {
      const job = jobs.get(id);
      if (job === undefined) return undefined;
      const allowed = { allowed: true };
      const view: JobView = {
        id: job.id,
        game_id: job.game_id,
        type: job.type,
        state: job.state,
        source: job.source,
        source_ref: job.source_ref as JobView["source_ref"],
        parent_job_id: null,
        root_job_id: job.id,
        call_key: null,
        child_count: 0,
        target: null,
        params: job.params,
        basis: { fingerprint: "f" },
        inputs: [],
        outputs: { count: 0, first: null },
        result: null,
        failure: null,
        attempt: 1,
        progress: null,
        cost: null,
        priority: 5,
        idempotency_key: job.idempotency_key,
        handled: false,
        created_at: job.created_at,
        started_at: null,
        finished_at: job.finished_at,
        actions: { retry: allowed, cancel: allowed, set_handled: allowed, rerun: allowed },
      };
      return view;
    },
    async jobSummaries(_tx: Tx, ids: readonly string[]) {
      return ids.flatMap((id) => {
        const job = jobs.get(id);
        return job === undefined ? [] : [job];
      });
    },
  };
  return {
    engine,
    jobs: () => [...jobs.values()],
    job: (id: string) => {
      const job = jobs.get(id);
      if (job === undefined) throw new Error(`job ${id} missing`);
      return job;
    },
    finish(id: string, state: "SUCCEEDED" | "FAILED" | "CANCELED") {
      const job = jobs.get(id);
      if (job === undefined) throw new Error(`job ${id} missing`);
      jobs.set(id, {
        ...job,
        state,
        finished_at: now(),
        failure: state === "FAILED" ? { code: "FIXTURE_BROKEN", title: "失败" } : null,
      });
    },
    refuse: (type: string, error: AppError | Error) => refusals.set(type, error),
    allow: (type: string) => refusals.delete(type),
    removeType: (type: string) => types.delete(type),
    restoreType: (type: string) => {
      const declared = TYPES[type];
      if (declared !== undefined) types.set(type, declared);
    },
  };
}

export function cardsGame(): GameDeclaration {
  return {
    id: GAME,
    jobs: [{ type: "cards.draw" }, { type: "cards.sell" }, { type: "cards.internal" }, { type: "cards.object" }],
  } as unknown as GameDeclaration;
}

export function otherGame(): GameDeclaration {
  return { id: "other", jobs: [{ type: "other.draw" }] } as unknown as GameDeclaration;
}

export function registry(): Pick<FrozenRegistry, "game" | "games" | "errors"> {
  const games = [cardsGame(), otherGame()];
  return {
    games,
    game: (id) => games.find((g) => g.id === id),
    errors: createErrorRegistry([...PLATFORM_ERRORS, ...JOBS_ERRORS, ...SCHEDULES_ERRORS]),
  };
}

/** A clock tests move by hand. */
export function clock(start: string) {
  let current = new Date(start);
  return {
    now: () => new Date(current.getTime()),
    set: (iso: string) => {
      current = new Date(iso);
    },
    advance: (ms: number) => {
      current = new Date(current.getTime() + ms);
    },
  };
}

/** The module over the fakes. */
export function harness(start = "2026-11-29T09:58:00Z") {
  const time = clock(start);
  const memory = memoryStore();
  const jobs = fakeJobs(time.now);
  const audit: AuditEntry[] = [];
  const logged: unknown[] = [];
  let stock: number | AppError = 0;
  const parts = schedulesParts({
    registry: registry(),
    database: { transaction: async (work) => work(tx) },
    audit: {
      async record(_tx, entry) {
        audit.push(entry);
      },
    },
    logger: { error: ((obj: unknown) => logged.push(obj)) as never },
    jobs: jobs.engine,
    items: {
      countStock: async () => {
        if (stock instanceof AppError) throw stock;
        return stock;
      },
    },
    now: time.now,
    store: memory.store,
    savepoint: memory.savepoint,
  });
  const asUser = <T>(work: () => Promise<T>) => runInContext({ request_id: "req-1", source: "WORKBENCH" }, work);
  return {
    ...parts,
    time,
    memory,
    jobs,
    audit,
    logged,
    setStock: (value: number | AppError) => {
      stock = value;
    },
    asUser,
    scan: (at: string) => parts.service.scan(tx, new Date(at)),
  };
}

export type Harness = ReturnType<typeof harness>;

export const hourlyInput = (extra: Record<string, unknown> = {}) => ({
  name: "补货",
  rule: { kind: "RECURRING" as const, cron: "0 * * * *", timezone: "UTC" },
  job: { type: "cards.draw", params: { count: 3 } },
  ...extra,
});

/** Creates a user schedule and returns its id. */
export async function createHourly(h: Harness, extra: Record<string, unknown> = {}): Promise<string> {
  const outcome = await h.asUser(() => h.useCases.create(tx, GAME, hourlyInput(extra) as never, false));
  if (outcome.kind !== "WRITTEN") throw new Error("not written");
  return outcome.schedule.id;
}
