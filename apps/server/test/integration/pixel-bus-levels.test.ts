// pixel-bus 主链路在装配好的宿主上（PostgreSQL + MinIO，worker 与线程池在本进程）：导入两张 17×18 画作（免费、确定）
// → 按规格预设批量出关（显式种子，`select: ALL`）与单关出关（`candidates = 1`；规格不合法时根失败、不派子
// Job）→ 条件分配 → 发布 → 导出两次字节相同。`level_build` / `level_measure` 子 Job 走真实 worker 与 `jobs.compute`
// 队列；批量按显式种子重新提交得到同样的关卡。编排细节（分波、只有精测能命中、失败语义）在游戏的 unit 测。
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { pixelBusGame } from "@erp4/game-pixel-bus/module";
import type { ItemsService } from "@erp4/mod-items";
import type { HttpServer } from "@erp4/platform";
import { runInContext } from "@erp4/platform";
import { REPORT_MEDIA_TYPE } from "@erp4/sdk";
import { attachPngTrace } from "@erp4/sdk/png/trace";
import { waitUntil } from "@erp4/testkit/jobs";
import { zipSync } from "fflate";
import { afterAll, beforeAll, expect, test } from "vitest";
import { readZip } from "./albums-harness.ts";
import { HOST, type HostHarness, openHostHarness } from "./host-harness.ts";

const GAME = "pixel-bus";
// 放宽用例超时的理由（ADR-0037 §1）：出关在真实 worker 里搜索并精测，一个用例要跑几分钟，超出 integration 默认的 60 秒。
const LONG = 300_000;
let harness: HostHarness;
let app: HttpServer;

