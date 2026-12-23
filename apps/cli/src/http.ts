// 经 HTTP 调 api 的唯一出口。失败由命令边界统一呈现，传输期间不自动重试。
import type { components } from "@erp4/api-types";
import { CliFailure } from "./errors.ts";

type Problem = components["schemas"]["Problem"];
const READS = new Set(["GET", "HEAD"]);

export function describeProblem(status: number, body: unknown): string {
  if (typeof body !== "object" || body === null || !("code" in body)) return `错误 ${status}：${String(body)}`;
  const problem = body as Problem & { holders?: { kind: string; id: string; name: string }[] };
  const lines = [`错误 ${status} ${problem.code}：${problem.title}`];
  if (problem.detail) lines.push(problem.detail);
  for (const error of problem.errors ?? []) lines.push(`  ${error.pointer}：${error.message}`);
  for (const issue of problem.problems ?? []) lines.push(`  ${issue.code}：${issue.message}`);
  for (const holder of problem.holders ?? []) lines.push(`  持有者 ${holder.kind} ${holder.name}（${holder.id}）`);
  return lines.join("\n");
}

function reasonOf(error: unknown): string {
  const cause = error instanceof Error ? error.cause : undefined;
  if (cause instanceof Error) return (cause as NodeJS.ErrnoException).code ?? cause.message;
  return error instanceof Error ? error.message : String(error);
}

export interface RequestOptions {
  readonly headers?: Record<string, string>;
  readonly body?: unknown;
  readonly contentType?: string;
  readonly form?: FormData;
  readonly signal?: AbortSignal;
}

export interface Answer {
  readonly etag: string | null;
  readonly request_id: string;
  readonly status: number;
  readonly ok: boolean;
  readonly body: unknown;
}

export function httpFailure(answer: Answer, method: string): CliFailure {
  const body =
    typeof answer.body === "object" && answer.body !== null
      ? (answer.body as Partial<Problem> & { conflicts?: unknown; holders?: unknown })
      : undefined;
  const retryable = READS.has(method) && (answer.status === 429 || answer.status >= 500);
  return new CliFailure(describeProblem(answer.status, answer.body), {
    code: typeof body?.code === "string" ? body.code : "HTTP_ERROR",
    title: typeof body?.title === "string" ? body.title : `api 返回 ${answer.status}`,
    status: answer.status,
    request_id: typeof body?.request_id === "string" ? body.request_id : answer.request_id,
    retryable,
    issues: [body?.errors, body?.conflicts, body?.holders, body?.problems].flatMap<unknown>((issues) =>
      Array.isArray(issues) ? issues : [],
    ),
    next_action: retryable
      ? "retry_read"
      : answer.status === 409 || answer.status === 412
        ? "refresh_review"
        : "inspect_failure",
  });
}

function transportFailure(
  method: string,
  url: string,
  requestId: string,
  error: unknown,
  signal: AbortSignal | undefined,
  sent: boolean,
  reading: boolean,
): CliFailure {
  const unknown = sent && !READS.has(method);
  const invalid = reading && error instanceof SyntaxError;
  const code = unknown
    ? "WRITE_RESULT_UNKNOWN"
    : signal?.aborted
      ? "REQUEST_TIMEOUT"
      : invalid
        ? "INVALID_RESPONSE"
        : "API_UNAVAILABLE";
  const message = unknown
    ? `写请求的结果未知（${requestId}）：${reasonOf(error)}；请核对原请求或任务，勿自动重做`
    : signal?.aborted
      ? `请求超时（${requestId}）`
      : invalid
        ? `api 的响应不是合法 JSON：${reasonOf(error)}`
        : `无法连接 api（${new URL(url).origin}）：${reasonOf(error)}`;
  return new CliFailure(message, {
    code,
    title: message,
    request_id: requestId,
    retryable: !unknown && !invalid,
    issues: [],
    next_action: unknown ? "inspect_result" : invalid && !signal?.aborted ? "inspect_failure" : "retry_read",
    ...(unknown ? { outcome: "unknown" as const } : {}),
  });
}

/** 一次传输与完整读体共用 signal，写请求一旦发起就不假定服务端未执行。 */
async function exchange(method: string, url: string, options: RequestOptions, binary: boolean): Promise<Answer> {
  const { body, contentType = "application/json", form, signal } = options;
  const headers = new Headers(options.headers);
  const requestId = headers.get("X-Request-Id") ?? crypto.randomUUID();
  headers.set("X-Request-Id", requestId);
  headers.set("Accept", "application/json, application/problem+json");
  if (!READS.has(method)) headers.set("X-Client", "CLI");
  if (body !== undefined && form === undefined) headers.set("Content-Type", contentType);
  let sent = false;
  let reading = false;
  try {
    signal?.throwIfAborted();
    sent = true;
    const response = await fetch(url, {
      method,
      headers,
      ...(signal === undefined ? {} : { signal }),
      ...(form !== undefined ? { body: form } : body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    reading = true;
    const type = response.headers.get("content-type") ?? "";
    const result: unknown =
      binary && response.ok
        ? new Uint8Array(await response.arrayBuffer())
        : type.includes("json")
          ? await response.json()
          : await response.text();
    signal?.throwIfAborted();
    return {
      status: response.status,
      ok: response.ok,
      body: result,
      etag: response.headers.get("etag"),
      request_id: response.headers.get("x-request-id") ?? requestId,
    };
  } catch (error) {
    throw transportFailure(method, url, requestId, error, signal, sent, reading);
  }
}

export async function call(method: string, url: string, options: RequestOptions = {}): Promise<Answer> {
  return exchange(method, url, options, false);
}

/** 失败抛出有结构的错误，由最外层命令恰好写一次 stderr。 */
export async function request(method: string, url: string, options: RequestOptions = {}) {
  const answer = await call(method, url, options);
  if (!answer.ok) throw httpFailure(answer, method);
  return answer.body;
}

export async function download(
  url: string,
  headers: Record<string, string> = {},
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const answer = await exchange("GET", url, { headers, ...(signal === undefined ? {} : { signal }) }, true);
  if (!answer.ok) throw httpFailure(answer, "GET");
  if (!(answer.body instanceof Uint8Array)) throw new Error("Binary response was not decoded as bytes");
  return answer.body;
}
