// Play shares and the gateway on PostgreSQL + MinIO (ADR-0029 §3, ADR-0040 §2.7), driven through HTTP with the host
// assembled as the api process assembles it (play addresses bound): P1 creates a share whose token is shown once and
// stored as its SHA-256; W1–W3 read the shared item, its content and its sources by the token alone; revoked, expired
// and every kind of bad token answer the same 404; a deleted item answers 410; P2 lists with the state computed on read.

import { createHash, randomUUID } from "node:crypto";
import { Writable } from "node:stream";
import { migrateEngine } from "@erp4/jobs";
import type { ItemSourceInput, ItemsService } from "@erp4/mod-items";
import {
  createAudit,
  createDatabase,
  createLogger,
  createS3Storage,
  type Database,
  type HttpServer,
  runInContext,
  type S3Storage,
  sha256Hex,
} from "@erp4/platform";
import { createTestDatabase, migrateDatabase, type TestDatabase, testServices, uniqueBucketName } from "@erp4/testkit";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { configIssueSource } from "../../host/config-issues.ts";
import { createApiApp } from "../../host/http/api-app.ts";
import { assembleHost, createAudioSends, createFakeMatcher, createImageSends } from "../../host/index.ts";
import { syncGradeLadders, syncProducts } from "../../host/process.ts";
import { systemStatusProbe } from "../../host/system-status.ts";
import { TOY, toyGame } from "../fixtures/player-build.ts";

const HOST = { host: "127.0.0.1:5401" };
const WRITE = { ...HOST, "x-client": "WORKBENCH" };
const API_URL = "http://127.0.0.1:5401";
const LAN_URL = "http://192.168.1.5:5402";

let testDb: TestDatabase;
let database: Database;
let storage: S3Storage;
let items: ItemsService;
let app: HttpServer;
let sql: pg.Pool;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await migrateDatabase(testDb.url);
  await migrateEngine(testDb.url);
  const { s3 } = testServices();
  storage = createS3Storage({ ...s3, forcePathStyle: true, bucket: uniqueBucketName() });
  await storage.ensureBucket();
  database = createDatabase({ url: testDb.url, poolMax: 8, logger: createLogger({ level: "fatal" }) });
  const logger = createLogger({ level: "error", destination: new Writable({ write: (_c, _e, done) => done() }) });
  const host = assembleHost({
    platform: { database, storage, audit: createAudit(), logger },
    settings: {
      jobs: { compute_threads: 1 },
      production: {},
      items: { import_max_bytes: 1024 * 1024 },
      images: {},
      audio: {},
    },
    engine: { databaseUrl: testDb.url, computeThreads: 1, applicationName: "erp4-test" },
    games: [toyGame()],
    play: { apiUrl: API_URL, lanUrl: LAN_URL },
    images: { openai: null, sends: createImageSends(), matcher: createFakeMatcher() },
    audio: { gemini: null, sends: createAudioSends() },
    texts: { openai: null },
  });
  const parts = { database, logger } as Parameters<typeof syncProducts>[1];
  await syncProducts(host, parts);
  await syncGradeLadders(host, parts, { regrade: true });
  items = host.assembled.services.get("items") as ItemsService;
  app = await createApiApp({
    logger,
    errors: host.assembled.registry.errors,
    routes: host.assembled.routes.map((r) => r.value),
    players: [],
    configIssues: configIssueSource(host, database),
    status: systemStatusProbe({ database, storage, jobs: host.engine, logger }),
  });
  sql = new pg.Pool({ connectionString: testDb.url, max: 2 });
});

afterAll(async () => {
  await sql.end();
  await app.close();
  storage.close();
  await database.close();
  await testDb.drop();
});

