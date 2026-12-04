// bead-bus2 主链路在装配好的宿主上（PostgreSQL + MinIO，worker 与线程池在本进程）：主题 → 17×18 画作（假供应商
// fake-multi）→ 按规格预设批量出关（显式种子，`select: ALL`）与单关出关（`candidates = 1`；规格不合法时根失败、不派子
// Job）→ 曲线分配 → 发布 → 导出两次字节相同。`level_build` / `level_measure` 子 Job 走真实 worker 与 `jobs.compute`
// 队列；批量按显式种子重新提交得到同样的关卡。编排细节（分波、只有精测能命中、失败语义）在游戏的 unit 测。
import { beadBus2Game } from "@erp4/game-bead-bus2/module";
import type { HttpServer } from "@erp4/platform";
import { REPORT_MEDIA_TYPE } from "@erp4/sdk";
import { waitUntil } from "@erp4/testkit/jobs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { readZip } from "./albums-harness.ts";
import { HOST, type HostHarness, openHostHarness } from "./host-harness.ts";

const GAME = "bead-bus2";
// 放宽用例超时的理由（ADR-0037 §1）：出关在真实 worker 里搜索并精测，一个用例要跑几分钟，超出 integration 默认的 60 秒。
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

const THEMES = [
  ["小房子", "a small house with a red roof, yellow walls and a brown door"],
  ["红苹果", "a red apple with one green leaf"],
] as const;
const artworks: string[] = [];
const levels: string[] = [];
let batchParams: Json;
let batchSelected: string[] = [];

test("the FAKE providers (fake-multi, fake-schema), two themes and one 17×18 artwork each", {
  timeout: LONG,
}, async () => {
  const current = await call("GET", "/image-settings");
  const saved = await call(
    "PUT",
    "/image-settings",
    { provider: "FAKE", default_model: "fake-multi" },
    { "if-match": current.headers.etag as string },
  );
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  // art_generate expands its prompt first (B2-0005 §3.2): the free fake-schema text model.
  const text = await call("GET", "/text-settings");
  const savedText = await call(
    "PUT",
    "/text-settings",
    { provider: "FAKE", default_model: "fake-schema" },
    { "if-match": text.headers.etag as string },
  );
  expect(savedText.status, JSON.stringify(savedText.body)).toBe(200);
  for (const [title, subject] of THEMES) {
    const recorded = await run("bead_bus2.theme_record", {
      title,
      subject_zh: title,
      subject_en: subject,
      kind: "object",
      category: "item",
    });
    expect(recorded.state, JSON.stringify(recorded.failure)).toBe("SUCCEEDED");
    const done = await run("bead_bus2.art_generate", { theme: recorded.result.items[0].item_id, size: "s17x18" });
    expect(done.state, `${title}: ${JSON.stringify(done.failure)}`).toBe("SUCCEEDED");
    artworks.push(done.result.items[0].item_id);
  }
});

