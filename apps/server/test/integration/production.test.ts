// Production on the assembled host (PostgreSQL + MinIO, worker in this process), through the platform's Job interface:
// leaf and orchestrated production (items, ranking, `matched`, outputs), source roles (single, self-continuing, many),
// composite, MATCHED batches (selection, zero hits, a failing entry, retry reusing succeeded entries, `unavailable`),
// ranking batches (recommendation across entries, tolerated failures),
// admission races and holders, idempotency, `validate_only`, missing input content, audit of J3/J5/J6.

import { exampleGame } from "@erp4/game-example/module";
import { blobKey, type Database, type HttpServer } from "@erp4/platform";
import { waitUntil } from "@erp4/testkit/jobs";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import { HOST, type HostHarness, openHostHarness } from "./host-harness.ts";
import { control, gate, labGame } from "./lab-game.ts";

let harness: HostHarness;
let database: Database;
let app: HttpServer;

beforeAll(async () => {
  harness = await openHostHarness({ games: [exampleGame, labGame] });
  ({ database, app } = harness);
});

afterAll(async () => {
  await harness?.close();
});

// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely; their shapes are the OpenAPI's, asserted here.
type Json = Record<string, any>;

async function call(method: "GET" | "POST", url: string, payload?: unknown, headers: Record<string, string> = {}) {
  const response = await app.inject({
    method,
    url,
    headers: { ...HOST, ...(method === "POST" ? { "x-client": "CLI" } : {}), ...headers },
    ...(payload === undefined ? {} : { payload: payload as Json }),
  });
  return { status: response.statusCode, headers: response.headers, body: response.json() as Json };
}

const submit = (game: string, type: string, params: Json, headers: Record<string, string> = {}, query = "") =>
  call("POST", `/api/games/${game}/jobs${query}`, { type, params }, headers);

async function job(game: string, id: string): Promise<Json> {
  return (await call("GET", `/api/games/${game}/jobs/${id}`)).body;
}

async function settled(game: string, id: string, timeoutMs = 30_000): Promise<Json> {
  let last: Json = {};
  await waitUntil(
    async () => {
      last = await job(game, id);
      return ["SUCCEEDED", "FAILED", "CANCELED"].includes(last.state);
    },
    timeoutMs,
    `Job ${id} settled`,
  );
  return last;
}

async function produced(game: string, type: string, params: Json): Promise<Json> {
  const accepted = await submit(game, type, params);
  expect(accepted.status, JSON.stringify(accepted.body)).toBe(202);
  const done = await settled(game, accepted.body.id);
  expect(done.state, JSON.stringify(done.failure)).toBe("SUCCEEDED");
  return done;
}

const query = async <T extends Json>(text: string, values: unknown[] = []) =>
  (await harness.sql.query(text, values)).rows as T[];

const outputsOf = async (jobId: string) =>
  (
    await query<{ ref_id: string }>("SELECT ref_id FROM jobs.job_outputs WHERE job_id = $1 ORDER BY position", [jobId])
  ).map((r) => r.ref_id);

async function items(game: string, body: Json): Promise<Json[]> {
  const found = await call("POST", `/api/games/${game}/items:search`, body);
  expect(found.status, JSON.stringify(found.body)).toBe(200);
  return found.body.items;
}

async function softDelete(itemId: string) {
  await query("UPDATE items.items SET deleted_at = now(), deletion_generation = 1 WHERE id = $1", [itemId]);
}