/** One live item of the toy game, its text stored; returns its id and bytes. */
async function createItem(
  productId: "block" | "tower",
  name: string,
  sources: readonly ItemSourceInput[] = [],
): Promise<{ id: string; bytes: Uint8Array }> {
  const bytes = new TextEncoder().encode(`${productId}:${name}:${randomUUID()}`);
  const content = { sha256: sha256Hex(bytes), size_bytes: bytes.byteLength, media_type: "text/plain" };
  await database.transaction((tx) => items.registerBlob(tx, content));
  await items.putBlob(bytes, "text/plain");
  const [id] = await runInContext({ request_id: randomUUID(), source: "CLI", game_id: TOY }, () =>
    database.transaction((tx) =>
      items.createItems(tx, {
        game_id: TOY,
        product_id: productId,
        producer_job_id: null,
        items: [{ attributes: { name }, content, report: null, sources, recommended: false }],
      }),
    ),
  );
  return { id: id as string, bytes };
}

async function share(body: Record<string, unknown>) {
  const response = await app.inject({
    method: "POST",
    url: `/api/games/${TOY}/play-shares`,
    headers: WRITE,
    payload: body,
  });
  return { status: response.statusCode, headers: response.headers, body: response.json() };
}

const gateway = (path: string, token: string | undefined) =>
  app.inject({
    method: "GET",
    url: `/api/play${path}`,
    headers: { ...HOST, origin: "null", ...(token === undefined ? {} : { authorization: `Bearer ${token}` }) },
  });

async function listShares(query = "") {
  const response = await app.inject({ method: "GET", url: `/api/games/${TOY}/play-shares${query}`, headers: HOST });
  expect(response.statusCode).toBe(200);
  return response.json() as { items: { id: string; state: string; purpose: string }[]; total: number };
}

const revoke = (shareId: string) =>
  app.inject({ method: "POST", url: `/api/games/${TOY}/play-shares/${shareId}:revoke`, headers: WRITE });

/** Moves a share's whole lifetime into the past (it expired an hour ago). */
async function expire(shareId: string): Promise<void> {
  await sql.query(
    "UPDATE play.shares SET created_at = now() - interval '3 hours', expires_at = now() - interval '1 hour' WHERE id = $1",
    [shareId],
  );
}

function expectNoStore(headers: Record<string, unknown>): void {
  expect(headers["cache-control"]).toBe("private, no-store");
  expect(String(headers.vary)).toMatch(/Origin/);
  expect(String(headers.vary)).toMatch(/Authorization/);
}

