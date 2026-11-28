// The ambient context of one unit of work (an HTTP request, a Job attempt, a start-up task), carried by
// AsyncLocalStorage (ADR-0021 §2, ADR-0022 §2): logs pick it up automatically and the audit port reads who did a write.
import { AsyncLocalStorage } from "node:async_hooks";
import type { RequestSource } from "../shared/enums.ts";

export interface RequestContext {
  /** `X-Request-Id`, or generated; a Job keeps the id of the request that submitted it. */
  readonly request_id: string;
  /** Who did it; absent only for reads, which are never audited. */
  source?: RequestSource;
  /** The game in scope; absent for platform-level work. Set once the route's parameters are known. */
  game_id?: string;
  job_id?: string;
  attempt?: number;
  job_type?: string;
  module?: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

/** Runs `work` with `context` as the ambient context; nested calls see the innermost one. */
export function runInContext<T>(context: RequestContext, work: () => T): T {
  return storage.run(context, work);
}

/** The ambient context, or undefined outside any unit of work (start-up code before the first context). */
export function currentContext(): RequestContext | undefined {
  return storage.getStore();
}

/** The ambient context; throws when there is none, for code that must know who acts (the audit port). */
export function requireContext(): RequestContext {
  const context = storage.getStore();
  if (context === undefined) throw new Error("No request context: open one with runInContext at the entry point");
  return context;
}

/** Runs `work` in a copy of the current context with `extra` fields merged in (e.g. `module`, `job_id`). */
export function withContext<T>(extra: Partial<RequestContext>, work: () => T): T {
  const base = requireContext();
  return storage.run({ ...base, ...extra }, work);
}