test("a leaf production stores its items, ranks them by the preference and judges them against the target grade", async () => {
  const done = await produced("example", "example.notes_write", {
    title: "晨",
    lines: 9,
    count: 3,
    preference: "longest",
    target_grade: "long",
  });
  const ranked = done.result.items as Json[];
  expect(ranked.map((i) => [i.rank, i.recommended, i.matched])).toEqual([
    [1, true, true],
    [2, false, true],
    [3, false, false],
  ]);
  expect(done.basis.grade_ladder).toMatchObject({ product_id: "note", grades: [{ id: "long" }, { id: "bright" }] });
  expect(done.outputs.count).toBe(3);
  // Registered in rank order: `first` is rank 1 (created last here, so not the lowest id).
  expect(done.outputs.first).toEqual({ ref_kind: "ITEM", ref_id: ranked[0]?.item_id });
  expect(await outputsOf(done.id)).toEqual(ranked.map((i) => i.item_id));
  const stored = await items("example", { producer_job_id: [done.id], product_id: "note", sort: ["created_at"] });
  const byId = new Map(stored.map((i) => [i.id, i]));
  expect(ranked.map((i) => byId.get(i.item_id)?.attributes.lines)).toEqual([11, 10, 9]);
  expect(ranked.map((i) => byId.get(i.item_id)?.recommended)).toEqual([true, false, false]);
  expect(ranked.map((i) => byId.get(i.item_id)?.grade)).toEqual(["long", "long", "UNGRADED"]);
});

test("a note continues an earlier note (single role of its own product); a collection reads a many-role in order", async () => {
  const first = await produced("example", "example.notes_write", { title: "甲", lines: 1 });
  const firstId = first.result.items[0].item_id as string;
  const next = await produced("example", "example.notes_write", { title: "乙", lines: 1, previous: firstId });
  const nextId = next.result.items[0].item_id as string;
  expect(next.inputs).toEqual([{ role: "previous", ref_kind: "ITEM", ref_id: firstId }]);
  const content = await app.inject({ method: "GET", url: `/api/games/example/items/${nextId}/content`, headers: HOST });
  expect(content.body).toBe("甲 第 1 行\n——接上——\n乙 第 1 行");
  const detail = (await call("GET", `/api/games/example/items/${nextId}`)).body;
  expect(detail.sources).toMatchObject([{ role: "previous", item: { id: firstId } }]);

  const collected = await produced("example", "example.notes_collect", { title: "集", notes: [nextId, firstId] });
  const collectionId = collected.result.items[0].item_id as string;
  const lineage = (await call("GET", `/api/games/example/items/${collectionId}`)).body;
  expect(lineage.sources.map((s: Json) => [s.role, s.position, s.item.id])).toEqual([
    ["notes", 0, nextId],
    ["notes", 1, firstId],
  ]);
  const body = await app.inject({
    method: "GET",
    url: `/api/games/example/items/${collectionId}/content`,
    headers: HOST,
  });
  expect(body.body).toBe("# 集\n## 1\n甲 第 1 行\n——接上——\n乙 第 1 行\n## 2\n甲 第 1 行");
});

test("an orchestrated production: its outline and store steps show in the attempt timeline", async () => {
  const done = await produced("example", "example.notes_compose", { title: "提纲", lines: 4 });
  expect(done.basis.flow).toMatchObject([{ kind: "STEP", key: "outline" }]);
  expect(done.result.items).toEqual([{ item_id: expect.any(String), rank: 1, recommended: false, matched: null }]);
  const attempts = (await call("GET", `/api/games/example/jobs/${done.id}/attempts`)).body;
  expect(attempts.total).toBe(1);
  const steps = (attempts.items[0].steps as Json[]).map((s) => [s.name, s.state]);
  expect(steps).toEqual(
    expect.arrayContaining([
      ["outline", "SUCCEEDED"],
      ["production.store", "SUCCEEDED"],
    ]),
  );
});

test("a composite runs two required production children and gathers their items", async () => {
  const done = await produced("example", "example.notes_make", { title: "对", lines: 2 });
  expect(done.result.item_ids).toHaveLength(2);
  expect(done.child_count).toBe(2);
  const children = (await call("GET", `/api/games/example/jobs?parent_job_id=${done.id}&sort=created_at`)).body;
  expect(done.basis.flow).toMatchObject([{ kind: "CHILD", child_types: ["example.notes_write"] }]);
  for (const child of children.items) expect(child.basis.flow).toMatchObject([{ kind: "JOB", key: "execute" }]);
  expect(children.items.map((c: Json) => [c.call_key, c.state, c.source])).toEqual([
    ["calm", "SUCCEEDED", "JOB"],
    ["bright", "SUCCEEDED", "JOB"],
  ]);
});

