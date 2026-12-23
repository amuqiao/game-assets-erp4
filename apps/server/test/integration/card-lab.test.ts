// card-lab on the assembled host (PostgreSQL + MinIO, worker in this process): a draw lands ranked items whose stored
// grade agrees with `matched`, a combo binds its source cards and is graded through the lead card's rarity, a deck
// works with and without its optional extra card, and a MATCHED batch selects only target-grade cards.

import { cardLabGame } from "@erp4/game-card-lab/module";
import type { HttpServer } from "@erp4/platform";
import { waitUntil } from "@erp4/testkit/jobs";
import { afterAll, beforeAll, expect, test } from "vitest";
import { HOST, type HostHarness, openHostHarness } from "./host-harness.ts";

let harness: HostHarness;
let app: HttpServer;

beforeAll(async () => {
  harness = await openHostHarness({ games: [cardLabGame] });
  ({ app } = harness);
});

afterAll(async () => {
  await harness?.close();
});

// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely; their shapes are the OpenAPI's, asserted here.
type Json = Record<string, any>;

async function call(method: "GET" | "POST", url: string, payload?: unknown) {
  const response = await app.inject({
    method,
    url,
    headers: { ...HOST, ...(method === "POST" ? { "x-client": "CLI" } : {}) },
    ...(payload === undefined ? {} : { payload: payload as Json }),
  });
  return { status: response.statusCode, body: response.json() as Json };
}

async function produce(type: string, params: Json): Promise<Json> {
  const submitted = await call("POST", "/api/games/card-lab/jobs", { type, params });
  expect(submitted.status).toBe(202);
  let last: Json = {};
  await waitUntil(
    async () => {
      last = (await call("GET", `/api/games/card-lab/jobs/${submitted.body.id}`)).body;
      return ["SUCCEEDED", "FAILED", "CANCELED"].includes(last.state);
    },
    30_000,
    `${type} settled`,
  );
  expect(last.state, JSON.stringify(last.failure)).toBe("SUCCEEDED");
  return last;
}

async function items(ids: readonly string[]): Promise<Json[]> {
  const found = await call("POST", "/api/games/card-lab/items:search", { id: ids, page_size: 100 });
  expect(found.status).toBe(200);
  return found.body.items as Json[];
}

test("a draw lands five ranked cards; one is recommended and matched agrees with the stored grade", async () => {
  const draw = await produce("card_lab.card_draw", { seed: 1, count: 5, target_grade: "challenge" });
  const results = draw.result.items as Json[];
  expect(results.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5]);
  expect(results.filter((r) => r.recommended)).toHaveLength(1);
  expect(draw.outputs.count).toBe(5);
  // The outputs keep the ranking's order: `first` is the rank-1 card (what a Job row's thumbnail shows).
  expect(draw.outputs.first).toEqual({ ref_kind: "ITEM", ref_id: results.find((r) => r.rank === 1)?.item_id });
  const rows = await items(results.map((r) => r.item_id));
  const gradeOf = new Map(rows.map((row) => [row.id, row.grade]));
  for (const r of results) expect(r.matched).toBe(gradeOf.get(r.item_id) === "challenge");
});

test("a combo binds its two cards and is graded through the lead card's rarity", async () => {
  const draw = await produce("card_lab.card_draw", { seed: 7, count: 2 });
  const [lead, support] = (draw.result.items as Json[]).map((r) => r.item_id as string);
  const combo = await produce("card_lab.combo_make", { title: "双卡", lead, support });
  const comboId = combo.result.items[0].item_id as string;
  const lineage = (await call("GET", `/api/games/card-lab/items/${comboId}/lineage`)).body;
  expect(
    (lineage.edges as Json[]).map((e) => [e.role, e.source_item_id]).sort((a, b) => a[0].localeCompare(b[0])),
  ).toEqual([
    ["lead", lead],
    ["support", support],
  ]);
  const [leadRow] = await items([lead as string]);
  const [comboRow] = await items([comboId]);
  const expected = ["epic", "legendary"].includes(leadRow?.attributes.rarity)
    ? "ace"
    : leadRow?.attributes.rarity === "rare" || (comboRow?.attributes.synergy ?? 0) >= 35
      ? "solid"
      : "basic";
  expect(comboRow?.grade).toBe(expected);

  // A deck works without its optional extra card and adds the extra card's element when one is bound.
  const plain = await produce("card_lab.deck_make", { title: "单核", themes: ["fire"], core: comboId });
  const withExtra = await produce("card_lab.deck_make", {
    title: "加卡",
    themes: ["fire"],
    core: comboId,
    extra: support,
  });
  const [plainRow, extraRow] = await items([plain.result.items[0].item_id, withExtra.result.items[0].item_id]);
  const [supportRow] = await items([support as string]);
  expect(plainRow?.attributes.elements).toEqual(["fire"]);
  expect(extraRow?.attributes.elements).toContain(supportRow?.attributes.element);
});

