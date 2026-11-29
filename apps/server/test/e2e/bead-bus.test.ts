// The M4 bead-bus chain through the real processes (ADR-0037 §1, ADR-0030): the FAKE image provider set under If-Match
// → theme → artwork (art.generate: two image children, free) → levels for positions 1–3 (levels.make on the thread
// pool) → an album allocated by the level curve, applied and published → exported twice (the same bytes). Then the play
// gateway (ADR-0029): a share of a level, read with its token through W1–W3 (W2 / W3 carry the content's ETag), the
// player page served sandboxed, a foreign `Host` refused, and the share revoked → 404. When this machine has a private
// address, the api also opens its LAN listener there and the test reads the gateway through it, and checks that it
// serves nothing but the gateway and the players; without one the listener stays off (system status DISABLED) and
// its route whitelist rests on `test/http/lan.test.ts`. Only that the chain is connected; the rules along it are
// covered by unit and integration.
import { createHash } from "node:crypto";
import { request as httpRequest } from "node:http";
import { afterAll, beforeAll, expect, test } from "vitest";
import { type GameClient, gameClient, type Json } from "./client.ts";
import { type BackendProcesses, privateIpv4, startBackend } from "./processes.ts";

let backend: BackendProcesses;
let api: GameClient;
const lanHost = privateIpv4();

beforeAll(async () => {
  backend = await startBackend({ readyTimeoutMs: 90_000, ...(lanHost === null ? {} : { lanHost }) });
  api = gameClient(backend, "bead-bus");
});

afterAll(async () => {
  await backend?.stop();
});

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/** A GET with an explicit `Host` header (fetch would always send the URL's). */
function getWithHost(
  base: string,
  path: string,
  host: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }> {
  const url = new URL(path, base);
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { hostname: url.hostname, port: url.port, path: url.pathname + url.search, headers: { ...headers, host } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }),
        );
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end();
  });
}

/** The ids of the items of `product`, oldest first. */
async function itemsOf(product: string): Promise<Json[]> {
  const page = await api.json("POST", "/items:search", { product_id: product, sort: ["created_at"], page_size: 50 });
  expect(page.status, JSON.stringify(page.body)).toBe(200);
  return page.body.items as Json[];
}