test("a MATCHED batch selects the entries' matched items; zero hits succeed with an empty selection", async () => {
  const done = await produced("example", "example.notes_batch", {
    titles: ["一", "二", "三"],
    lines: 12,
    target_grade: "long",
  });
  expect(done.result.entries.map((e: Json) => [e.index, e.call_key, e.state])).toEqual([
    [0, "entry:0", "SUCCEEDED"],
    [1, "entry:1", "SUCCEEDED"],
    [2, "entry:2", "SUCCEEDED"],
  ]);
  expect(done.result.unavailable).toEqual([]);
  expect(done.outputs.count).toBe(3);
  const entryItems = (
    await Promise.all(done.result.entries.map(async (e: Json) => (await job("example", e.job_id)).result.items))
  ).flat();
  expect(await outputsOf(done.id)).toEqual(entryItems.map((i: Json) => i.item_id));
  expect(done.result.selected).toEqual(entryItems.map((i: Json) => i.item_id));
  expect(done.basis.batch_plan).toEqual([
    { title: "一", lines: 12, mood: "CALM", count: 1, preference: "longest", target_grade: "long" },
    { title: "二", lines: 12, mood: "CALM", count: 1, preference: "longest", target_grade: "long" },
    { title: "三", lines: 12, mood: "CALM", count: 1, preference: "longest", target_grade: "long" },
  ]);

  const none = await produced("example", "example.notes_batch", { titles: ["短"], lines: 3, target_grade: "long" });
  expect(none.outputs).toEqual({ count: 0, first: null });
  expect(none.result.selected).toEqual([]);
  expect(none.result.unavailable).toEqual([]);
  // MATCHED needs a target grade (the platform parameter is required).
  const missing = await submit("example", "example.notes_batch", { titles: ["x"], lines: 3 });
  expect(missing.status).toBe(422);
  expect(missing.body).toMatchObject({ code: "VALIDATION_FAILED", errors: [{ pointer: "/params/target_grade" }] });
});

test("a failing entry fails the batch; retry reruns only it, reuses the others and reports deleted selections", async () => {
  control.failing.add("c2");
  const params = {
    chips: [
      { title: "c0", power: 9 },
      { title: "c1", power: 7 },
      { title: "c2", power: 8 },
    ],
    target_grade: "strong",
  };
  const accepted = await submit("lab", "lab.chips_batch", params);
  expect(accepted.status).toBe(202);
  const failed = await settled("lab", accepted.body.id);
  expect(failed.state).toBe("FAILED");
  expect(failed.failure).toMatchObject({ code: "JOB_BATCH_ENTRY_FAILED", retryable: true });
  expect(failed.actions.retry).toEqual({ allowed: true });
  const children = (await call("GET", `/api/games/lab/jobs?root_job_id=${failed.id}&root_only=false&sort=created_at`))
    .body.items as Json[];
  expect(children.map((c) => [c.call_key, c.state, c.attempt])).toEqual([
    ["entry:0", "SUCCEEDED", 1],
    ["entry:1", "SUCCEEDED", 1],
    ["entry:2", "FAILED", 1],
  ]);
  // The succeeded entries' items are stored although the batch failed.
  const c0Item = children[0]?.result.items[0].item_id as string;
  const c1Item = children[1]?.result.items[0].item_id as string;
  expect(await outputsOf(failed.id)).toEqual([]);
  await softDelete(c0Item);

  control.failing.delete("c2");
  const retried = await call("POST", `/api/games/lab/jobs/${failed.id}:retry`, {});
  expect(retried.status).toBe(202);
  expect(retried.headers.location).toBe(`/api/games/lab/jobs/${failed.id}`);
  const done = await settled("lab", failed.id);
  // A new attempt that succeeds marks the root handled (ADR-0014 §5).
  expect(done).toMatchObject({ state: "SUCCEEDED", attempt: 2, handled: true });
  const after = (await call("GET", `/api/games/lab/jobs?root_job_id=${failed.id}&root_only=false&sort=created_at`)).body
    .items as Json[];
  expect(after.map((c) => [c.call_key, c.state, c.attempt])).toEqual([
    ["entry:0", "SUCCEEDED", 1],
    ["entry:1", "SUCCEEDED", 1],
    ["entry:2", "SUCCEEDED", 2],
  ]);
  const c2Item = after[2]?.result.items[0].item_id as string;
  expect(done.result.unavailable).toEqual([c0Item]);
  expect(done.result.selected).toEqual([c1Item, c2Item]);
  expect(await outputsOf(done.id)).toEqual([c1Item, c2Item]);
  const audit = await query<{ action: string }>(
    "SELECT action FROM audit.records WHERE object_id = $1 ORDER BY created_at",
    [failed.id],
  );
  expect(audit.map((a) => a.action)).toEqual(["JOB_SUBMIT", "JOB_RETRY"]);
});

