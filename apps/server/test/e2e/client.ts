// HTTP helpers for e2e: requests to the api process as the CLI makes them (`X-Client: CLI` on writes), and Jobs polled
// through J2 until they end, within a deadline (never a fixed wait).
import { waitUntil } from "@erp4/testkit/jobs";
import { expect } from "vitest";
import type { BackendProcesses } from "./processes.ts";

// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely; their shapes are the OpenAPI's, asserted by the tests.
export type Json = Record<string, any>;

export type Method = "GET" | "POST" | "PUT" | "DELETE";

export interface GameClient {
  /** One request under `/api/games/<game>`; the raw response. */
  call(method: Method, path: string, body?: unknown, headers?: Record<string, string>): Promise<Response>;
  /** One request under `/api/games/<game>`; status, parsed body and entity tag. */
  json(
    method: Method,
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ): Promise<{ status: number; body: Json; etag: string | null }>;
  /** Polls J2 until the Job ends (any end state), within `timeoutMs`. */
  settled(jobId: string, timeoutMs?: number): Promise<Json>;
  /** Submits a Job (J3) under an idempotency key and expects it to succeed. */
  produce(type: string, params: Json, key: string): Promise<Json>;
}

export function gameClient(backend: BackendProcesses, game: string): GameClient {
  const base = `${backend.apiUrl}/api/games/${game}`;
  const call: GameClient["call"] = (method, path, body, headers = {}) =>
    fetch(`${base}${path}`, {
      method,
      headers: {
        ...(method === "GET" ? {} : { "x-client": "CLI" }),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const json: GameClient["json"] = async (method, path, body, headers) => {
    const response = await call(method, path, body, headers);
    return { status: response.status, body: (await response.json()) as Json, etag: response.headers.get("etag") };
  };
  const settled: GameClient["settled"] = async (jobId, timeoutMs = 60_000) => {
    let job: Json = {};
    await waitUntil(
      async () => {
        job = (await json("GET", `/jobs/${jobId}`)).body;
        return ["SUCCEEDED", "FAILED", "CANCELED"].includes(job.state);
      },
      timeoutMs,
      `Job ${jobId} ended`,
    ).catch((error: unknown) => {
      throw new Error(`${error instanceof Error ? error.message : String(error)}\n${backend.output()}`);
    });
    return job;
  };
  return {
    call,
    json,
    settled,
    async produce(type, params, key) {
      const accepted = await json("POST", "/jobs", { type, params }, { "idempotency-key": key });
      expect(accepted.status, JSON.stringify(accepted.body)).toBe(202);
      const job = await settled(accepted.body.id);
      expect(job.state, `${JSON.stringify(job.failure)}\n${backend.output()}`).toBe("SUCCEEDED");
      return job;
    },
  };
}
