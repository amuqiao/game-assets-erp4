// The one HTTP client of the workbench (ADR-0031 §3): openapi-fetch typed by the generated contract. Every request
// carries a fresh `X-Request-Id`; every write declares `X-Client: WORKBENCH` (ADR-0039). A problem+json answer becomes an
// `ApiError` whose `title` is what the page shows (AGENTS §3 #12). Only this directory imports openapi-fetch.
import type { components, paths } from "@erp4/api-types";
import createClient, { type Middleware } from "openapi-fetch";

type Problem = components["schemas"]["Problem"];

/** A failed API call: the problem's fields, or the bare HTTP status when the answer was not a problem. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly title: string;
  readonly detail: string | undefined;
  readonly errors: NonNullable<Problem["errors"]>;
  /** The cells a 409 of `:set-cells` or `:apply-plan` is about, each with its reason (ADR-0040 §1.5). */
  readonly conflicts: NonNullable<Problem["conflicts"]>;
  /** What holds an object a deletion was refused for (`ITEM_HAS_HOLDERS`, ADR-0020 §1). */
  readonly holders: NonNullable<Problem["holders"]>;
  readonly requestId: string | undefined;

  constructor(status: number, problem: Pick<Problem, "code" | "title"> & Partial<Problem>) {
    super(problem.title);
    this.name = "ApiError";
    this.status = status;
    this.code = problem.code;
    this.title = problem.title;
    this.detail = problem.detail;
    this.errors = problem.errors ?? [];
    this.conflicts = problem.conflicts ?? [];
    this.holders = problem.holders ?? [];
    this.requestId = problem.request_id;
  }
}

const READS = new Set(["GET", "HEAD"]);

export const requestHeaders: Middleware = {
  onRequest({ request }) {
    request.headers.set("X-Request-Id", crypto.randomUUID());
    if (!READS.has(request.method)) request.headers.set("X-Client", "WORKBENCH");
    return request;
  },
};

const isProblem = (value: unknown): value is Problem =>
  typeof value === "object" && value !== null && "code" in value && "title" in value;

/** Turns an openapi-fetch result into its data, or throws the `ApiError` the answer describes. */
export function unwrap<T>(result: { data?: T; error?: unknown; response: Response }): T {
  const { response } = result;
  if (response.ok && result.data !== undefined) return result.data;
  if (isProblem(result.error)) throw new ApiError(response.status, result.error);
  throw new ApiError(response.status, {
    code: "UNEXPECTED_RESPONSE",
    title: response.ok ? "api 返回了空内容" : `请求失败（HTTP ${response.status}）`,
  });
}

/** For answers without a body (`204`): throws the `ApiError` a failed answer describes. */
export function expectEmpty(result: { error?: unknown; response: Response }): void {
  const { response } = result;
  if (response.ok) return;
  if (isProblem(result.error)) throw new ApiError(response.status, result.error);
  throw new ApiError(response.status, { code: "UNEXPECTED_RESPONSE", title: `请求失败（HTTP ${response.status}）` });
}

/** A client for the api at `origin` (the workbench is served beside it: Vite proxies `/api` in development). */
export function createApiClient(origin: string) {
  // `fetch` is looked up per call, not captured at creation: tools that wrap it later (msw in tests) still see calls.
  const client = createClient<paths>({ baseUrl: origin, fetch: (request) => globalThis.fetch(request) });
  client.use(requestHeaders);
  return client;
}

export type ApiClient = ReturnType<typeof createApiClient>;

/** What a page shows for a failed query or action: the problem's title, or the error's message. */
export const errorTitle = (error: unknown): string =>
  error instanceof ApiError ? error.title : error instanceof Error ? `无法连接 api：${error.message}` : String(error);

/** The workbench's client: same origin as the page. */
export const api = createApiClient(window.location.origin);