test("a ranking batch recommends the best items across its entries; a failed entry is tolerated and listed", async () => {
  control.failing.add("r1");
  const done = await produced("lab", "lab.chips_ranked", {
    chips: [
      { title: "r0", power: 3 },
      { title: "r1", power: 99 },
      { title: "r2", power: 9 },
      { title: "r3", power: 5 },
    ],
    recommend: 2,
  });
  control.failing.delete("r1");
  expect(done.result.entries.map((e: Json) => [e.call_key, e.state, e.code])).toEqual([
    ["entry:0", "SUCCEEDED", null],
    ["entry:1", "FAILED", "LAB_FLAKY"],
    ["entry:2", "SUCCEEDED", null],
    ["entry:3", "SUCCEEDED", null],
  ]);
  const stored = await items("lab", { id: done.result.selected });
  const titleOf = new Map(stored.map((i) => [i.id, i.attributes.title]));
  // Ranked across entries by the batch's preference; the mark is on the items, entries recommend nothing themselves.
  expect(done.result.recommended.map((id: string) => titleOf.get(id))).toEqual(["r2", "r3"]);
  expect(Object.fromEntries(stored.map((i) => [i.attributes.title, i.recommended]))).toEqual({
    r0: false,
    r2: true,
    r3: true,
  });
  expect(await outputsOf(done.id)).toEqual(done.result.selected);
});

test("a ranking batch whose entries all failed fails; recommend 0 marks nothing", async () => {
  control.failing.add("z0");
  const accepted = await submit("lab", "lab.chips_ranked", { chips: [{ title: "z0", power: 1 }] });
  const failed = await settled("lab", accepted.body.id);
  control.failing.delete("z0");
  expect(failed.state).toBe("FAILED");
  expect(failed.failure.code).toBe("JOB_BATCH_ENTRY_FAILED");

  const none = await produced("lab", "lab.chips_ranked", { chips: [{ title: "z1", power: 1 }], recommend: 0 });
  expect(none.result.recommended).toEqual([]);
  expect((await items("lab", { id: none.result.selected })).map((i) => i.recommended)).toEqual([false]);
});

test("planned inputs are held while the batch runs: the deletion check lists the batch, and nothing after it ends", async () => {
  const base = (await produced("lab", "lab.chips_make", { title: "底", power: 1 })).result.items[0].item_id as string;
  const open = gate("held");
  const accepted = await submit("lab", "lab.chips_batch", {
    chips: [{ title: "held", power: 6, base }],
    target_grade: "strong",
  });
  expect(accepted.status).toBe(202);
  const checker = harness.host.assembled.referenceCheckers.find((c) => c.value.kind === "ITEM")?.value;
  if (checker === undefined) throw new Error("the jobs module registers an ITEM reference checker");
  const holders = await database.transaction((tx) => checker.check(tx, [base]));
  expect(holders).toEqual(
    expect.arrayContaining([{ id: base, holder: { kind: "JOB", id: accepted.body.id, name: "批量做芯片" } }]),
  );
  expect((await job("lab", accepted.body.id)).inputs).toEqual([{ role: "base", ref_kind: "ITEM", ref_id: base }]);
  open();
  await settled("lab", accepted.body.id);
  expect(await database.transaction((tx) => checker.check(tx, [base]))).toEqual([]);
});