beforeAll(async () => {
  harness = await openHostHarness({ games: [pixelBusGame] });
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

/** 两张 17×18 画作：一格一像素的调色板 PNG，经「导入关卡画作」免费、确定地入库。 */
const PICTURES = [
  ["小猫", "pixel-bus-cat-17x18.png"],
  ["热气球", "pixel-bus-balloon-17x18.png"],
] as const;
const fixturePng = (file: string) => readFileSync(new URL(`../fixtures/${file}`, import.meta.url)).toString("base64");

test("a batch of external pictures lands one item each, reviewed independently and blocked until approved", async () => {
  const entries = PICTURES.map(([title, file], i) => {
    const bytes = Buffer.from(fixturePng(file), "base64");
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const dims = { width: 17, height: 18 };
    const marked = attachPngTrace(bytes, {
      format: "bead-output@1",
      source: { id: `external-${i}`, sha256 },
      sha256,
      revision: `r${i}`,
      digest: sha256,
      engine: "fixture",
      recipe: "exact-grid",
      settings: { fit: "cover", maxColors: 8, outline: 0 },
      board: { width: 18, height: 18 },
      frame: { x: 0, y: 0, ...dims },
      selection: { x: 1, y: 0, ...dims },
    });
    return { title, image: Buffer.from(marked).toString("base64") };
  });
  const type = "pixel_bus.art_import_batch";
  const refused = await call("POST", "/jobs", {
    type,
    params: { entries: [entries[0], { title: "坏图", image: "AAAA" }] },
  });
  expect(refused.status).toBe(422);
  expect(refused.body.errors[0].pointer).toBe("/params/entries/1/image");
  const done = await run(type, { entries, source: "外部工具" });
  expect(done.state, JSON.stringify(done.failure)).toBe("SUCCEEDED");
  const ids = done.result.selected as string[];
  expect(ids).toHaveLength(entries.length);
  for (const [i, id] of ids.entries()) {
    const item = await itemOf(id);
    expect(item.review.status).toBe("PENDING");
    expect(item.sources).toEqual([]);
    // 外部标记只进报告，原件仍是同一张图。
    expect((await call("GET", `/items/${id}/content`)).raw.toString("base64")).toBe(fixturePng(PICTURES[i]?.[1] ?? ""));
    const blocked = await call("POST", "/jobs", {
      type: "pixel_bus.level_make",
      params: { artwork: id, spec: "starter" },
    });
    expect(blocked.body.code).toBe("ITEM_NOT_APPROVED");
  }
  expect((await call("PUT", `/items/${ids[0]}/review`, { status: "REJECTED", revision: 0 })).status).toBe(204);
  expect((await itemOf(String(ids[1]))).review.status).toBe("PENDING");
});

test("a PNG ZIP uses the existing batch, rejects a named bad picture before admission and keeps each item pending", async () => {
  const type = "pixel_bus.art_import_batch";
  const files = Object.fromEntries(
    PICTURES.map(([title, file], index) => [`${title}--work-${index}.png`, Buffer.from(fixturePng(file), "base64")]),
  );
  const params = (entries: Record<string, Uint8Array>) => ({
    archive: Buffer.from(zipSync(entries, { level: 0 })).toString("base64"),
    source: "测试图册",
  });
  const bad = await call("POST", "/jobs", { type, params: params({ ...files, "坏图.png": new Uint8Array([1]) }) });
  expect(bad.status).toBe(422);
  expect(JSON.stringify(bad.body.errors)).toContain("坏图.png");
  const done = await run(type, params(files));
  expect(done.state, JSON.stringify(done.failure)).toBe("SUCCEEDED");
  const ids = done.result.selected as string[];
  expect(ids).toHaveLength(PICTURES.length);
  for (const [index, [title, file]] of PICTURES.entries()) {
    const item = await itemOf(String(ids[index]));
    expect(item.review.status).toBe("PENDING");
    expect(item.attributes.title).toBe(title);
    expect((await call("GET", `/items/${ids[index]}/content`)).raw.toString("base64")).toBe(fixturePng(file));
  }
});

test("studio crop uses the same tools and jobs, keeps immutable parent links, approval and restricted usage", async () => {
  const image = fixturePng(PICTURES[0][1]);
  const frame = { x: 0, y: 0, size: "s17x18" };
  const archive = Buffer.from(zipSync({ "cat.png": Buffer.from(image, "base64") })).toString("base64");
  const unpacked = await call("POST", "/tools/art_unpack:call", { input: { archive } });
  expect(unpacked.body.output.entries).toEqual([{ name: "cat.png", title: "cat", image }]);
  const preview = await call("POST", "/tools/art_crop_candidates:call", { input: { image, ...frame, suggest: true } });
  expect(preview.body.output.problems).toEqual([]);
  const type = "pixel_bus.art_process";
  const local = { ...frame, image, title: "本地预览", source: "测试", usage: "benchmark" };
  expect((await call("POST", "/jobs?validate_only=true", { type, params: local })).status).toBe(422);
  const trial = await run(type, { ...local, usage: "experiment" });
  expect(trial.state, JSON.stringify(trial.failure)).toBe("SUCCEEDED");
  expect((await itemOf(trial.result.items[0].item_id)).attributes.usage).toBe("experiment");
  const form = new FormData();
  form.append(
    "metadata",
    JSON.stringify({
      product_id: "source_artwork",
      attributes: { name: "母版", usage: "benchmark" },
      sources: [],
      import_key: randomUUID(),
    }),
  );
  form.append("content", new Blob([Buffer.from(image, "base64")], { type: "image/png" }), "sample.png");
  const request = new Request("http://localhost", { method: "POST", body: form });
  const contentType = request.headers.get("content-type");
  if (!contentType) throw Error("Missing form content type");
  const imported = await app.inject({
    method: "POST",
    url: `/api/games/${GAME}/items:import`,
    headers: { ...HOST, "x-client": "WORKBENCH", "content-type": contentType },
    payload: Buffer.from(await request.arrayBuffer()),
  });
  expect(imported.statusCode, imported.body).toBe(201);
  const painting = imported.json().id;
  expect((await call("PUT", `/items/${painting}/review`, { status: "APPROVED", revision: 0 })).status).toBe(204);
  const first = await run(type, { ...frame, painting, title: "母版取景" });
  expect(first.state, JSON.stringify(first.failure)).toBe("SUCCEEDED");
  const parent = first.result.items[0].item_id;
  expect(await itemOf(parent)).toMatchObject({
    attributes: { usage: "benchmark" },
    review: { status: "PENDING" },
    sources: [{ role: "painting", item: { id: painting } }],
  });
  const entry = { ...frame, parent, title: "再取景" };
  expect(await call("POST", "/jobs?validate_only=true", { type, params: entry })).toMatchObject({
    status: 422,
    body: { code: "ITEM_NOT_APPROVED" },
  });
  expect((await call("PUT", `/items/${parent}/review`, { status: "APPROVED", revision: 0 })).status).toBe(204);
  expect((await call("POST", "/jobs", { type, params: { ...entry, usage: "production" } })).status).toBe(422);
  const batch = await run(`${type}_batch`, { entries: [entry] });
  expect(batch.state, JSON.stringify(batch.failure)).toBe("SUCCEEDED");
  const child = batch.result.selected[0];
  expect(child).not.toBe(parent);
  const result = await itemOf(child);
  expect(result).toMatchObject({
    attributes: { usage: "benchmark", chain: "art_process" },
    review: { status: "PENDING" },
    sources: [{ role: "parent", item: { id: parent } }],
  });
  expect((await itemOf(parent)).review.status).toBe("APPROVED");
  const data = (await call("GET", `/items/${child}/content`)).raw.toString("base64");
  expect((await call("POST", "/tools/artwork_decode:call", { input: { data } })).body.output.rows).toEqual(
    preview.body.output.rows,
  );
});

test("an imported rival picture is reviewed like any other but never makes a production level", async () => {
  const [title, file] = PICTURES[0];
  const done = await run("pixel_bus.art_import", {
    image: fixturePng(file),
    title,
    usage: "benchmark",
    source: "对照夹具",
  });
  expect(done.state, JSON.stringify(done.failure)).toBe("SUCCEEDED");
  const id = done.result.items[0].item_id;
  const item = await itemOf(id);
  expect(item).toMatchObject({ attributes: { usage: "benchmark" }, review: { status: "PENDING" } });
  expect((await call("PUT", `/items/${id}/review`, { status: "APPROVED", revision: 0 })).status).toBe(204);
  const refused = await run("pixel_bus.level_make", { artwork: id, spec: "starter", usage: "production" });
  expect(refused).toMatchObject({ state: "FAILED", failure: { code: "PIXEL_BUS_USAGE_NOT_ALLOWED" } });
});

async function importPictures(): Promise<string[]> {
  const artworks: string[] = [];
  for (const [title, file] of PICTURES) {
    const done = await run("pixel_bus.art_import", {
      image: fixturePng(file),
      title,
      source: "设计包画作（测试夹具）",
    });
    expect(done.state, `${title}: ${JSON.stringify(done.failure)}`).toBe("SUCCEEDED");
    const id = done.result.items[0].item_id;
    const initial = await itemOf(id);
    expect(initial.review).toEqual({ status: "PENDING", revision: 0, note: null, tags: [] });
    const params = { artwork: id, spec: "starter" };
    for (const [type, input] of [
      ["pixel_bus.level_make", params],
      ["pixel_bus.levels_make", { entries: [params], seed: 5, candidates: 2 }],
    ] as const) {
      const blocked = await call("POST", "/jobs", { type, params: input });
      expect(blocked.status, JSON.stringify(blocked.body)).toBe(422);
      expect(blocked.body.code).toBe("ITEM_NOT_APPROVED");
    }
    const path = `/items/${id}/review`;
    const sha = await shaOf([id]);
    const decided = await call("PUT", path, { status: "APPROVED", revision: initial.review.revision });
    expect(decided.status, JSON.stringify(decided.body)).toBe(204);
    expect((await itemOf(id)).review.status).toBe("APPROVED");
    expect(await shaOf([id])).toEqual(sha);
    artworks.push(id);
  }
  return artworks;
}

async function makeBatch(artworks: string[]) {
  const batchParams = {
    entries: artworks.map((artwork) => ({ artwork, spec: "starter" })),
    seed: 5,
    candidates: 2,
  };
  const started = Date.now();
  const batch = await run("pixel_bus.levels_make", batchParams);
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
    expect(e.params).toMatchObject({ spec: "starter", seed: expect.any(Number), candidates: 2, count: 1 });
  const batchSelected = batch.result.selected as string[];
  expect(batchSelected).toHaveLength(2);
  for (const [i, id] of batchSelected.entries()) {
    const item = await itemOf(id);
    expect(item).toMatchObject({
      product_id: "level",
      attributes: {
        spec_key: "starter",
        size: "s17x18",
        seed: entries[i]?.params.seed,
        mech_total: 0,
        readings_exact: true,
      },
    });
    expect(typeof item.attributes.spec_hit).toBe("boolean");
  }
  // Every entry ran one build child per candidate and its measure children on the CPU queue.
  const children = await query<{ type: string; n: number }>(
    "SELECT c.type, count(*)::int AS n FROM jobs.jobs c JOIN jobs.jobs e ON c.parent_job_id = e.id WHERE e.parent_job_id = $1 GROUP BY c.type ORDER BY c.type",
    [batch.id],
  );
  expect(children.map((c) => c.type)).toEqual(["pixel_bus.level_build", "pixel_bus.level_measure"]);
  expect(children.find((c) => c.type === "pixel_bus.level_build")?.n).toBe(4);
  const queues = await query<{ queue_name: string }>(
    `SELECT DISTINCT w.queue_name FROM dbos.workflow_status w
       JOIN jobs.attempts a ON a.id::text = w.workflow_uuid JOIN jobs.jobs c ON c.id = a.job_id
       WHERE c.type IN ('pixel_bus.level_build', 'pixel_bus.level_measure')`,
  );
  expect(queues.map((q) => q.queue_name)).toEqual(["jobs.compute"]);
  console.info(`pixel-bus harness: batch of 2 levels × 2 candidates in ${elapsed} ms`);
  return { batchParams, batchSelected };
}

async function remeasure(artworks: string[], batchSelected: string[]) {
  const id = batchSelected[0] as string;
  const before = await itemOf(id);
  const params = { measured_from: id, artwork: artworks[0] };
  const wrong = await run("pixel_bus.level_remeasure", { ...params, artwork: artworks[1] });
  expect(wrong.state).toBe("FAILED");
  expect(JSON.stringify(wrong.failure)).toContain("PIXEL_BUS_ARTWORK_NOT_ADMITTED");
  const result = await run("pixel_bus.level_remeasure", params);
  expect(result.state, JSON.stringify(result.failure)).toBe("SUCCEEDED");
  const newId = result.result.items[0].item_id as string;
  expect(newId).not.toBe(id);
  const hashes = await shaOf([id, newId]);
  expect(hashes[id]).toMatch(/^[a-f0-9]{64}$/);
  expect(hashes[newId]).toBe(hashes[id]);
  const measured = await itemOf(newId);
  expect(measured.attributes).toMatchObject({
    spec_hit: before.attributes.spec_hit,
    spec_digest: before.attributes.spec_digest,
    win_wins: expect.any(Number),
    win_games: expect.any(Number),
  });
  expect(measured.attributes.win_rate).toBe(measured.attributes.win_wins / measured.attributes.win_games);
  expect(measured.sources).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ role: "artwork", item: expect.objectContaining({ id: artworks[0] }) }),
      expect.objectContaining({ role: "measured_from", item: expect.objectContaining({ id }) }),
    ]),
  );
  expect((await itemOf(id)).attributes).toEqual(before.attributes);
}