test("a MATCHED batch selects exactly the target-grade cards of its entries", async () => {
  const batch = await produce("card_lab.card_draw_batch", {
    seed: 3,
    draws: [
      { count: 5, element: "fire" },
      { count: 5, element: "water" },
    ],
    target_grade: "challenge",
  });
  const entries = batch.result.entries as Json[];
  const entryItems = (
    await Promise.all(
      entries.map(async (e) => (await call("GET", `/api/games/card-lab/jobs/${e.job_id}`)).body.result.items as Json[]),
    )
  ).flat();
  expect(batch.result.selected).toEqual(entryItems.filter((i) => i.matched).map((i) => i.item_id));
  expect(batch.outputs.count).toBe(batch.result.selected.length);
  expect(batch.result.selected.length).toBeGreaterThan(0);
  expect(batch.outputs.first).toEqual({ ref_kind: "ITEM", ref_id: batch.result.selected[0] });
});

async function albumCall(method: "GET" | "POST", path: string, body?: unknown, ifMatch?: string) {
  const response = await app.inject({
    method,
    url: `/api/games/card-lab${path}`,
    headers: {
      ...HOST,
      ...(method === "POST" ? { "x-client": "CLI" } : {}),
      ...(ifMatch ? { "if-match": ifMatch } : {}),
    },
    ...(body === undefined ? {} : { payload: body as Json }),
  });
  return { status: response.statusCode, etag: response.headers.etag as string, body: response.json() as Json };
}

async function settledJob(id: string): Promise<Json> {
  let last: Json = {};
  await waitUntil(
    async () => {
      last = (await call("GET", `/api/games/card-lab/jobs/${id}`)).body;
      return ["SUCCEEDED", "FAILED", "CANCELED"].includes(last.state);
    },
    30_000,
    `job ${id} settled`,
  );
  return last;
}

test("albums: the grade curve allocator is the card default; entries cycle 入门 → 休闲 → 挑战; apply, publish, export", async () => {
  for (const seed of [21, 22, 23, 24]) await produce("card_lab.card_draw", { seed, count: 5 });
  const created = await albumCall("POST", "/albums", {
    name: "曲线册",
    exporter: "zip",
    slots: [
      { name: "第 1 关", requirements: [{ product_id: "card", count: 3 }] },
      { name: "第 2 关", requirements: [{ product_id: "card", count: 3 }] },
    ],
  });
  expect(created.status).toBe(201);
  const albumId = created.body.id as string;
  const submitted = await albumCall("POST", `/albums/${albumId}:allocate`, { mode: "EMPTY_ONLY" }, created.etag);
  expect(submitted.status).toBe(202);
  const job = await settledJob(submitted.body.id);
  expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
  expect(job.basis).toMatchObject({ allocator: "card_curve" });
  expect(job.result.allocator).toBe("card_curve");
  const cells = (await albumCall("GET", `/albums/${albumId}/cells`)).body.cells as Json[];
  const rows = ["starter", "casual", "challenge"];
  const assignments = job.result.assignments as Json[];
  expect(assignments.map((a) => a.cell_id)).toEqual(cells.map((c) => c.id));
  const placed = await items(assignments.flatMap((a) => (a.item_id === null ? [] : [a.item_id])));
  const gradeOf = new Map(placed.map((p) => [p.id, p.grade]));
  assignments.forEach((a, k) => {
    if (a.item_id === null) expect(a.empty_reason.code).toBe("CURVE_OUT_OF_STOCK");
    else expect(gradeOf.get(a.item_id)).toBe(rows[k % 3]);
  });
  // The fixed seeds above (and the earlier tests of this file) draw enough cards of every grade.
  expect(assignments.every((a) => a.item_id !== null)).toBe(true);

  const head = await albumCall("GET", `/albums/${albumId}`);
  const applied = await albumCall("POST", `/albums/${albumId}:apply-plan`, { job_id: job.id }, head.etag);
  expect(applied.status).toBe(200);
  const publishedHead = await albumCall("POST", `/albums/${albumId}:publish`, undefined, applied.etag);
  expect(publishedHead.status).toBe(200);
  const exported = await albumCall("POST", `/albums/${albumId}:export`, { format: "zip" });
  expect(exported.status).toBe(202);
  const done = await settledJob(exported.body.id);
  expect(done.state, JSON.stringify(done.failure)).toBe("SUCCEEDED");
  expect(done.result.files[0]).toMatchObject({ name: "曲线册.zip", media_type: "application/zip" });
});