test("admission waits for a deletion holding the input and is then refused with ITEM_DELETED", async () => {
  const input = (await produced("example", "example.notes_write", { title: "将删", lines: 1 })).result.items[0].item_id;
  const holder = new pg.Client({ connectionString: harness.testDb.url });
  // Outside any transaction: pg_stat_activity is a snapshot per transaction.
  const monitor = new pg.Client({ connectionString: harness.testDb.url });
  await Promise.all([holder.connect(), monitor.connect()]);
  try {
    await holder.query("BEGIN");
    await holder.query("SELECT id FROM items.items WHERE id = $1 FOR UPDATE", [input]);
    await holder.query("UPDATE items.items SET deleted_at = now(), deletion_generation = 1 WHERE id = $1", [input]);
    const submission = submit("example", "example.notes_write", { title: "接续", lines: 1, previous: input });
    await waitUntil(async () => {
      const rows = await monitor.query(
        "SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
      );
      return rows.rowCount === 1;
    });
    await holder.query("COMMIT");
    const refused = await submission;
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: "ITEM_DELETED" });
  } finally {
    await Promise.all([holder.end(), monitor.end()]);
  }
});

test("idempotency: same key and parameters replay (even after the input is deleted), other parameters conflict", async () => {
  const input = (await produced("example", "example.notes_write", { title: "源", lines: 1 })).result.items[0].item_id;
  const params = { title: "防重", lines: 1, previous: input };
  const key = { "idempotency-key": `key-${input}` };
  const first = await submit("example", "example.notes_write", params, key);
  expect(first.status).toBe(202);
  expect(first.headers["idempotency-replayed"]).toBeUndefined();
  expect(first.headers.location).toBe(`/api/games/example/jobs/${first.body.id}`);
  await softDelete(input);
  const again = await submit("example", "example.notes_write", params, key);
  expect(again.status).toBe(200);
  expect(again.headers["idempotency-replayed"]).toBe("true");
  expect(again.body.id).toBe(first.body.id);
  const other = await submit("example", "example.notes_write", { ...params, lines: 2 }, key);
  expect(other.status).toBe(409);
  expect(other.body).toMatchObject({ code: "IDEMPOTENCY_KEY_CONFLICT" });
});

test("validate_only answers what the submission would: the same problems, and ok without writing anything", async () => {
  const deleted = (await produced("example", "example.notes_write", { title: "删", lines: 1 })).result.items[0].item_id;
  await softDelete(deleted);
  const cases: Json[] = [
    { title: "坏", lines: 1, previous: "0193a000-0000-7000-8000-000000000000" },
    { title: "坏", lines: 1, previous: deleted },
    { title: "坏", lines: 1, target_grade: "nope" },
    { title: "", lines: 99 },
  ];
  for (const params of cases) {
    const checked = await submit("example", "example.notes_write", params, {}, "?validate_only=true");
    const real = await submit("example", "example.notes_write", params);
    expect(checked.status, JSON.stringify(params)).toBe(real.status);
    expect({ code: checked.body.code, errors: checked.body.errors }).toEqual({
      code: real.body.code,
      errors: real.body.errors,
    });
  }
  const before = await query<{ n: number }>("SELECT count(*)::int AS n FROM jobs.jobs");
  const ok = await submit(
    "example",
    "example.notes_write",
    { title: "好", lines: 1 },
    { "idempotency-key": "v" },
    "?validate_only=true",
  );
  expect(ok).toMatchObject({ status: 200, body: { ok: true } });
  expect(await query<{ n: number }>("SELECT count(*)::int AS n FROM jobs.jobs")).toEqual(before);
});