describe("level making", () => {
  test("a batch by spec preset: one level_make per entry, explicit seeds, build and measure children on jobs.compute", {
    timeout: LONG,
  }, async () => {
    batchParams = {
      entries: artworks.map((artwork) => ({ artwork, spec: "easy" })),
      seed: 5,
      candidates: 4,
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
    ]);
    for (const e of entries)
      expect(e.params).toMatchObject({ spec: "easy", seed: expect.any(Number), candidates: 4, count: 1 });
    batchSelected = batch.result.selected;
    expect(batchSelected).toHaveLength(2);
    for (const [i, id] of batchSelected.entries()) {
      const item = await itemOf(id);
      expect(item).toMatchObject({
        product_id: "level",
        attributes: {
          spec_key: "easy",
          size: "s17x18",
          seed: entries[i]?.params.seed,
          layout: "peel_round_robin",
          mech_total: 0,
          readings_exact: true,
        },
      });
      expect(typeof item.attributes.spec_hit).toBe("boolean");
      levels[i] = id;
    }
    // Every entry ran one build child per candidate and its measure children on the CPU queue.
    const children = await query<{ type: string; n: number }>(
      "SELECT c.type, count(*)::int AS n FROM jobs.jobs c JOIN jobs.jobs e ON c.parent_job_id = e.id WHERE e.parent_job_id = $1 GROUP BY c.type ORDER BY c.type",
      [batch.id],
    );
    expect(children.map((c) => c.type)).toEqual(["bead_bus2.level_build", "bead_bus2.level_measure"]);
    expect(children.find((c) => c.type === "bead_bus2.level_build")?.n).toBe(8);
    const queues = await query<{ queue_name: string }>(
      `SELECT DISTINCT w.queue_name FROM dbos.workflow_status w
       JOIN jobs.attempts a ON a.id::text = w.workflow_uuid JOIN jobs.jobs c ON c.id = a.job_id
       WHERE c.type IN ('bead_bus2.level_build', 'bead_bus2.level_measure')`,
    );
    expect(queues.map((q) => q.queue_name)).toEqual(["jobs.compute"]);
    console.info(`bead-bus2 harness: batch of 2 levels × 4 candidates in ${elapsed} ms`);
  });

  test("the worker runs the configured search and keeps the precise L2 reading", { timeout: LONG }, async () => {
    const started = Date.now();
    const done = await run("bead_bus2.level_make", {
      artwork: artworks[0],
      spec: "regular",
      seed: 9,
      candidates: 1,
      config: { search: { name: "weighted" }, stop: { evaluations: 1 }, games: { quick: 12, extra: 16 } },
    });
    const elapsed = Date.now() - started;
    expect(done.state, JSON.stringify(done.failure)).toBe("SUCCEEDED");
    const children = await query<{ type: string; call_key: string; params: Json }>(
      "SELECT type, call_key, params FROM jobs.jobs WHERE parent_job_id = $1 ORDER BY call_key",
      [done.id],
    );
    expect(children).toMatchObject([
      {
        type: "bead_bus2.level_build",
        call_key: "build:0",
        params: {
          model: { name: "l2", quick: 12, extra: 16 },
          config: { search: { name: "weighted" }, stop: { evaluations: 1 } },
        },
      },
      {
        type: "bead_bus2.level_measure",
        call_key: "measure:0",
        params: { model: { name: "l2" }, dock_limit: 3 },
      },
    ]);
    const id = done.result.items[0].item_id as string;
    const item = await itemOf(id);
    expect(item).toMatchObject({ product_id: "level", attributes: { spec_key: "regular", seed: 9, win_games: 512 } });
    expect(item.attributes.title).toMatch(/ · 常规$/);
    expect(item.attributes).not.toHaveProperty("target_l2_win_rate");
    expect(item.attributes).not.toHaveProperty("ceiling_dock");
    const report = await call("GET", `/items/${id}/report`);
    expect(report.headers["content-type"]).toContain(REPORT_MEDIA_TYPE);
    const blocks = JSON.parse(report.raw.toString("utf8")).blocks as Json[];
    expect(blocks.map((b) => b.title)).toEqual([
      "结论",
      "① 准入",
      "② 底稿",
      "③ 摆机制",
      "④ 加难",
      "⑤ 精测",
      "⑥ 挑选",
      "⑦ 出件",
    ]);
    expect(blocks[0]?.blocks[0]).toMatchObject({
      kind: "TABLE",
      title: expect.stringMatching(/^规格「常规」 · 无机制 · (命中|未命中 · 偏易|未命中 · 偏难|无法确认)$/),
      columns: [
        { key: "metric", label: "验收项" },
        { key: "requirement", label: "规格要求" },
        { key: "measured", label: "成品精测" },
        { key: "verdict", label: "判定" },
      ],
    });
    expect(blocks[0]?.blocks[0]?.title.endsWith(" · 命中")).toBe(item.attributes.spec_hit);
    // 链路各步默认收起、标题后带一行结果（第一层提纲）；根种子在 ① 里再收起的「全部准入参数」中。
    for (const step of blocks.slice(1)) expect(step).toMatchObject({ collapsed: true, summary: expect.any(String) });
    const admission = blocks[1]?.blocks as Json[];
    const allParams = admission.find((b) => b.kind === "SECTION" && b.title === "全部准入参数与画作特征");
    expect(allParams).toMatchObject({ collapsed: true });
    expect(allParams?.blocks[0]?.rows).toContainEqual({ label: "根种子", value: "9" });
    expect(JSON.stringify(blocks)).toContain(" / 12 局");
    const config = (blocks[7]?.blocks as Json[] | undefined)?.find(
      (b) => b.kind === "SECTION" && b.title === "生效配置",
    );
    expect(config).toMatchObject({ collapsed: true });
    expect(config?.blocks[0]).toMatchObject({
      kind: "TABLE",
      columns: [
        { key: "category", label: "类别", format: "TAG", tags: ["组件", "配置参数", "任务参数", "内部超参数"] },
        { key: "label", label: "项目" },
        { key: "value", label: "值" },
      ],
    });
    console.info(
      `bead-bus2 harness: regular level, 1 candidate in ${elapsed} ms, spec_hit ${item.attributes.spec_hit}, grade ${item.grade}`,
    );
  });

  test("an unknown named spec is rejected before any Job is created", async () => {
    // 带机制的预设自 P2 起开放（`teach-freeze` 能出关），这里用已删除的旧预设名。
    const before = await query("SELECT count(*)::int AS n FROM jobs.jobs");
    const response = await call("POST", "/jobs", {
      type: "bead_bus2.level_make",
      params: { artwork: artworks[0], spec: "dock3", seed: 9 },
    });
    expect(response.status).toBe(422);
    expect(response.body).toMatchObject({ code: "VALIDATION_FAILED" });
    expect(await query("SELECT count(*)::int AS n FROM jobs.jobs")).toEqual(before);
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

  test("the level curve fills its first row (intro, 17×18) with an intro level; the album is published", {
    timeout: LONG,
  }, async () => {
    const grades = await Promise.all(levels.map(async (id) => (await itemOf(id)).grade));
    expect(grades).toContain("intro");
    const created = await call("POST", "/albums", {
      name: "小房子",
      slots: [{ name: "第一章", requirements: [{ product_id: "level", count: 1 }] }],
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
    const placed = await itemOf(cells[0]?.item.id);
    expect([placed.grade, placed.attributes.size]).toEqual(["intro", "s17x18"]);
    const published = await call("POST", `/albums/${albumId}:publish`, undefined, { "if-match": await etag() });
    expect(published.status, JSON.stringify(published.body)).toBe(200);
  });

  test("the delivery package: manifest, published level and rule vector; two exports are byte-identical", {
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
    expect(Object.keys(entries).sort()).toEqual(["level-0001.json", "manifest.json", "rules-0001.json"]);
    const manifest = JSON.parse(new TextDecoder().decode(entries["manifest.json"]));
    expect(manifest.levels.map((l: Json) => [l.size, l.tier])).toEqual([["s17x18", "intro"]]);
    const published = JSON.parse(new TextDecoder().decode(entries["level-0001.json"]));
    expect(published).not.toHaveProperty("witness");
    const vector = JSON.parse(new TextDecoder().decode(entries["rules-0001.json"]));
    expect(vector.steps.at(-1).win).toBe(true);
  });
});