describe("P1 creates a share", () => {
  test("201 without Location (no single-share GET), the token once, absolute local and LAN player URLs; only the hash is stored", async () => {
    const block = await createItem("block", "红");
    const created = await share({ item_id: block.id, player_id: "level", purpose: "PLAY", ttl_hours: 2 });
    expect(created.status).toBe(201);
    const { id, token } = created.body;
    expect(created.headers.location).toBeUndefined();
    expect(token).toMatch(new RegExp(`^${id}\\.[A-Za-z0-9_-]{43}$`));
    expect(created.body).toMatchObject({
      item: { id: block.id, title: "红", purged: false },
      player_id: "level",
      purpose: "PLAY",
      state: "ACTIVE",
      revoked_at: null,
      actions: { revoke: { allowed: true } },
      play_url: `${API_URL}/players/${TOY}/level.html#token=${token}`,
      lan_url: `${LAN_URL}/players/${TOY}/level.html#token=${token}`,
    });
    expect(Date.parse(created.body.expires_at) - Date.parse(created.body.created_at)).toBe(2 * 3_600_000);

    const { rows } = await sql.query("SELECT token_hash FROM play.shares WHERE id = $1", [id]);
    expect(rows[0].token_hash).toBe(createHash("sha256").update(token).digest("hex"));
    const audit = await sql.query("SELECT action, object_kind, source, after FROM audit.records WHERE object_id = $1", [
      id,
    ]);
    expect(audit.rows).toEqual([
      {
        action: "PLAY_SHARE_CREATE",
        object_kind: "PLAY_SHARE",
        source: "WORKBENCH",
        after: expect.objectContaining({ item_id: block.id, player_id: "level", purpose: "PLAY" }),
      },
    ]);
    expect(JSON.stringify(audit.rows)).not.toContain(token.split(".")[1]);
    // The token is never listed again.
    const listed = await listShares(`?item_id=${block.id}`);
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]).not.toHaveProperty("token");
  });

  test("PREVIEW lasts a fixed 10 minutes; PLAY defaults to 168 hours", async () => {
    const block = await createItem("block", "预览");
    const preview = await share({ item_id: block.id, player_id: "viewer", purpose: "PREVIEW" });
    expect(preview.status).toBe(201);
    expect(Date.parse(preview.body.expires_at) - Date.parse(preview.body.created_at)).toBe(10 * 60_000);
    expect(preview.body.play_url).toBe(`${API_URL}/players/${TOY}/view/index.html#token=${preview.body.token}`);
    const play = await share({ item_id: block.id, player_id: "level", purpose: "PLAY" });
    expect(Date.parse(play.body.expires_at) - Date.parse(play.body.created_at)).toBe(168 * 3_600_000);
  });

  test("refusals: player, use, product, PREVIEW with ttl_hours, unknown or deleted item", async () => {
    const block = await createItem("block", "拒");
    const tower = await createItem("tower", "塔", [{ role: "floors", position: 0, item_id: block.id }]);
    const cases: [Record<string, unknown>, number, string][] = [
      [{ item_id: block.id, player_id: "nope", purpose: "PLAY" }, 422, "PLAYER_NOT_FOUND"],
      [{ item_id: block.id, player_id: "viewer", purpose: "PLAY" }, 422, "PLAYER_USE_MISMATCH"],
      [{ item_id: tower.id, player_id: "viewer", purpose: "PREVIEW" }, 422, "PLAYER_PRODUCT_MISMATCH"],
      [{ item_id: block.id, player_id: "viewer", purpose: "PREVIEW", ttl_hours: 1 }, 422, "VALIDATION_FAILED"],
      [{ item_id: randomUUID(), player_id: "level", purpose: "PLAY" }, 404, "NOT_FOUND"],
      [{ item_id: "not-a-uuid", player_id: "level", purpose: "PLAY" }, 404, "NOT_FOUND"],
    ];
    for (const [body, status, code] of cases) {
      const refused = await share(body);
      expect(refused.status, JSON.stringify(body)).toBe(status);
      expect(refused.body.code).toBe(code);
    }
    await sql.query("UPDATE items.items SET deleted_at = now() WHERE id = $1", [block.id]);
    const deleted = await share({ item_id: block.id, player_id: "level", purpose: "PLAY" });
    expect(deleted.status).toBe(409);
    expect(deleted.body.code).toBe("ITEM_DELETED");
  });
});

describe("W1–W3 read by the token alone", () => {
  test("W1: share, game, product (as G2 publishes it), item and sources; never stored, varies by token", async () => {
    const floor0 = await createItem("block", "一楼");
    const floor1 = await createItem("block", "二楼");
    const tower = await createItem("tower", "双层塔", [
      { role: "floors", position: 0, item_id: floor0.id },
      { role: "floors", position: 1, item_id: floor1.id },
    ]);
    const created = await share({ item_id: tower.id, player_id: "level", purpose: "PLAY", ttl_hours: 1 });
    const response = await gateway("/share", created.body.token);
    expect(response.statusCode).toBe(200);
    expectNoStore(response.headers);
    expect(response.headers["access-control-allow-origin"]).toBe("null");
    const products = await app.inject({ method: "GET", url: `/api/games/${TOY}/products`, headers: HOST });
    const towerProduct = products.json().items.find((p: { id: string }) => p.id === "tower");
    expect(response.json()).toEqual({
      share: { id: created.body.id, player_id: "level", purpose: "PLAY", expires_at: created.body.expires_at },
      game: { id: TOY, title: "玩具" },
      product: towerProduct,
      item: {
        id: tower.id,
        title: "双层塔",
        attributes: { name: "双层塔" },
        content: { media_type: "text/plain", size_bytes: tower.bytes.byteLength },
      },
      sources: [
        { role: "floors", position: 0, item_id: floor0.id, media_type: "text/plain" },
        { role: "floors", position: 1, item_id: floor1.id, media_type: "text/plain" },
      ],
    });
  });

  test("W2: the content bytes with their digest as ETag; W3: a source by role and position", async () => {
    const base = await createItem("block", "底");
    const block = await createItem("block", "顶", [{ role: "base", position: null, item_id: base.id }]);
    const tower = await createItem("tower", "塔二", [{ role: "floors", position: 0, item_id: block.id }]);
    const { token } = (await share({ item_id: tower.id, player_id: "level", purpose: "PLAY", ttl_hours: 1 })).body;

    const content = await gateway("/content", token);
    expect(content.statusCode).toBe(200);
    expect(content.rawPayload.equals(Buffer.from(tower.bytes))).toBe(true);
    expect(content.headers["content-type"]).toMatch(/^text\/plain/);
    expect(content.headers.etag).toBe(`"${sha256Hex(tower.bytes)}"`);
    expect(content.headers["access-control-expose-headers"]).toBe("ETag");
    expectNoStore(content.headers);

    const floor = await gateway("/sources/floors", token);
    expect(floor.statusCode).toBe(200);
    expect(floor.rawPayload.equals(Buffer.from(block.bytes))).toBe(true);
    expectNoStore(floor.headers);
    expect((await gateway("/sources/floors?position=0", token)).statusCode).toBe(200);
    for (const path of ["/sources/floors?position=1", "/sources/base", "/sources/nope"]) {
      const missing = await gateway(path, token);
      expect(missing.statusCode, path).toBe(404);
      expect(missing.json().code).toBe("PLAY_SOURCE_NOT_FOUND");
    }
    // A single role's only source is position 0.
    const blockShare = (await share({ item_id: block.id, player_id: "level", purpose: "PLAY", ttl_hours: 1 })).body;
    const single = await gateway("/sources/base", blockShare.token);
    expect(single.rawPayload.equals(Buffer.from(base.bytes))).toBe(true);
  });
});