async function makeWithConfig(artworks: string[]) {
  const started = Date.now();
  const done = await run("pixel_bus.level_make", {
    artwork: artworks[0],
    spec: "regular",
    seed: 9,
    candidates: 1,
    config: { stop: { evaluations: 1 }, games: { quick: 12, extra: 16 } },
  });
  const elapsed = Date.now() - started;
  expect(done.state, JSON.stringify(done.failure)).toBe("SUCCEEDED");
  // 按工作台打开详情的实际接口核对执行证据，不能只验证 SDK 声明。
  const types = await call("GET", "/job-types?page_size=200");
  const plan = types.body.items.find((j: Json) => j.type === done.type);
  expect(plan.steps.map((step: Json) => step.key)).toEqual(expect.arrayContaining(["admit", "pick", "emit"]));
  const attempts = await call("GET", `/jobs/${done.id}/attempts`);
  const recorded = attempts.body.items[0].steps.map((s: Json) => s.name);
  expect(recorded).toEqual(expect.arrayContaining(["admit", "pick", "emit"]));
  const direct = await call("GET", `/jobs?parent_job_id=${done.id}&visibility=PUBLIC&visibility=INTERNAL`);
  const childTypes = plan.child_types;
  expect(direct.body.items).toHaveLength(done.child_count);
  for (const job of direct.body.items) expect(childTypes).toContain(job.type);
  const children = await query<{ type: string; call_key: string; params: Json; result: Json }>(
    "SELECT type, call_key, params, result FROM jobs.jobs WHERE parent_job_id = $1 ORDER BY call_key",
    [done.id],
  );
  expect(children).toMatchObject([
    {
      type: "pixel_bus.level_build",
      call_key: "build:0",
      params: {
        model: { name: "l2", quick: 12, extra: 16 },
        config: { stop: { evaluations: 1 } },
      },
    },
    {
      type: "pixel_bus.level_measure",
      call_key: "measure:0",
      params: { model: { name: "l2" }, dock_limit: 4 },
    },
  ]);
  const id = done.result.items[0].item_id as string;
  const item = await itemOf(id);
  const measured = children.find((child) => child.type === "pixel_bus.level_measure")?.result.readings.l2;
  expect(measured).toMatchObject({ wins: expect.any(Number), games: expect.any(Number) });
  expect(item).toMatchObject({
    product_id: "level",
    attributes: { spec_key: "regular", seed: 9, win_wins: measured.wins, win_games: measured.games },
  });
  expect(item.attributes.win_rate).toBe(measured.wins / measured.games);
  expect(item.attributes.title).toMatch(/ · 常规$/);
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
  const config = (blocks[7]?.blocks as Json[] | undefined)?.find((b) => b.kind === "SECTION" && b.title === "生效配置");
  expect(config).toMatchObject({ collapsed: true });
  expect(config?.blocks[0]).toMatchObject({
    kind: "TABLE",
    columns: [
      { key: "category", label: "类别", format: "TAG", tags: ["组件", "配置参数", "任务参数", "内部超参数"] },
      { key: "label", label: "项目" },
      { key: "value", label: "值" },
    ],
  });
  console.info(`pixel-bus harness: regular level, 1 candidate in ${elapsed} ms, spec_hit ${item.attributes.spec_hit}`);
}