test("FAKE provider → theme → artwork → levels → curve album → publish → export twice → play share via the gateway", async () => {
  const { call, json, settled, produce } = api;

  // M3 / M4: the game's provider set to FAKE under If-Match.
  const settings = await json("GET", "/image-settings");
  expect(settings.body).toMatchObject({ provider: null, revision: 0 });
  const saved = await json(
    "PUT",
    "/image-settings",
    { provider: "FAKE", default_model: "fake-flat" },
    { "if-match": settings.etag as string },
  );
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  expect(saved.body).toMatchObject({ provider: "FAKE", default_model: "fake-flat", revision: 1 });

  // Themes and one artwork each, at a side that fits the curve row of its level (p1 6–8, p2 8–12, p3 10–16).
  const themes = [
    { theme: "小猫", theme_en: "a cat", side: 8 },
    { theme: "灯塔", theme_en: "a lighthouse", side: 10 },
    { theme: "蘑菇", theme_en: "a mushroom", side: 12 },
  ];
  for (const [i, t] of themes.entries())
    await produce("theme.record", { theme: t.theme, theme_en: t.theme_en }, `e2e-bb-theme-${i}`);
  const themeIds = (await itemsOf("theme")).map((item) => item.id as string);
  expect(themeIds).toHaveLength(3);
  for (const [i, t] of themes.entries()) {
    const art = await produce("art.generate", { theme: themeIds[i], side: t.side }, `e2e-bb-art-${i}`);
    expect(art.outputs.count).toBe(1);
    // Two image children bought from the FAKE provider frozen at the root's admission: two pieces of evidence (M1).
    expect(art.basis.image_provider).toEqual({ provider: "FAKE", model: "fake-flat" });
    const evidence = await json("GET", `/image-evidence?root_job_id=${art.id}`);
    expect(evidence.status, JSON.stringify(evidence.body)).toBe(200);
    expect(evidence.body.items).toHaveLength(2);
  }
  const artworks = await itemsOf("artwork");
  expect(artworks.map((a) => [a.attributes.width, a.attributes.height])).toEqual([
    [8, 8],
    [10, 10],
    [12, 12],
  ]);

  // levels.make: one level.make per artwork, its position's curve row.
  const levelsJob = await produce(
    "levels.make",
    {
      entries: artworks.map((a, i) => ({ artwork: a.id, position: i + 1, seed: 500 + i })),
      candidates: 16,
      count: 2,
    },
    "e2e-bb-levels",
  );
  expect(levelsJob.type).toBe("levels.make");
  const levels = await itemsOf("level");
  expect(levels.length).toBeGreaterThanOrEqual(3);
  expect(new Set(levels.map((l) => l.attributes.curve_key))).toEqual(new Set(["p1", "p2", "p3"]));

  // An album of three one-level slots, allocated by the level curve, applied, published.
  const created = await json("POST", "/albums", {
    name: "e2e 珠车册",
    slots: [1, 2, 3].map((n) => ({ name: `第 ${n} 关`, requirements: [{ product_id: "level", count: 1 }] })),
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const path = `/albums/${created.body.id}`;
  const allocated = await json(
    "POST",
    `${path}:allocate`,
    { mode: "EMPTY_ONLY", allocator: "level_curve" },
    { "if-match": created.etag as string, "idempotency-key": "e2e-bb-allocate" },
  );
  expect(allocated.status, JSON.stringify(allocated.body)).toBe(202);
  const plan = await settled(allocated.body.id);
  expect(plan.state, JSON.stringify(plan.failure)).toBe("SUCCEEDED");
  expect(plan.result.allocator).toBe("level_curve");
  const assignments = plan.result.assignments as Json[];
  expect(assignments).toHaveLength(3);
  expect(assignments.every((a) => a.item_id !== null)).toBe(true);
  const curveKeyOf = new Map(levels.map((l) => [l.id as string, l.attributes.curve_key as string]));
  const cells = (await json("GET", `${path}/cells`)).body.cells as Json[];
  const planned = new Map(assignments.map((a) => [a.cell_id as string, a.item_id as string]));
  expect(cells.map((c) => curveKeyOf.get(planned.get(c.id) as string))).toEqual(["p1", "p2", "p3"]);

  const head = await json("GET", path);
  const applied = await json("POST", `${path}:apply-plan`, { job_id: plan.id }, { "if-match": head.etag as string });
  expect(applied.status, JSON.stringify(applied.body)).toBe(200);
  const published = await json("POST", `${path}:publish`, undefined, { "if-match": applied.etag as string });
  expect(published.status, JSON.stringify(published.body)).toBe(200);
  expect(published.body.state).toBe("PUBLISHED");

  // The game's exporter, twice: two Jobs, the same ZIP bytes.
  const exportOnce = async (key: string) => {
    const accepted = await json("POST", `${path}:export`, { format: "bead-bus.levels" }, { "idempotency-key": key });
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(202);
    const job = await settled(accepted.body.id);
    expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
    const files = job.result.files as Json[];
    expect(files).toHaveLength(1);
    const download = await call("GET", `/jobs/${job.id}/files/${encodeURIComponent((files[0] as Json).name)}`);
    expect(download.status).toBe(200);
    expect(download.headers.get("content-type")).toBe("application/zip");
    return { id: job.id as string, bytes: Buffer.from(await download.arrayBuffer()) };
  };
  const first = await exportOnce("e2e-bb-export-1");
  const second = await exportOnce("e2e-bb-export-2");
  expect(second.id).not.toBe(first.id);
  expect(first.bytes.length).toBeGreaterThan(0);
  expect(second.bytes.equals(first.bytes)).toBe(true);

  // P1: a play share of the first level, with the level player.
  const level = levels.find((l) => l.id === planned.get(cells[0]?.id)) as Json;
  const share = await json("POST", "/play-shares", { item_id: level.id, player_id: "level_play", purpose: "PLAY" });
  expect(share.status, JSON.stringify(share.body)).toBe(201);
  const token = share.body.token as string;
  const playUrl = new URL(share.body.play_url as string);
  expect(`${playUrl.origin}${playUrl.pathname}`).toBe(`${backend.apiUrl}/players/bead-bus/level.html`);
  expect(playUrl.hash).toBe(`#token=${token}`);
  const bearer = { authorization: `Bearer ${token}` };

  // The gateway, through one listener (`base` + the `Host` it answers).
  const readGateway = async (base: string, host: string) => {
    const context = await getWithHost(base, "/api/play/share", host, bearer);
    expect(context.status, context.body.toString()).toBe(200);
    const body = JSON.parse(context.body.toString()) as Json;
    expect(body).toMatchObject({
      share: { id: share.body.id, player_id: "level_play", purpose: "PLAY" },
      game: { id: "bead-bus" },
      product: { id: "level" },
      item: { id: level.id, content: { media_type: "application/json" } },
    });
    expect(body.sources).toEqual([
      { role: "artwork", position: null, item_id: expect.any(String), media_type: "image/png" },
    ]);
    expect(context.headers["cache-control"]).toBe("private, no-store");

    const content = await getWithHost(base, "/api/play/content", host, bearer);
    expect(content.status).toBe(200);
    expect(content.headers.etag).toBe(`"${sha256(content.body)}"`);
    expect(JSON.parse(content.body.toString())).toBeTypeOf("object");

    const source = await getWithHost(base, "/api/play/sources/artwork", host, bearer);
    expect(source.status).toBe(200);
    expect(source.headers["content-type"]).toBe("image/png");
    expect(source.headers.etag).toBe(`"${sha256(source.body)}"`);

    const page = await getWithHost(base, "/players/bead-bus/level.html", host);
    expect(page.status).toBe(200);
    expect(page.headers["content-type"]).toMatch(/^text\/html/);
    expect(page.headers["content-security-policy"]).toBe("sandbox allow-scripts");
  };

  const localHost = new URL(backend.apiUrl).host;
  await readGateway(backend.apiUrl, localHost);
  // The local listener answers only its own Host.
  const foreign = await getWithHost(backend.apiUrl, "/api/play/share", "evil.example:5401", bearer);
  expect(foreign.status).toBe(400);
  expect(JSON.parse(foreign.body.toString())).toMatchObject({ errors: [{ pointer: "/headers/host" }] });

  const status = await fetch(`${backend.apiUrl}/api/system-status`).then((r) => r.json() as Promise<Json>);
  if (backend.lan === null) {
    expect(status.play_gateway).toEqual({ status: "DISABLED", address: null });
    expect(share.body.lan_url).toBeNull();
  } else {
    const lanBase = `http://${backend.lan.publicHost}`;
    expect(status.play_gateway).toEqual({ status: "UP", address: lanBase });
    expect(share.body.lan_url).toBe(`${lanBase}/players/bead-bus/level.html#token=${token}`);
    await readGateway(lanBase, backend.lan.publicHost);
    // Its own Host only; the loopback api's Host is refused there.
    const wrongHost = await getWithHost(lanBase, "/api/play/share", localHost, bearer);
    expect(wrongHost.status).toBe(400);
    // Nothing but the gateway and the players: the rest of the api is not there.
    for (const path of ["/api/games", "/api/system-status", "/api/openapi.json", "/api/games/bead-bus/play-shares"]) {
      const response = await getWithHost(lanBase, path, backend.lan.publicHost);
      expect(response.status, path).toBe(404);
    }
  }

  // P3: revoked → every gateway read is a 404 with the same problem.
  const revoked = await json("POST", `/play-shares/${share.body.id}:revoke`);
  expect(revoked.status, JSON.stringify(revoked.body)).toBe(200);
  expect(revoked.body.state).toBe("REVOKED");
  for (const path of ["/api/play/share", "/api/play/content", "/api/play/sources/artwork"]) {
    const gone = await getWithHost(backend.apiUrl, path, localHost, bearer);
    expect(gone.status, path).toBe(404);
    expect(JSON.parse(gone.body.toString())).toMatchObject({ code: "PLAY_SHARE_NOT_FOUND" });
  }
});
