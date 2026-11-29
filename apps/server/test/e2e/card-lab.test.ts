// The M2 main chain through the real processes (ADR-0037 §1: api + worker processes, driven over HTTP like the CLI):
// draw cards → the Job succeeds → find them in the item library by product, grade, an attribute condition and an
// attribute sort → read one → download its content (ETag, 304) → combine two of them → the combo's lineage. Only that
// the chain is connected; the rules along it are covered by integration.
import { createHash } from "node:crypto";
import { waitUntil } from "@erp4/testkit/jobs";
import { afterAll, beforeAll, expect, test } from "vitest";
import { type BackendProcesses, startBackend } from "./processes.ts";

let backend: BackendProcesses;

beforeAll(async () => {
  backend = await startBackend({ readyTimeoutMs: 90_000 });
});

afterAll(async () => {
  await backend?.stop();
});

// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely; their shapes are the OpenAPI's, asserted here.
type Json = Record<string, any>;

const GAME = "/api/games/card-lab";

async function call(method: "GET" | "POST", path: string, body?: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(`${backend.apiUrl}${path}`, {
    method,
    headers: {
      ...(method === "POST" ? { "x-client": "CLI", "content-type": "application/json" } : {}),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return response;
}

async function json(method: "GET" | "POST", path: string, body?: unknown, headers?: Record<string, string>) {
  const response = await call(method, path, body, headers);
  return { status: response.status, body: (await response.json()) as Json };
}

/** Submits a Job (J3) with an idempotency key and polls J2 until it ends, within a deadline. */
async function produce(type: string, params: Json, key: string): Promise<Json> {
  const accepted = await json("POST", `${GAME}/jobs`, { type, params }, { "idempotency-key": key });
  expect(accepted.status, JSON.stringify(accepted.body)).toBe(202);
  let job: Json = accepted.body;
  await waitUntil(
    async () => {
      job = (await json("GET", `${GAME}/jobs/${accepted.body.id}`)).body;
      return ["SUCCEEDED", "FAILED", "CANCELED"].includes(job.state);
    },
    60_000,
    `${type} ended`,
  ).catch((error: unknown) => {
    throw new Error(`${error instanceof Error ? error.message : String(error)}\n${backend.output()}`);
  });
  expect(job.state, `${JSON.stringify(job.failure)}\n${backend.output()}`).toBe("SUCCEEDED");
  return job;
}

test("draw → library search → item → content → combo → lineage, through the api and worker processes", async () => {
  const draw = await produce("card.draw", { seed: 11, count: 5, element: "fire" }, "e2e-draw");
  const ranked = draw.result.items as Json[];
  expect(ranked).toHaveLength(5);
  const drawn = ranked.map((r) => r.item_id as string);
  expect(draw.outputs).toEqual({ count: 5, first: { ref_kind: "ITEM", ref_id: drawn[0] } });

  // I4: the item in full.
  const lead = drawn[0] as string;
  const item = await json("GET", `${GAME}/items/${lead}`);
  expect(item.status).toBe(200);
  expect(item.body).toMatchObject({ id: lead, product_id: "card", producer_job_id: draw.id });

  // I2, the library: product + grade + an attribute condition, sorted by an attribute.
  const found = await json("POST", `${GAME}/items:search`, {
    product_id: "card",
    grade: [item.body.grade],
    conditions: [{ attribute: "element", op: "EQ", value: "fire" }],
    sort_attribute: { attribute: "power", order: "DESC" },
    page_size: 100,
  });
  expect(found.status, JSON.stringify(found.body)).toBe(200);
  const rows = found.body.items as Json[];
  expect(rows.map((r) => r.id)).toContain(lead);
  expect(rows.every((r) => drawn.includes(r.id) && r.grade === item.body.grade)).toBe(true);
  const powers = rows.map((r) => r.attributes.power as number);
  expect(powers).toEqual([...powers].sort((a, b) => b - a));

  // I6: the content, its ETag the bytes' digest, and 304 for a cached copy.
  const content = await call("GET", `${GAME}/items/${lead}/content`);
  expect(content.status).toBe(200);
  const bytes = Buffer.from(await content.arrayBuffer());
  const etag = content.headers.get("etag");
  expect(etag).toBe(`"${createHash("sha256").update(bytes).digest("hex")}"`);
  expect(etag).toBe(`"${item.body.content.sha256}"`);
  const cached = await call("GET", `${GAME}/items/${lead}/content`, undefined, { "if-none-match": etag as string });
  expect(cached.status).toBe(304);

  // A combo of two drawn cards, and its lineage back to them.
  const support = drawn[1] as string;
  const combo = await produce("combo.make", { title: "双卡", lead, support }, "e2e-combo");
  const comboId = combo.result.items[0].item_id as string;
  const lineage = await json("GET", `${GAME}/items/${comboId}/lineage`);
  expect(lineage.status).toBe(200);
  expect(
    (lineage.body.edges as Json[])
      .map((e) => [e.item_id, e.role, e.source_item_id])
      .sort((a, b) => String(a[1]).localeCompare(String(b[1]))),
  ).toEqual([
    [comboId, "lead", lead],
    [comboId, "support", support],
  ]);
});