describe("one 404 for every bad token", () => {
  test("missing, malformed, unknown id, wrong secret, another share's id, expired and revoked all answer alike", async () => {
    const block = await createItem("block", "令牌");
    const first = (await share({ item_id: block.id, player_id: "level", purpose: "PLAY", ttl_hours: 1 })).body;
    const second = (await share({ item_id: block.id, player_id: "level", purpose: "PLAY", ttl_hours: 1 })).body;
    const [firstId, firstSecret] = first.token.split(".");
    const [secondId] = second.token.split(".");
    const flipped = `${firstSecret.slice(0, -1)}${firstSecret.endsWith("A") ? "B" : "A"}`;
    const expired = (await share({ item_id: block.id, player_id: "level", purpose: "PLAY", ttl_hours: 1 })).body;
    await expire(expired.id);
    const revoked = (await share({ item_id: block.id, player_id: "level", purpose: "PLAY", ttl_hours: 1 })).body;
    expect((await revoke(revoked.id)).statusCode).toBe(200);

    const bad = [
      undefined,
      "garbage",
      `${randomUUID()}.${firstSecret}`,
      `${firstId}.${flipped}`,
      `${secondId}.${firstSecret}`,
      expired.token,
      revoked.token,
    ];
    const bodies = new Set<string>();
    for (const token of bad)
      for (const path of ["/share", "/content", "/sources/base"]) {
        const response = await gateway(path, token);
        expect(response.statusCode, `${path} ${token}`).toBe(404);
        const { request_id: _id, ...problem } = response.json();
        expect(problem.code).toBe("PLAY_SHARE_NOT_FOUND");
        bodies.add(JSON.stringify(problem));
      }
    // Nothing in the answer tells the causes apart.
    expect(bodies.size).toBe(1);
    // The good token still works.
    expect((await gateway("/share", first.token)).statusCode).toBe(200);
  });

  test("a share of a deleted item answers 410 on W1–W3; the share stays listed", async () => {
    const block = await createItem("block", "将删");
    const created = (await share({ item_id: block.id, player_id: "level", purpose: "PLAY", ttl_hours: 1 })).body;
    await sql.query("UPDATE items.items SET deleted_at = now() WHERE id = $1", [block.id]);
    for (const path of ["/share", "/content", "/sources/base"]) {
      const response = await gateway(path, created.token);
      expect(response.statusCode, path).toBe(410);
      expect(response.json().code).toBe("PLAY_ITEM_DELETED");
    }
    const listed = await listShares(`?item_id=${block.id}`);
    expect(listed.items.map((s) => [s.id, s.state])).toEqual([[created.id, "ACTIVE"]]);
  });
});