async function replayBatch(batchParams: Json, batchSelected: string[]) {
  const again = await run("pixel_bus.levels_make", batchParams);
  expect(again.state).toBe("SUCCEEDED");
  const before = await shaOf(batchSelected);
  const after = await shaOf(again.result.selected);
  expect(again.result.selected.map((id: string) => after[id])).toEqual(batchSelected.map((id) => before[id]));
}

async function allocateAndPublish() {
  const created = await call("POST", "/albums", {
    name: "小房子",
    exporter: "pixel-bus.client",
    slots: [
      {
        name: "第一章",
        requirements: [{ product_id: "level", count: 1 }],
        spec: { sizes: ["s17x18"], mechanisms: { freeze: { max: 0 } } },
      },
    ],
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const albumId = created.body.id as string;
  const etag = async () => (await call("GET", `/albums/${albumId}`)).headers.etag as string;
  const submitted = await call(
    "POST",
    `/albums/${albumId}:allocate`,
    { mode: "EMPTY_ONLY" },
    { "if-match": await etag() },
  );
  expect(submitted.status, JSON.stringify(submitted.body)).toBe(202);
  const allocation = await settled(submitted.body.id);
  expect(allocation.state, JSON.stringify(allocation.failure)).toBe("SUCCEEDED");
  expect(allocation.basis).toMatchObject({ allocator: "level_requirements" });
  const applied = await call(
    "POST",
    `/albums/${albumId}:apply-plan`,
    { job_id: allocation.id },
    { "if-match": await etag() },
  );
  expect(applied.status, JSON.stringify(applied.body)).toBe(200);
  const cells = (await call("GET", `/albums/${albumId}/cells`)).body.cells as Json[];
  const placed = await itemOf(cells[0]?.item.id);
  expect(placed.attributes.size).toBe("s17x18");
  expect(placed.attributes.mech_freeze).toBe(0);
  const review = await call("GET", `/albums/${albumId}/cells`);
  expect(review.body.review_album.notes).toEqual([]);
  const published = await call("POST", `/albums/${albumId}:publish`, undefined, {
    "if-match": JSON.stringify(review.body.review_digest),
  });
  expect(published.status, JSON.stringify(published.body)).toBe(202);
  const release = await settled(published.body.id);
  expect(release.state, JSON.stringify(release.failure)).toBe("SUCCEEDED");
  const publishedCells = (await call("GET", `/albums/${albumId}/cells`)).body.cells as Json[];
  expect(publishedCells.map((c) => [c.slot_id, c.id, c.item.id])).toEqual(
    cells.map((c) => [c.slot_id, c.id, c.item.id]),
  );
  expect(release.result.archives.map((a: Json) => a.format)).toEqual(["pixel-bus.client"]);
  return albumId;
}

async function assertDownloads(albumId: string) {
  const exportOnce = async (format: string) => {
    const submitted = await call("POST", `/albums/${albumId}:export`, { format });
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(202);
    const job = await settled(submitted.body.id);
    expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
    const file = job.result.files[0];
    expect(file.name).toBe(`小房子.${format}.zip`);
    const download = await app.inject({
      method: "GET",
      url: `/api/games/${GAME}/jobs/${job.id}/files/${encodeURIComponent(file.name)}`,
      headers: HOST,
    });
    expect(download.statusCode).toBe(200);
    return readZip(new Uint8Array(download.rawPayload));
  };
  const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);
  const first = await exportOnce("pixel-bus.client");
  const second = await exportOnce("pixel-bus.client");
  expect(Object.keys(first).sort()).toEqual([
    "level-0001.json",
    "level.schema.json",
    "manifest.json",
    "manifest.schema.json",
  ]);
  for (const name of Object.keys(first)) expect(text(first[name])).toBe(text(second[name]));
  const manifest = JSON.parse(text(first["manifest.json"]));
  expect(manifest.format).toBe("pixel-bus-pack@4");
  expect(Object.keys(manifest).sort()).toEqual(["album", "format", "levels", "receiver_digest", "rules_version"]);
  expect(manifest.levels.map((l: Json) => l.size)).toEqual(["s17x18"]);
  expect(JSON.parse(text(first["level-0001.json"]))).not.toHaveProperty("witness");
}

// 同一份合法关卡原件可以尚未精测；通过正式 Items 合同建件，保留内容校验与来源引用。
async function assertUnmeasuredReview(sourceId: string, artwork: string) {
  const items = harness.host.assembled.services.get("items") as ItemsService;
  const [source] = await harness.database.transaction((tx) => items.facts(tx, GAME, [sourceId]));
  if (source === undefined) throw Error("source level is missing");
  const attributes = { ...source.attributes };
  for (const name of ["win_wins", "win_games", "win_rate"]) delete attributes[name];
  // 独立模型版本让其他场景的已精测库存无法替代这一份未精测件。
  const version = Number(attributes.difficulty_model_version) + 1;
  attributes.difficulty_model_version = version;
  const [unmeasured] = await runInContext({ request_id: randomUUID(), source: "CLI", game_id: GAME }, () =>
    harness.database.transaction((tx) =>
      items.createItems(tx, {
        game_id: GAME,
        product_id: "level",
        producer_job_id: null,
        items: [
          {
            attributes,
            content: source.content,
            report: null,
            sources: [{ role: "artwork", position: null, item_id: artwork }],
            recommended: true,
          },
        ],
      }),
    ),
  );
  expect(unmeasured).toEqual(expect.any(String));

  const createAndAllocate = async (name: string, spec: Json) => {
    const created = await call("POST", "/albums", {
      name,
      exporter: "pixel-bus.client",
      slots: [{ name: "第一关", requirements: [{ product_id: "level", count: 1 }], spec }],
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const albumId = created.body.id as string;
    const accepted = await call(
      "POST",
      `/albums/${albumId}:allocate`,
      { mode: "EMPTY_ONLY" },
      {
        "if-match": created.headers.etag as string,
      },
    );
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(202);
    const allocation = await settled(accepted.body.id);
    expect(allocation.state, JSON.stringify(allocation.failure)).toBe("SUCCEEDED");
    return { albumId, allocation };
  };
  const restricted = await createAndAllocate("要求精测", {
    sizes: ["s17x18"],
    difficulty: { model: attributes.difficulty_model, version, win_rate: { min: 0, max: 1 } },
  });
  expect(restricted.allocation.result.assignments).toEqual([
    expect.objectContaining({
      item_id: null,
      empty_reason: expect.objectContaining({ code: "LEVEL_CONDITIONS_UNMET" }),
    }),
  ]);
  const allowed = await createAndAllocate("无需精测", { sizes: ["s17x18"] });
  expect(allowed.allocation.result.assignments).toEqual([
    expect.objectContaining({ item_id: unmeasured, empty_reason: null }),
  ]);
  const applied = await call(
    "POST",
    `/albums/${allowed.albumId}:apply-plan`,
    { job_id: allowed.allocation.id },
    {
      "if-match": (await call("GET", `/albums/${allowed.albumId}`)).headers.etag as string,
    },
  );
  expect(applied.status, JSON.stringify(applied.body)).toBe(200);
  const review = await call("GET", `/albums/${allowed.albumId}/cells`);
  expect(review.body.review_album.notes).toEqual([{ cell_id: review.body.cells[0].id, message: "未完成精测" }]);
  const accepted = await call("POST", `/albums/${allowed.albumId}:publish`, undefined, {
    "if-match": JSON.stringify(review.body.review_digest),
  });
  expect(accepted.status, JSON.stringify(accepted.body)).toBe(202);
  const released = await settled(accepted.body.id);
  expect(released.state, JSON.stringify(released.failure)).toBe("SUCCEEDED");
  expect(released.result.archives.map((archive: Json) => archive.format)).toEqual(["pixel-bus.client"]);
  const after = await call("GET", `/albums/${allowed.albumId}/cells`);
  expect(after.body.cells[0].item.id).toBe(unmeasured);
  expect(after.body.review_album.notes).toEqual(review.body.review_album.notes);
}

// 导入、生产、重测与交付属于同一个连续场景，前一步产物通过参数显式交给下一步。
test("imported artworks build and remeasure reproducibly, then allocate, publish and download a client album", {
  timeout: LONG,
}, async () => {
  const artworks = await importPictures();
  const { batchParams, batchSelected } = await makeBatch(artworks);
  await remeasure(artworks, batchSelected);
  await makeWithConfig(artworks);
  await replayBatch(batchParams, batchSelected);
  const albumId = await allocateAndPublish();
  await assertDownloads(albumId);
  await assertUnmeasuredReview(batchSelected[0] as string, artworks[0] as string);
});

test("an unknown named spec is rejected before any Job is created", async () => {
  const before = await query("SELECT count(*)::int AS n FROM jobs.jobs");
  const response = await call("POST", "/jobs", {
    type: "pixel_bus.level_make",
    params: { artwork: randomUUID(), spec: "not-a-spec", seed: 9 },
  });
  expect(response.status).toBe(422);
  expect(response.body).toMatchObject({ code: "VALIDATION_FAILED" });
  expect(await query("SELECT count(*)::int AS n FROM jobs.jobs")).toEqual(before);
});
