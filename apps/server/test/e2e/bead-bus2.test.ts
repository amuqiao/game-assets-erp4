// bead-bus2 主链路经真实进程（ADR-0037 §1，B2-0011 §4）：假供应商 fake-multi（If-Match）→ 预设主题 → 画作（两个生图
// 子 Job）→ 出关（编排根 + search / measure 子 Job，子 Job 类型登记在 `jobs.compute` 队列，由 worker 的线程池跑完）→
// 一册两关按难度曲线分配、应用、发布 → 导出 ZIP（清单、发布文件不带见证、规则核对向量）→ 试玩网关取数（W1–W3）与撤销后
// 404。只证明链路接通；规则、编排与导出校验在游戏的 unit 与 integration harness 测。
import { createHash } from "node:crypto";
import { unzipSync } from "fflate";
import { afterAll, beforeAll, expect, test } from "vitest";
import { type GameClient, gameClient, type Json } from "./client.ts";
import { type BackendProcesses, startBackend } from "./processes.ts";

const GAME = "bead-bus2";
let backend: BackendProcesses;
let api: GameClient;

beforeAll(async () => {
  backend = await startBackend({ readyTimeoutMs: 90_000 });
  api = gameClient(backend, GAME);
});

afterAll(async () => {
  await backend?.stop();
});

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const decode = (bytes: Uint8Array | undefined): Json => JSON.parse(new TextDecoder().decode(bytes));