describe("P3 revokes and P2 lists", () => {
  test("revoking an active share, then again (409), and an expired one (409); audited", async () => {
    const block = await createItem("block", "撤销");
    const created = (await share({ item_id: block.id, player_id: "level", purpose: "PLAY", ttl_hours: 1 })).body;
    const revoked = await revoke(created.id);
    expect(revoked.statusCode).toBe(200);
    expect(revoked.json()).toMatchObject({
      id: created.id,
      state: "REVOKED",
      actions: { revoke: { allowed: false, reason_code: "PLAY_SHARE_ALREADY_REVOKED", reason: "分享已撤销" } },
    });
    expect(revoked.json().revoked_at).not.toBeNull();
    const again = await revoke(created.id);
    expect(again.statusCode).toBe(409);
    expect(again.json().code).toBe("PLAY_SHARE_ALREADY_REVOKED");

    const old = (await share({ item_id: block.id, player_id: "level", purpose: "PLAY", ttl_hours: 1 })).body;
    await expire(old.id);
    const expired = await revoke(old.id);
    expect(expired.statusCode).toBe(409);
    expect(expired.json().code).toBe("PLAY_SHARE_EXPIRED");

    for (const id of [randomUUID(), "not-a-uuid"]) expect((await revoke(id)).statusCode).toBe(404);
    const audit = await sql.query(
      "SELECT action, before, after FROM audit.records WHERE object_id = $1 ORDER BY created_at",
      [created.id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual(["PLAY_SHARE_CREATE", "PLAY_SHARE_REVOKE"]);
    expect(audit.rows[1].before.revoked_at).toBeNull();
    expect(audit.rows[1].after.revoked_at).not.toBeNull();
  });

  test("purpose defaults to PLAY; state, item, player, time and sort filters; pages count the filtered rows", async () => {
    const block = await createItem("block", "列表");
    const active = (await share({ item_id: block.id, player_id: "level", purpose: "PLAY", ttl_hours: 5 })).body;
    const expired = (await share({ item_id: block.id, player_id: "level", purpose: "PLAY", ttl_hours: 1 })).body;
    await expire(expired.id);
    const revoked = (await share({ item_id: block.id, player_id: "level", purpose: "PLAY", ttl_hours: 3 })).body;
    await revoke(revoked.id);
    const preview = (await share({ item_id: block.id, player_id: "viewer", purpose: "PREVIEW" })).body;
    const q = `?item_id=${block.id}`;

    const plays = await listShares(q);
    expect(plays.total).toBe(3);
    expect(plays.items.map((s) => s.id)).toEqual([revoked.id, active.id, expired.id]);
    expect((await listShares(`${q}&purpose=PREVIEW`)).items.map((s) => s.id)).toEqual([preview.id]);
    expect((await listShares(`${q}&purpose=PLAY&purpose=PREVIEW`)).total).toBe(4);
    expect((await listShares(`${q}&state=EXPIRED`)).items.map((s) => [s.id, s.state])).toEqual([
      [expired.id, "EXPIRED"],
    ]);
    expect((await listShares(`${q}&state=ACTIVE&state=REVOKED`)).items.map((s) => s.state).sort()).toEqual([
      "ACTIVE",
      "REVOKED",
    ]);
    expect((await listShares(`${q}&sort=expires_at`)).items.map((s) => s.id)).toEqual([
      expired.id,
      revoked.id,
      active.id,
    ]);
    expect((await listShares(`${q}&player_id=viewer&purpose=PREVIEW`)).total).toBe(1);
    expect(
      (
        await listShares(`${q}&created_at_to=${encodeURIComponent(new Date(Date.now() - 3_600_000).toISOString())}`)
      ).items.map((s) => s.id),
    ).toEqual([expired.id]);
    const page = await listShares(`${q}&page_size=2&page=2`);
    expect(page).toMatchObject({ total: 3, items: [{ id: expired.id }] });
    expect((await listShares("?item_id=not-a-uuid")).total).toBe(0);
  });
});
