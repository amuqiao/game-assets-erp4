// 游戏脚本调 api 的最小封装（ADR-0038 §1：游戏专属脚本）：地址取 ERP4_API_URL，写请求带 X-Client: CLI；
// 失败直接抛错（problem 原文），不重试、不兜底。只覆盖出图和报告脚本用到的操作。

import { z } from "@erp4/sdk";
import { GAME_ID as GAME, JOB_NAMESPACE } from "../src/shared/game.ts";

function base(): string {
  const url = process.env.ERP4_API_URL;
  if (url === undefined || url === "") throw new Error("ERP4_API_URL is not set (see .env.example)");
  return `${url}/api/games/${GAME}`;
}

async function send(method: string, path: string, init: { body?: unknown; headers?: Record<string, string> } = {}) {
  const response = await fetch(`${base()}${path}`, {
    method,
    headers: {
      "X-Request-Id": crypto.randomUUID(),
      ...(method === "GET" ? {} : { "X-Client": "CLI" }),
      ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      ...init.headers,
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
  if (!response.ok) throw new Error(`${method} ${path} → ${response.status}: ${await response.text()}`);
  return response;
}

export const Job = z.looseObject({
  id: z.string(),
  state: z.string(),
  result: z.unknown().nullable(),
  failure: z.looseObject({ code: z.string(), detail: z.string().nullable().optional() }).nullable(),
  cost: z
    .looseObject({ status: z.enum(["CONFIRMED", "PENDING"]), micros: z.record(z.string(), z.number()) })
    .nullable(),
});
export type Job = z.output<typeof Job>;

const TERMINAL = new Set(["SUCCEEDED", "FAILED", "CANCELED"]);

/** 提交 Job；同幂等键返回已有的 Job（同参数不重复花钱）。 */
export async function submitJob(type: string, params: Record<string, unknown>, idempotencyKey: string): Promise<Job> {
  const r = await send("POST", "/jobs", {
    body: { type: `${JOB_NAMESPACE}.${type}`, params },
    headers: { "Idempotency-Key": idempotencyKey },
  });
  return Job.parse(await r.json());
}

export async function getJob(id: string): Promise<Job> {
  return Job.parse(await (await send("GET", `/jobs/${id}`)).json());
}

/** 轮询到 Job 结束；超时抛错。 */
export async function waitJob(id: string, timeoutMs: number): Promise<Job> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const job = await getJob(id);
    if (TERMINAL.has(job.state)) return job;
    if (Date.now() > until) throw new Error(`job ${id} still ${job.state} after ${timeoutMs} ms`);
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
}

export async function getItem(id: string): Promise<Record<string, unknown>> {
  return z.record(z.string(), z.unknown()).parse(await (await send("GET", `/items/${id}`)).json());
}

export async function itemContent(id: string): Promise<Uint8Array> {
  return new Uint8Array(await (await send("GET", `/items/${id}/content`)).arrayBuffer());
}

/** Job 落成的件：生产 Job 的 `items[]`（角色名 item），复合 Job 的 `{角色名: id}`。 */
export function producedItems(job: Job): Record<string, string> {
  const result = job.result;
  if (result === null || typeof result !== "object") return {};
  if ("items" in result) {
    const items = z.array(z.looseObject({ item_id: z.string() })).parse(result.items);
    return Object.fromEntries(items.map((it, i) => [items.length === 1 ? "item" : `item${i + 1}`, it.item_id]));
  }
  return Object.fromEntries(Object.entries(result).filter((e): e is [string, string] => typeof e[1] === "string"));
}

/** 只读实验核对。只取根任务的直接子调用，分页不能漏掉失败或重试。 */
export async function artChildren(id: string) {
  const jobs: Job[] = [];
  for (let page = 1; ; page++) {
    const path = `/jobs?parent_job_id=${encodeURIComponent(id)}&visibility=INTERNAL&visibility=PUBLIC&page_size=100&page=${page}`;
    const result = z.object({ items: z.array(Job), total: z.int() }).parse(await (await send("GET", path)).json());
    jobs.push(...result.items);
    if (jobs.length >= result.total) return jobs;
    if (!result.items.length) throw new Error("Incomplete job list");
  }
}

export async function imageEvidence(id: string) {
  return new Uint8Array(await (await send("GET", `/image-evidence/${encodeURIComponent(id)}/content`)).arrayBuffer());
}