test("an input whose content is gone fails the Job with JOB_INPUT_MISSING, not retryable", async () => {
  const a = (await produced("example", "example.notes_write", { title: "失一", lines: 2 })).result.items[0].item_id;
  const b = (await produced("example", "example.notes_write", { title: "失二", lines: 3 })).result.items[0].item_id;
  const [row] = await query<{ content_sha256: string }>("SELECT content_sha256 FROM items.items WHERE id = $1", [a]);
  await harness.storage.delete(blobKey(row?.content_sha256 as string));
  const accepted = await submit("example", "example.notes_collect", { title: "缺", notes: [a, b] });
  const failed = await settled("example", accepted.body.id);
  expect(failed.failure).toMatchObject({ code: "JOB_INPUT_MISSING", retryable: false });
  expect(failed.actions.retry).toMatchObject({ allowed: false, reason_code: "JOB_NOT_RETRYABLE" });
});

test("cancel ends a running root (J6, audited); J1 finds Jobs by input and output reference", async () => {
  const open = gate("slow");
  const accepted = await submit("lab", "lab.chips_make", { title: "slow", power: 1 });
  await waitUntil(async () => (await job("lab", accepted.body.id)).state === "RUNNING");
  const canceled = await call("POST", `/api/games/lab/jobs/${accepted.body.id}:cancel`);
  expect(canceled.status).toBe(200);
  expect(canceled.body).toMatchObject({ state: "CANCELED", actions: { cancel: { allowed: false } } });
  open();
  const audit = await query<{ action: string }>(
    "SELECT action FROM audit.records WHERE object_id = $1 ORDER BY created_at",
    [accepted.body.id],
  );
  expect(audit.map((a) => a.action)).toEqual(["JOB_SUBMIT", "JOB_CANCEL"]);
  const again = await call("POST", `/api/games/lab/jobs/${accepted.body.id}:cancel`);
  expect(again).toMatchObject({ status: 409, body: { code: "JOB_ALREADY_FINISHED" } });

  const source = await produced("lab", "lab.chips_make", { title: "源片", power: 2 });
  const sourceItem = source.result.items[0].item_id as string;
  const derived = await produced("lab", "lab.chips_make", { title: "衍片", power: 3, base: sourceItem });
  const byOutput = (await call("GET", `/api/games/lab/jobs?output_ref_kind=ITEM&output_ref_id=${sourceItem}`)).body;
  expect(byOutput.items.map((j: Json) => j.id)).toEqual([source.id]);
  const byInput = (await call("GET", `/api/games/lab/jobs?input_ref_kind=ITEM&input_ref_id=${sourceItem}`)).body;
  expect(byInput.items.map((j: Json) => j.id)).toEqual([derived.id]);
  const half = await call("GET", `/api/games/lab/jobs?input_ref_kind=ITEM`);
  expect(half).toMatchObject({
    status: 400,
    body: { code: "INVALID_REQUEST", errors: [{ pointer: "/query/input_ref_id" }] },
  });
  // Another game's Job is not found under this game.
  expect((await call("GET", `/api/games/example/jobs/${source.id}`)).status).toBe(404);
});

test("G4 lists the example's presets and G9 the codes this game can meet", async () => {
  const presets = (await call("GET", "/api/games/example/presets")).body;
  expect(presets.items.map((p: Json) => [p.key, p.job_type, p.fill])).toEqual([
    ["calm_note", "example.notes_write", []],
    ["titled_note", "example.notes_write", ["title"]],
    ["long_notes", "example.notes_batch", []],
  ]);
  const codes = (await call("GET", "/api/games/example/error-codes?page_size=200")).body.items as Json[];
  const origin = new Map(codes.map((c) => [c.code, c.origin]));
  expect(origin.get("EXAMPLE_SCORES_TOO_HIGH")).toBe("GAME");
  expect(origin.get("JOB_INPUT_MISSING")).toBe("PLATFORM");
  expect(origin.get("PRODUCTION_OUTPUT_INVALID")).toBe("PLATFORM");
  expect(origin.has("LAB_FLAKY")).toBe(false);
});
