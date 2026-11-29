// bead-bus2 主链路在装配好的宿主上（PostgreSQL + MinIO，worker 与线程池在本进程；B2-0011 §4 harness）：主题 → 画作
// （假供应商 fake-multi）→ 批量出关（入门三关，一批同档；混进一条休闲关序的条目在出关第一步失败）与单关出关（休闲）
// → 曲线分配 → 发布 → 导出两次字节相同。search / measure 子 Job 走真实 worker 与 `jobs.compute` 队列；批量按显式
// 种子重新提交得到同样的关卡。编排细节（分波、只有精测能命中、失败语义）在游戏的 unit 测。
import { beadBus2Game } from "@erp4/game-bead-bus2/module";
import type { HttpServer } from "@erp4/platform";
import { REPORT_MEDIA_TYPE } from "@erp4/sdk";
import { waitUntil } from "@erp4/testkit/jobs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { readZip } from "./albums-harness.ts";
import { HOST, type HostHarness, openHostHarness } from "./host-harness.ts";

const GAME = "bead-bus2";
const LONG = 300_000;
let harness: HostHarness;
let app: HttpServer;

beforeAll(async () => {
  harness = await openHostHarness({ games: [beadBus2Game] });
  ({ app } = harness);
});

afterAll(async () => {
  await harness?.close();
});

// biome-ignore lint/suspicious/noExplicitAny: response bodies are read loosely; their shapes are the OpenAPI's, asserted here.
type Json = Record<string, any>;

async function call(
  method: "GET" | "POST" | "PUT",
  url: string,
  payload?: unknown,
  headers: Record<string, string> = {},
) {
  const response = await app.inject({
    method,
    url: `/api/games/${GAME}${url}`,
    headers: { ...HOST, ...(method === "GET" ? {} : { "x-client": "CLI" }), ...headers },
    ...(payload === undefined ? {} : { payload: payload as Json }),
  });
  const json = (response.headers["content-type"] ?? "").includes("json");
  return {
    status: response.statusCode,
    headers: response.headers,
    body: (json ? response.json() : {}) as Json,
    raw: response.rawPayload,
  };
}

async function settled(id: string, timeout = LONG): Promise<Json> {
  let last: Json = {};
  await waitUntil(
    async () => {
      last = (await call("GET", `/jobs/${id}`)).body;
      return ["SUCCEEDED", "FAILED", "CANCELED"].includes(last.state);
    },
    timeout,
    `job ${id} settled`,
  );
  return last;
}

async function run(type: string, params: Json): Promise<Json> {
  const accepted = await call("POST", "/jobs", { type, params });
  expect(accepted.status, JSON.stringify(accepted.body)).toBe(202);
  return settled(accepted.body.id);
}

const query = async <T extends Json>(text: string, values: unknown[] = []) =>
  (await harness.sql.query(text, values)).rows as T[];

const itemOf = async (id: string) => (await call("GET", `/items/${id}`)).body;
const shaOf = async (ids: readonly string[]): Promise<Record<string, string>> =>
  Object.fromEntries(
    (
      await query<{ id: string; sha: string }>(
        "SELECT id, content_sha256 AS sha FROM items.items WHERE id = ANY($1::uuid[])",
        [ids],
      )
    ).map((row) => [row.id, row.sha]),
  );

const ROWS = ["p1", "p2", "p3", "p4"] as const;
const ART_ROWS = [...ROWS, "c3"] as const;
const artworks: Record<string, string> = {};
const levels: string[] = [];
let batchParams: Json;
let batchSelected: string[] = [];

test("the FAKE provider with fake-multi, a theme and one artwork per row p1–p4 and c3", { timeout: LONG }, async () => {
  const current = await call("GET", "/image-settings");
  const saved = await call(
    "PUT",
    "/image-settings",
    { provider: "FAKE", default_model: "fake-multi" },
    { "if-match": current.headers.etag as string },
  );
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  const recorded = await run("bead_bus2.theme_record", {
    title: "小房子",
    subject_en: "a small house with a red roof, yellow walls and a brown door",
  });
  expect(recorded.state, JSON.stringify(recorded.failure)).toBe("SUCCEEDED");
  const theme = recorded.result.items[0].item_id as string;
  for (const row of ART_ROWS) {
    const done = await run("bead_bus2.art_generate", { theme, row_key: row });
    expect(done.state, `${row}: ${JSON.stringify(done.failure)}`).toBe("SUCCEEDED");
    artworks[row] = done.result.items[0].item_id;
  }
});

