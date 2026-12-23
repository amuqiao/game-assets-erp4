// pixel-bus 主链路经真实进程（ADR-0037 §1）：导入两张 17×18 画作（`art_import`，免费、确定）→ 出关 `level_make`（默认 8 个候选与 `candidates = 1` 各一次；编排根 +
// 每候选一个 `level_build` 子 Job + `level_measure`，子 Job 类型登记在 `jobs.compute` 队列，由 worker 的线程池跑完）→
// 关卡件读回：严格读取并按 5 车位重放见证获胜（产品的 validate_content）→ 试玩网关取数（W1–W3）与撤销后 404。本机有私网
// 地址时 api 还在那里开局域网监听（ADR-0029 §4），测试经它读网关，并确认那里只有网关与试玩器；没有时监听关闭（系统状态
// DISABLED），路由白名单由 `test/http/lan.test.ts` 保证。只证明链路接通；规则、编排与导出校验在游戏的 unit 与 integration
// harness 测。
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { level as levelProduct } from "@erp4/game-pixel-bus/module";
import { afterAll, beforeAll, expect, test } from "vitest";
import { type GameClient, gameClient, type Json } from "./client.ts";
import { type BackendProcesses, privateIpv4, startBackend } from "./processes.ts";

const GAME = "pixel-bus";
let backend: BackendProcesses;
let api: GameClient;
const lanHost = privateIpv4();

beforeAll(async () => {
  backend = await startBackend({ readyTimeoutMs: 90_000, ...(lanHost === null ? {} : { lanHost }) });
  api = gameClient(backend, GAME);
});

afterAll(async () => {
  await backend?.stop();
});

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/** 带指定 `Host` 头的 GET（fetch 总是发网址里的 Host）。 */
function getWithHost(
  base: string,
  path: string,
  host: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: Buffer }> {
  const url = new URL(path, base);
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { hostname: url.hostname, port: url.port, path: url.pathname + url.search, headers: { ...headers, host } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks) }));
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end();
  });
}

// 放宽超时的理由（ADR-0037 §1）：整条链路含真实 worker 出关搜索与精测，要几分钟，超出 e2e 默认的 120 秒。
test("imported artworks → level_make on jobs.compute → readback wins → play gateway", {
  timeout: 300_000,
}, async () => {
  const { json, produce } = api;

  // 两张 17×18 画作：一格一像素的调色板 PNG，经「导入外部画作」免费、确定地入库。
  const artworks: string[] = [];
  for (const [title, file] of [
    ["小猫", "pixel-bus-cat-17x18.png"],
    ["热气球", "pixel-bus-balloon-17x18.png"],
  ] as const) {
    const image = readFileSync(new URL(`../fixtures/${file}`, import.meta.url)).toString("base64");
    const art = await produce(
      "pixel_bus.art_import",
      { size: "s17x18", image, title, source: "设计包画作（测试夹具）", seed: 1 },
      `e2e-b2-art-${file}`,
    );
    const id = art.result.items[0].item_id as string;
    const item = (await json("GET", `/items/${id}`)).body;
    expect(item).toMatchObject({ product_id: "artwork", attributes: { size: "s17x18", source_kind: "imported" } });
    artworks.push(id);
  }

  // 出关：编排根的 level_build / level_measure 子 Job 是内部 Job，类型登记在 `jobs.compute` 队列。
  const jobTypes = (await json("GET", "/job-types?page_size=200")).body.items as Json[];
  const queueOf = (type: string) => jobTypes.find((t) => t.type === type)?.queue;
  expect(queueOf("pixel_bus.level_build")).toBe("jobs.compute");
  expect(queueOf("pixel_bus.level_measure")).toBe("jobs.compute");
  const levels: string[] = [];
  for (const [i, candidates] of [8, 1].entries()) {
    const root = await produce(
      "pixel_bus.level_make",
      { artwork: artworks[i], spec: "easy", seed: 9, candidates },
      `e2e-b2-level-${candidates}`,
    );
    const children = await json(
      "GET",
      `/jobs?parent_job_id=${root.id}&visibility=INTERNAL&sort=created_at&page_size=200`,
    );
    expect(children.status, JSON.stringify(children.body)).toBe(200);
    const kids = children.body.items as Json[];
    expect(kids).toHaveLength(root.child_count);
    for (const kid of kids) expect(kid.state, `${kid.type} ${kid.call_key}`).toBe("SUCCEEDED");
    const builds = kids.filter((c) => c.type === "pixel_bus.level_build").map((c) => c.call_key);
    expect(builds.sort()).toEqual(Array.from({ length: candidates }, (_, k) => `build:${k}`).sort());
    expect(kids.some((c) => c.type === "pixel_bus.level_measure")).toBe(true);
    const id = root.result.items[0].item_id as string;
    const level = (await json("GET", `/items/${id}`)).body;
    expect(level).toMatchObject({
      product_id: "level",
      attributes: { spec_key: "easy", size: "s17x18", seed: 9, mech_total: 0 },
    });
    // 读回原件：严格读取、按 5 车位重放见证获胜，★ 属性与原件一致（与平台建件时同一个 validate_content）。
    const content = await api.call("GET", `/items/${id}/content`);
    expect(content.status).toBe(200);
    const bytes = new Uint8Array(await content.arrayBuffer());
    expect(JSON.parse(new TextDecoder().decode(bytes))).toMatchObject({ format: "pixel-bus-level@2" });
    expect(levelProduct.validate_content?.(bytes, level.attributes)).toEqual([]);
    levels.push(id);
  }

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

  // 本机监听只认自己的 Host；局域网监听（开着时）同样只认自己的 Host，且只有网关与试玩器。
  const localHost = new URL(backend.apiUrl).host;
  const foreign = await getWithHost(backend.apiUrl, "/api/play/share", "evil.example:5401", bearer);
  expect(foreign.status).toBe(400);
  expect(JSON.parse(foreign.body.toString())).toMatchObject({ errors: [{ pointer: "/headers/host" }] });
  const status = await fetch(`${backend.apiUrl}/api/system-status`).then((r) => r.json() as Promise<Json>);
  if (backend.lan === null) {
    expect(status.play_gateway).toEqual({ status: "DISABLED", address: null });
    expect(share.body.lan_url).toBeNull();
  } else {
    const lanBase = `http://${backend.lan.publicHost}`;
    const lan = backend.lan.publicHost;
    expect(status.play_gateway).toEqual({ status: "UP", address: lanBase });
    expect(share.body.lan_url).toBe(`${lanBase}/players/${GAME}/level.html#token=${share.body.token}`);
    for (const route of ["/api/play/share", "/api/play/content", "/api/play/sources/artwork"])
      expect((await getWithHost(lanBase, route, lan, bearer)).status, route).toBe(200);
    expect((await getWithHost(lanBase, `/players/${GAME}/level.html`, lan)).status).toBe(200);
    expect((await getWithHost(lanBase, "/api/play/share", localHost, bearer)).status).toBe(400);
    for (const path of ["/api/games", "/api/system-status", "/api/openapi.json", `/api/games/${GAME}/play-shares`])
      expect((await getWithHost(lanBase, path, lan)).status, path).toBe(404);
  }

  const revoked = await json("POST", `/play-shares/${share.body.id}:revoke`);
  expect(revoked.status, JSON.stringify(revoked.body)).toBe(200);
  for (const route of ["/api/play/share", "/api/play/content", "/api/play/sources/artwork"]) {
    const gone = await gateway(route);
    expect(gone.status, route).toBe(404);
    expect(await gone.json()).toMatchObject({ code: "PLAY_SHARE_NOT_FOUND" });
  }
});