test("FAKE fake-multi → preset theme → artworks → level making on jobs.compute → curve album → export ZIP → play gateway", {
  timeout: 300_000,
}, async () => {
  const { call, json, settled, produce } = api;

  // 生图供应商设为免费的 FAKE、多色主体图模型（M4，If-Match）。
  const settings = await json("GET", "/image-settings");
  const saved = await json(
    "PUT",
    "/image-settings",
    { provider: "FAKE", default_model: "fake-multi" },
    { "if-match": settings.etag as string },
  );
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  expect(saved.body).toMatchObject({ provider: "FAKE", default_model: "fake-multi" });

  // 主题取自游戏的预设（G4），按预设的 Job 类型与参数登记。
  const presets = (await json("GET", "/presets?page_size=200")).body.items as Json[];
  const preset = presets.find((p) => p.key === "theme_house") as Json;
  expect(preset).toMatchObject({ job_type: "bead_bus2.theme_record", params: { title: "小房子" } });
  const recorded = await produce(preset.job_type, preset.params, "e2e-b2-theme");
  const theme = recorded.result.items[0].item_id as string;

  // 第 1、2 关曲线行各一张画作：根 Job 买两张候选图（两个生图子 Job），留下一张。
  const artworks: string[] = [];
  for (const row of ["p1", "p2"]) {
    const art = await produce("bead_bus2.art_generate", { theme, row_key: row }, `e2e-b2-art-${row}`);
    expect(art.basis.image_provider).toEqual({ provider: "FAKE", model: "fake-multi" });
    const children = await json(
      "GET",
      `/jobs?parent_job_id=${art.id}&visibility=PUBLIC&visibility=INTERNAL&page_size=50`,
    );
    expect(children.status, JSON.stringify(children.body)).toBe(200);
    expect((children.body.items as Json[]).map((c) => [c.type, c.call_key, c.state]).sort()).toEqual([
      ["images.generate", "candidate_1", "SUCCEEDED"],
      ["images.generate", "candidate_2", "SUCCEEDED"],
    ]);
    const id = art.result.items[0].item_id as string;
    const item = (await json("GET", `/items/${id}`)).body;
    expect(item).toMatchObject({ product_id: "artwork", attributes: { row_key: row, tier: "intro" } });
    artworks.push(id);
  }

  // 出关：每关一个编排根，它的 search / measure 子 Job 是内部 Job，类型登记在 `jobs.compute` 队列。
  const jobTypes = (await json("GET", "/job-types?page_size=200")).body.items as Json[];
  const queueOf = (type: string) => jobTypes.find((t) => t.type === type)?.queue;
  expect(queueOf("bead_bus2.level_search")).toBe("jobs.compute");
  expect(queueOf("bead_bus2.level_measure")).toBe("jobs.compute");
  const levels: string[] = [];
  for (const [i, artwork] of artworks.entries()) {
    const position = i + 1;
    const root = await produce(
      "bead_bus2.level_make",
      { artwork, position, seed: 9, seed_budget: 8 },
      `e2e-b2-level-${position}`,
    );
    expect(root.child_count).toBeGreaterThan(0);
    const children = await json(
      "GET",
      `/jobs?parent_job_id=${root.id}&visibility=INTERNAL&sort=created_at&page_size=200`,
    );
    expect(children.status, JSON.stringify(children.body)).toBe(200);
    const kids = children.body.items as Json[];
    expect(kids).toHaveLength(root.child_count);
    expect(new Set(kids.map((c) => c.type))).toEqual(new Set(["bead_bus2.level_search", "bead_bus2.level_measure"]));
    for (const kid of kids) expect(kid.state, `${kid.type} ${kid.call_key}`).toBe("SUCCEEDED");
    const id = root.result.items[0].item_id as string;
    const level = (await json("GET", `/items/${id}`)).body;
    expect(level).toMatchObject({
      product_id: "level",
      grade: "intro",
      attributes: { curve_key: `p${position}`, tier_hit: true, wait_capacity: 4, seed: 9 },
    });
    levels.push(id);
  }

  // 一册两关，按难度曲线分配（第 k 格取第 k 行的关卡）、应用、发布。
  const created = await json("POST", "/albums", {
    name: "e2e 珠车 2",
    slots: [{ name: "第一章", requirements: [{ product_id: "level", count: 2 }] }],
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const path = `/albums/${created.body.id}`;
  const allocated = await json(
    "POST",
    `${path}:allocate`,
    { mode: "EMPTY_ONLY", allocator: "level_curve" },
    { "if-match": created.etag as string, "idempotency-key": "e2e-b2-allocate" },
  );
  expect(allocated.status, JSON.stringify(allocated.body)).toBe(202);
  const plan = await settled(allocated.body.id);
  expect(plan.state, JSON.stringify(plan.failure)).toBe("SUCCEEDED");
  const head = await json("GET", path);
  const applied = await json("POST", `${path}:apply-plan`, { job_id: plan.id }, { "if-match": head.etag as string });
  expect(applied.status, JSON.stringify(applied.body)).toBe(200);
  const cells = (await json("GET", `${path}/cells`)).body.cells as Json[];
  expect(cells.map((c) => c.item?.id)).toEqual(levels);
  const published = await json("POST", `${path}:publish`, undefined, { "if-match": applied.etag as string });
  expect(published.status, JSON.stringify(published.body)).toBe(200);

  // 导出关卡交付包：清单 + 逐关发布文件（不带见证）+ 规则核对向量。
  const accepted = await json(
    "POST",
    `${path}:export`,
    { format: "bead-bus2.levels" },
    { "idempotency-key": "e2e-b2-x" },
  );
  expect(accepted.status, JSON.stringify(accepted.body)).toBe(202);
  const exported = await settled(accepted.body.id);
  expect(exported.state, JSON.stringify(exported.failure)).toBe("SUCCEEDED");
  const [file] = exported.result.files as Json[];
  expect(file?.name).toBe("e2e 珠车 2.bead-bus2.levels.zip");
  const download = await call("GET", `/jobs/${exported.id}/files/${encodeURIComponent(file?.name)}`);
  expect(download.status).toBe(200);
  expect(download.headers.get("content-type")).toBe("application/zip");
  const zip = unzipSync(new Uint8Array(await download.arrayBuffer()));
  expect(Object.keys(zip).sort()).toEqual([
    "level-0001.json",
    "level-0002.json",
    "manifest.json",
    "rules-0001.json",
    "rules-0002.json",
  ]);
  const manifest = decode(zip["manifest.json"]);
  expect(manifest).toMatchObject({ format: "bead-bus2-manifest@1", album: { id: created.body.id } });
  expect(manifest.levels.map((l: Json) => [l.file, l.rules, l.curve_key, l.tier, l.wait_capacity])).toEqual([
    ["level-0001.json", "rules-0001.json", "p1", "intro", 4],
    ["level-0002.json", "rules-0002.json", "p2", "intro", 4],
  ]);
  for (const name of ["level-0001.json", "level-0002.json"]) {
    const published = decode(zip[name]);
    expect(published).toMatchObject({ format: "bead-bus2-published-level@1", wait_capacity: 4 });
    expect(published).not.toHaveProperty("witness");
  }
  expect(decode(zip["rules-0001.json"]).steps.at(-1).win).toBe(true);

  // 试玩网关（ADR-0029）：第 1 关的试玩分享，凭令牌读 W1 上下文、W2 原件、W3 来源画作；撤销后全部 404。
  const share = await json("POST", "/play-shares", { item_id: levels[0], player_id: "level_play", purpose: "PLAY" });
  expect(share.status, JSON.stringify(share.body)).toBe(201);
  const playUrl = new URL(share.body.play_url as string);
  expect(`${playUrl.origin}${playUrl.pathname}`).toBe(`${backend.apiUrl}/players/${GAME}/level.html`);
  const bearer = { authorization: `Bearer ${share.body.token}` };
  const gateway = (route: string) => fetch(`${backend.apiUrl}${route}`, { headers: bearer });

  const context = await gateway("/api/play/share");
  expect(context.status).toBe(200);
  expect(await context.json()).toMatchObject({
    share: { id: share.body.id, player_id: "level_play", purpose: "PLAY" },
    game: { id: GAME },
    product: { id: "level" },
    item: { id: levels[0], content: { media_type: "application/json" } },
    sources: [{ role: "artwork", position: null, item_id: artworks[0], media_type: "image/png" }],
  });
  const content = await gateway("/api/play/content");
  expect(content.status).toBe(200);
  const contentBytes = Buffer.from(await content.arrayBuffer());
  expect(content.headers.get("etag")).toBe(`"${sha256(contentBytes)}"`);
  // 试玩器读的是库存原件：带见证（发布文件才去掉见证）。
  expect(JSON.parse(contentBytes.toString())).toHaveProperty("witness");
  const source = await gateway("/api/play/sources/artwork");
  expect(source.status).toBe(200);
  expect(source.headers.get("content-type")).toBe("image/png");
  const sourceBytes = Buffer.from(await source.arrayBuffer());
  expect(source.headers.get("etag")).toBe(`"${sha256(sourceBytes)}"`);
  const page = await fetch(playUrl.href.replace(playUrl.hash, ""));
  expect(page.status).toBe(200);
  expect(page.headers.get("content-security-policy")).toBe("sandbox allow-scripts");

  const revoked = await json("POST", `/play-shares/${share.body.id}:revoke`);
  expect(revoked.status, JSON.stringify(revoked.body)).toBe(200);
  for (const route of ["/api/play/share", "/api/play/content", "/api/play/sources/artwork"]) {
    const gone = await gateway(route);
    expect(gone.status, route).toBe(404);
    expect(await gone.json()).toMatchObject({ code: "PLAY_SHARE_NOT_FOUND" });
  }
});