describe("level making", () => {
  test("a batch of one grade: three intro levels, explicit seeds and the batch's grade frozen into every entry", {
    timeout: LONG,
  }, async () => {
    batchParams = {
      entries: [
        { artwork: artworks.p1, position: 1 },
        { artwork: artworks.p2, position: 2 },
        { artwork: artworks.p3, position: 3 },
      ],
      seed: 5,
      seed_budget: 8,
      target_grade: "intro",
    };
    const started = Date.now();
    const batch = await run("bead_bus2.levels_make", batchParams);
    const elapsed = Date.now() - started;
    expect(batch.state, JSON.stringify(batch.failure)).toBe("SUCCEEDED");
    const entries = await query<{ id: string; call_key: string; state: string; params: Json }>(
      "SELECT id, call_key, state, params FROM jobs.jobs WHERE parent_job_id = $1 ORDER BY call_key",
      [batch.id],
    );
    expect(entries.map((e) => [e.call_key, e.state])).toEqual([
      ["entry:0", "SUCCEEDED"],
      ["entry:1", "SUCCEEDED"],
      ["entry:2", "SUCCEEDED"],
    ]);
    for (const e of entries) expect(e.params).toMatchObject({ target_grade: "intro", seed: expect.any(Number) });
    batchSelected = batch.result.selected;
    expect(batchSelected).toHaveLength(3);
    for (const [i, id] of batchSelected.entries()) {
      const item = await itemOf(id);
      expect(item).toMatchObject({
        product_id: "level",
        grade: "intro",
        attributes: { curve_key: ROWS[i], tier_hit: true, wait_capacity: 4 },
      });
      levels[i] = id;
    }
    // Every entry ran its search and measure children on the CPU queue through the real worker and thread pool.
    const children = await query<{ type: string; n: number }>(
      "SELECT c.type, count(*)::int AS n FROM jobs.jobs c JOIN jobs.jobs e ON c.parent_job_id = e.id WHERE e.parent_job_id = $1 GROUP BY c.type ORDER BY c.type",
      [batch.id],
    );
    expect(children.map((c) => c.type)).toEqual(["bead_bus2.level_measure", "bead_bus2.level_search"]);
    expect(children.find((c) => c.type === "bead_bus2.level_search")?.n).toBe(12);
    const queues = await query<{ queue_name: string }>(
      `SELECT DISTINCT w.queue_name FROM dbos.workflow_status w
       JOIN jobs.attempts a ON a.id::text = w.workflow_uuid JOIN jobs.jobs c ON c.id = a.job_id
       WHERE c.type IN ('bead_bus2.level_search', 'bead_bus2.level_measure')`,
    );
    expect(queues.map((q) => q.queue_name)).toEqual(["jobs.compute"]);
    console.info(`bead-bus2 harness: intro batch of 3 levels in ${elapsed} ms`);
  });

  test("an entry whose position is of another grade fails its first step, and the batch with it", {
    timeout: LONG,
  }, async () => {
    const batch = await run("bead_bus2.levels_make", {
      entries: [
        { artwork: artworks.p1, position: 1 },
        { artwork: artworks.p4, position: 4 },
      ],
      seed: 5,
      seed_budget: 8,
      target_grade: "intro",
    });
    expect(batch.state).toBe("FAILED");
    expect(batch.failure).toMatchObject({ code: "BEAD_BUS2_TARGET_GRADE_MISMATCH", retryable: false });
    expect(batch.failure.detail).toContain("entry:1");
    const [entry] = await query<{ id: string }>(
      "SELECT id FROM jobs.jobs WHERE parent_job_id = $1 AND call_key = 'entry:1'",
      [batch.id],
    );
    const failed = await settled(entry?.id as string);
    expect(failed.failure.detail).toMatch(/^目标档位为 入门（intro），第 4 关的曲线行是 p4：休闲/);
    expect(await query("SELECT id FROM jobs.jobs WHERE parent_job_id = $1", [entry?.id])).toEqual([]);
  });

  test("a casual level made on its own carries its report", { timeout: LONG }, async () => {
    const started = Date.now();
    const done = await run("bead_bus2.level_make", { artwork: artworks.p4, position: 4, seed: 9 });
    const elapsed = Date.now() - started;
    expect(done.state, JSON.stringify(done.failure)).toBe("SUCCEEDED");
    const id = done.result.items[0].item_id as string;
    const item = await itemOf(id);
    expect(item).toMatchObject({ product_id: "level", attributes: { curve_key: "p4", wait_capacity: 3, seed: 9 } });
    const report = await call("GET", `/items/${id}/report`);
    expect(report.headers["content-type"]).toContain(REPORT_MEDIA_TYPE);
    const blocks = JSON.parse(report.raw.toString("utf8")).blocks as Json[];
    expect(blocks.map((b) => b.title)).toEqual(["目标", "结论", "选中候选", "候选", "停止原因", "选中理由"]);
    const [, conclusion, , , stop] = blocks as [Json, Json, Json, Json, Json];
    console.info(
      `bead-bus2 harness: casual level in ${elapsed} ms, tier_hit ${item.attributes.tier_hit}, ${JSON.stringify(conclusion.entries)} ${JSON.stringify(stop.entries)}`,
    );
    expect(item.attributes.tier_hit, JSON.stringify(conclusion.entries)).toBe(true);
    expect(item.grade).toBe("casual");
    levels[3] = id;
  });

  test("a challenge level (c3, up to 4 columns, wait capacity 2) on the default seed budget", {
    timeout: LONG,
  }, async () => {
    const started = Date.now();
    const done = await run("bead_bus2.level_make", { artwork: artworks.c3, position: 11, seed: 9 });
    const elapsed = Date.now() - started;
    expect(done.state, JSON.stringify(done.failure)).toBe("SUCCEEDED");
    const id = done.result.items[0].item_id as string;
    const item = await itemOf(id);
    expect(item).toMatchObject({ product_id: "level", attributes: { curve_key: "c3", wait_capacity: 2 } });
    expect(item.grade === "challenge").toBe(item.attributes.tier_hit);
    const blocks = JSON.parse((await call("GET", `/items/${id}/report`)).raw.toString("utf8")).blocks as Json[];
    const [, conclusion, , , stop] = blocks as [Json, Json, Json, Json, Json];
    console.info(
      `bead-bus2 harness: challenge level in ${elapsed} ms, ${item.attributes.columns} columns ${item.attributes.cars} cars, exact ${item.attributes.readings_exact} states ${item.attributes.states}, ${JSON.stringify(conclusion.entries)} ${JSON.stringify(stop.entries)}`,
    );
  });

  test("resubmitting the batch makes the same levels (explicit seeds)", { timeout: LONG }, async () => {
    const again = await run("bead_bus2.levels_make", batchParams);
    expect(again.state).toBe("SUCCEEDED");
    const before = await shaOf(batchSelected);
    const after = await shaOf(again.result.selected);
    expect(again.result.selected.map((id: string) => after[id])).toEqual(batchSelected.map((id) => before[id]));
  });
});

