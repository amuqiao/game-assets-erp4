// 经 HTTP 调 api 的唯一出口：公共请求头、problem 的中文描述、网络错误的一行提示（ADR-0038 §3）。
import type { components } from "@erp4/api-types";
import { Failure, type Io } from "./cli-types.ts";

type Problem = components["schemas"]["Problem"];

const READS = new Set(["GET", "HEAD"]);

export function describeProblem(status: number, body: unknown): string {
  if (typeof body !== "object" || body === null || !("code" in body)) return `错误 ${status}：${String(body)}`;
  const problem = body as Problem & { holders?: { kind: string; id: string; name: string }[] };
  const lines = [`错误 ${status} ${problem.code}：${problem.title}`];
  if (problem.detail) lines.push(problem.detail);
  for (const error of problem.errors ?? []) lines.push(`  ${error.pointer}：${error.message}`);
  for (const holder of problem.holders ?? []) lines.push(`  持有者 ${holder.kind} ${holder.name}（${holder.id}）`);
  return lines.join("\n");
}

/** api 不可达的原因：连接层的 code（ECONNREFUSED 等）优先，其次是错误消息。 */
function reasonOf(error: unknown): string {
  const cause = error instanceof Error ? error.cause : undefined;
  if (cause instanceof Error) return (cause as NodeJS.ErrnoException).code ?? cause.message;
  return error instanceof Error ? error.message : String(error);
}

export interface RequestOptions {
  readonly headers?: Record<string, string>;
  /** 请求体（已解析的 JSON）与它的媒体类型。 */
  readonly body?: unknown;
  readonly contentType?: string;
  /** multipart 请求体（`api --file`）：Content-Type 由 fetch 带上分界线，不另设。 */
  readonly form?: FormData;
}

export interface Answer {
  readonly etag: string | null;
  readonly status: number;
  readonly ok: boolean;
  readonly body: unknown;
}

/** 一次 HTTP 调用；网络错误抛 Failure（一行中文，无堆栈），HTTP 错误状态原样返回。 */
export async function call(method: string, url: string, options: RequestOptions = {}): Promise<Answer> {
  const { headers = {}, body, contentType = "application/json", form } = options;
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: {
        Accept: "application/json, application/problem+json",
        "X-Request-Id": crypto.randomUUID(),
        ...(READS.has(method) ? {} : { "X-Client": "CLI" }),
        ...(body === undefined ? {} : { "Content-Type": contentType }),
        ...headers,
      },
      ...(form !== undefined ? { body: form } : body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch (error) {
    throw new Failure(`无法连接 api（${new URL(url).origin}）：${reasonOf(error)}`);
  }
  const type = response.headers.get("content-type") ?? "";
  let answer: unknown;
  try {
    answer = type.includes("json") ? await response.json() : await response.text();
  } catch (error) {
    throw new Failure(`api 的响应不是合法 JSON（${response.status}）：${reasonOf(error)}`);
  }
  return { status: response.status, ok: response.ok, body: answer, etag: response.headers.get("etag") };
}

/** 一次调用；失败的 problem 写到标准错误并返回 `undefined`。 */
export async function request(io: Io, method: string, url: string, options: RequestOptions = {}) {
  const answer = await call(method, url, options);
  if (answer.ok) return answer.body;
  io.err(describeProblem(answer.status, answer.body));
  return undefined;
}

/** 下载字节（证据原图等二进制）；失败的 problem 写到标准错误并返回 `undefined`，网络错误抛 Failure。 */
export async function download(
  io: Io,
  url: string,
  headers: Record<string, string> = {},
): Promise<Uint8Array | undefined> {
  let response: Response;
  try {
    response = await fetch(url, { headers: { "X-Request-Id": crypto.randomUUID(), ...headers } });
  } catch (error) {
    throw new Failure(`无法连接 api（${new URL(url).origin}）：${reasonOf(error)}`);
  }
  if (response.ok) return new Uint8Array(await response.arrayBuffer());
  const type = response.headers.get("content-type") ?? "";
  io.err(describeProblem(response.status, type.includes("json") ? await response.json() : await response.text()));
  return undefined;
}