describe("curve allocation and export", () => {
  let albumId: string;
  const etag = async () => (await call("GET", `/albums/${albumId}`)).headers.etag as string;

  test("the level curve fills four cells in curve order; the album is published", { timeout: LONG }, async () => {
    const created = await call("POST", "/albums", {
      name: "小房子",
      slots: [{ name: "第一章", requirements: [{ product_id: "level", count: 4 }] }],
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    albumId = created.body.id;
    const submitted = await call(
      "POST",
      `/albums/${albumId}:allocate`,
      { mode: "EMPTY_ONLY" },
      { "if-match": await etag() },
    );
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(202);
    const allocation = await settled(submitted.body.id);
    expect(allocation.state, JSON.stringify(allocation.failure)).toBe("SUCCEEDED");
    expect(allocation.basis).toMatchObject({ allocator: "level_curve" });
    const applied = await call(
      "POST",
      `/albums/${albumId}:apply-plan`,
      { job_id: allocation.id },
      { "if-match": await etag() },
    );
    expect(applied.status, JSON.stringify(applied.body)).toBe(200);
    const cells = (await call("GET", `/albums/${albumId}/cells`)).body.cells as Json[];
    const placed = await Promise.all(cells.map(async (c) => (await itemOf(c.item.id)).attributes.curve_key));
    expect(placed).toEqual(["p1", "p2", "p3", "p4"]);
    const published = await call("POST", `/albums/${albumId}:publish`, undefined, { "if-match": await etag() });
    expect(published.status, JSON.stringify(published.body)).toBe(200);
  });

  test("the delivery package: manifest, published levels and rule vectors; two exports are byte-identical", {
    timeout: LONG,
  }, async () => {
    const exportOnce = async () => {
      const submitted = await call("POST", `/albums/${albumId}:export`, { format: "bead-bus2.levels" });
      expect(submitted.status, JSON.stringify(submitted.body)).toBe(202);
      const job = await settled(submitted.body.id);
      expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
      const file = job.result.files[0];
      expect(file.name).toBe("小房子.bead-bus2.levels.zip");
      const download = await app.inject({
        method: "GET",
        url: `/api/games/${GAME}/jobs/${job.id}/files/${encodeURIComponent(file.name)}`,
        headers: HOST,
      });
      expect(download.statusCode).toBe(200);
      return download.rawPayload;
    };
    const first = await exportOnce();
    const second = await exportOnce();
    expect(Buffer.compare(first, second)).toBe(0);
    const entries = readZip(new Uint8Array(first));
    expect(Object.keys(entries).sort()).toEqual([
      "level-0001.json",
      "level-0002.json",
      "level-0003.json",
      "level-0004.json",
      "manifest.json",
      "rules-0001.json",
      "rules-0002.json",
      "rules-0003.json",
      "rules-0004.json",
    ]);
    const manifest = JSON.parse(new TextDecoder().decode(entries["manifest.json"]));
    expect(manifest.levels.map((l: Json) => [l.curve_key, l.tier, l.wait_capacity])).toEqual([
      ["p1", "intro", 4],
      ["p2", "intro", 4],
      ["p3", "intro", 4],
      ["p4", "casual", 3],
    ]);
    const published = JSON.parse(new TextDecoder().decode(entries["level-0004.json"]));
    expect(published).not.toHaveProperty("witness");
    const vector = JSON.parse(new TextDecoder().decode(entries["rules-0004.json"]));
    expect(vector.steps.at(-1).win).toBe(true);
  });
});
