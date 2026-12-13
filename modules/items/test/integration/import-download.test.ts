// I11 and I6/I7 end to end on PostgreSQL and MinIO through Fastify: multipart import (201, same key same content 200,
// other content 409, the game's content check, media types, 413 over the limit, audit record), then streamed downloads
// with ETag, 304 and Content-Disposition, and a missing object as 404 ITEM_CONTENT_MISSING.

import { Writable } from "node:stream";
import { blobKey, createAudit, createHttpServer, createLogger, type HttpServer } from "@erp4/platform";
import { defineProduct, REPORT_MEDIA_TYPE } from "@erp4/sdk";
import { parse } from "content-disposition";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { itemsParts } from "../../module.ts";
import { asCli, cardGame, frozenReferences, GAME, type Harness, openHarness, registryOf } from "./harness.ts";

const HOST = { host: "127.0.0.1:5401" };

/** A product whose size the server reads from the content, with its own limit above the default 64 bytes. */
const stripProduct = defineProduct({
  id: "strip",
  title: "条",
  attributes: [
    { name: "name", title: "名称", type: "STRING", required: true, source: "GIVEN", key: true },
    { name: "length", title: "长度", type: "INTEGER", constraints: { max: 120 }, required: true, source: "MEASURED" },
    { name: "made_by", title: "产自", type: "STRING", required: false, source: "PRODUCED" },
    { name: "maker", title: "制作者", type: "STRING", required: false, source: "GIVEN" },
  ],
  title_attribute: "name",
  media: { content: ["text/plain"], max_bytes: 128 },
  importable: true,
  validate_content: () => [],
  measure_content: (content) => ({ length: content.byteLength }),
  derive_produced: (attributes) => (attributes.maker === undefined ? {} : { made_by: `by ${attributes.maker}` }),
});
let h: Harness;
let app: HttpServer;

beforeAll(async () => {
  h = await openHarness();
  const cards = cardGame();
  const registry = registryOf([{ ...cards, products: [...cards.products, stripProduct] }]);
  const parts = itemsParts({
    registry,
    errors: registry.errors,
    database: h.database,
    storage: h.storage,
    audit: createAudit(),
    games: { leftProducts: async () => [], lockProducts: async () => undefined },
    references: frozenReferences(),
    jobs: {} as never,
    images: h.images,
    audio: h.audio,
    importMaxBytes: 64,
  });
  await asCli(() => h.database.transaction((tx) => parts.service.syncGradeLadders(tx, { regrade: true })));
  const logger = createLogger({ level: "fatal", destination: new Writable({ write: (_c, _e, done) => done() }) });
  app = await createHttpServer({ logger, errors: registry.errors });
  for (const route of parts.routes) app.route(route);
  await app.ready();
});

afterAll(async () => {
  await app.close();
  await h.close();
});

interface Part {
  readonly name: string;
  readonly value: string | Uint8Array;
  readonly type?: string;
}

/** A multipart/form-data body: string parts are fields, byte parts are files with a file name. */
function form(parts: readonly Part[]) {
  const boundary = "----erp4test";
  const chunks: Buffer[] = [];
  for (const part of parts) {
    const file = typeof part.value !== "string";
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${part.name}"${file ? `; filename="${part.name}.bin"` : ""}\r\n` +
          (part.type ? `Content-Type: ${part.type}\r\n` : "") +
          "\r\n",
      ),
      Buffer.from(part.value),
      Buffer.from("\r\n"),
    );
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}

const bytes = (text: string) => new TextEncoder().encode(text);
const metadata = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    product_id: "card",
    attributes: { name: "导入卡", cost: 6 },
    sources: [],
    import_key: "k1",
    ...extra,
  });

async function importItem(parts: readonly Part[]) {
  const body = form(parts);
  return app.inject({
    method: "POST",
    url: `/api/games/${GAME}/items:import`,
    headers: { ...HOST, "x-client": "CLI", ...body.headers },
    payload: body.payload,
  });
}

describe("I11 import", () => {
  let id: string;

  test("201 with the item and Location; the same key and content answers 200 with the same item", async () => {
    const parts = [
      { name: "metadata", value: metadata() },
      { name: "content", value: bytes("pixels"), type: "image/png" },
    ];
    const first = await importItem(parts);
    expect(first.statusCode).toBe(201);
    const item = first.json();
    id = item.id;
    expect(first.headers.location).toBe(`/api/games/${GAME}/items/${id}`);
    expect(item).toMatchObject({
      product_id: "card",
      title: "导入卡",
      grade: "rare",
      attributes: { name: "导入卡", cost: 6 },
      media_type: "image/png",
      content: { size_bytes: 6, media_type: "image/png" },
      report: null,
      sources: [],
      producer_job_id: null,
      thumbnail: { item_id: id },
    });
    const replay = await importItem(parts);
    expect(replay.statusCode).toBe(200);
    expect(replay.json().id).toBe(id);
    const audit = await h.database.pool.query(
      "SELECT action, source, object_id FROM audit.records WHERE object_id = $1",
      [id],
    );
    expect(audit.rows).toEqual([{ action: "ITEM_IMPORT", source: "CLI", object_id: id }]);
    const ledger = await h.database.pool.query("SELECT unreferenced_since FROM items.blobs WHERE sha256 = $1", [
      item.content.sha256,
    ]);
    expect(ledger.rows).toEqual([{ unreferenced_since: null }]);
  });

  test("PRODUCED attributes the product derives from the given ones are stored; sending them is refused", async () => {
    const strip = (attributes: Record<string, unknown>) =>
      importItem([
        {
          name: "metadata",
          value: JSON.stringify({ product_id: "strip", attributes, sources: [], import_key: "derive-1" }),
        },
        { name: "content", value: bytes("abc"), type: "text/plain" },
      ]);
    const ok = await strip({ name: "条", maker: "ann" });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().attributes.made_by).toBe("by ann");
    expect((await strip({ name: "条", maker: "ann", made_by: "x" })).statusCode).toBe(422);
  });

  test("the same key with other content is 409 IMPORT_KEY_CONFLICT", async () => {
    const response = await importItem([
      { name: "metadata", value: metadata() },
      { name: "content", value: bytes("other"), type: "image/png" },
    ]);
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: "IMPORT_KEY_CONFLICT" });
  });

  test("attributes, media types, the content check and sources are checked with field pointers", async () => {
    const bad = await importItem([
      { name: "metadata", value: metadata({ import_key: "k2", attributes: { cost: "6" } }) },
      { name: "content", value: bytes("p"), type: "image/png" },
    ]);
    expect(bad.statusCode).toBe(422);
    expect(bad.json()).toMatchObject({
      code: "ITEM_ATTRIBUTE_INVALID",
      errors: [
        { pointer: "/metadata/attributes/name", code: "REQUIRED" },
        { pointer: "/metadata/attributes/cost", code: "TYPE_MISMATCH" },
      ],
    });
    const media = await importItem([
      { name: "metadata", value: metadata({ import_key: "k3" }) },
      { name: "content", value: bytes("p"), type: "image/gif" },
      { name: "report", value: bytes("{}"), type: REPORT_MEDIA_TYPE },
    ]);
    expect(media.json()).toMatchObject({
      code: "MEDIA_TYPE_NOT_ALLOWED",
      errors: [
        { pointer: "/content/media_type", code: "NOT_ALLOWED" },
        { pointer: "/report/media_type", code: "NOT_ALLOWED" },
      ],
    });
    const empty = await importItem([
      { name: "metadata", value: metadata({ import_key: "k4" }) },
      { name: "content", value: new Uint8Array(0), type: "image/png" },
    ]);
    expect(empty.json()).toMatchObject({ code: "ITEM_CONTENT_INVALID", detail: "原件为空" });
    const sources = await importItem([
      {
        name: "metadata",
        value: JSON.stringify({
          product_id: "deck",
          attributes: { name: "卡组" },
          sources: [{ role: "lead", position: null, item_id: "0193a000-0000-7000-8000-0000000000aa" }],
          import_key: "k5",
        }),
      },
      { name: "content", value: bytes("{}"), type: "application/json" },
    ]);
    expect(sources.json()).toMatchObject({
      code: "VALIDATION_FAILED",
      errors: [{ pointer: "/metadata/sources/0/item_id", code: "REF_NOT_FOUND" }],
    });
    const product = await importItem([
      { name: "metadata", value: metadata({ import_key: "k6", product_id: "nope" }) },
      { name: "content", value: bytes("p"), type: "image/png" },
    ]);
    expect(product.json()).toMatchObject({ code: "PRODUCT_NOT_FOUND", status: 422 });
  });

  test("the form shape is validated: missing content, bad metadata JSON, unknown parts, not multipart", async () => {
    const missing = await importItem([{ name: "metadata", value: metadata({ import_key: "k7" }) }]);
    expect(missing.statusCode).toBe(400);
    expect(missing.json()).toMatchObject({
      code: "INVALID_REQUEST",
      errors: [{ pointer: "/content", code: "REQUIRED" }],
    });
    const notJson = await importItem([
      { name: "metadata", value: "{not json" },
      { name: "content", value: bytes("p"), type: "image/png" },
    ]);
    expect(notJson.json()).toMatchObject({ code: "INVALID_REQUEST", errors: [{ pointer: "/metadata" }] });
    const unknown = await importItem([
      { name: "metadata", value: metadata({ import_key: "k8" }) },
      { name: "content", value: bytes("p"), type: "image/png" },
      { name: "extra", value: "x" },
    ]);
    expect(unknown.json()).toMatchObject({ errors: [{ pointer: "/extra", code: "UNKNOWN_FIELD" }] });
    const json = await app.inject({
      method: "POST",
      url: `/api/games/${GAME}/items:import`,
      headers: { ...HOST, "x-client": "CLI" },
      payload: { metadata: {} },
    });
    expect(json.json()).toMatchObject({ errors: [{ pointer: "/headers/content-type", code: "NOT_ALLOWED" }] });
  });

  test("a file over the configured limit is 413 PAYLOAD_TOO_LARGE", async () => {
    const response = await importItem([
      { name: "metadata", value: metadata({ import_key: "k9" }) },
      { name: "content", value: new Uint8Array(65).fill(1), type: "image/png" },
    ]);
    expect(response.statusCode).toBe(413);
    expect(response.json()).toMatchObject({ code: "PAYLOAD_TOO_LARGE" });
  });

  test("MEASURED attributes are read by the server, never sent; the limit is the product's (ADR-0042 §1, §7)", async () => {
    const strip = (key: string, attributes: Record<string, unknown>, size: number) =>
      importItem([
        { name: "metadata", value: JSON.stringify({ product_id: "strip", attributes, sources: [], import_key: key }) },
        { name: "content", value: new Uint8Array(size).fill(1), type: "text/plain" },
      ]);
    const created = await strip("s1", { name: "条" }, 100);
    expect(created.statusCode).toBe(201);
    expect(created.json().attributes).toEqual({ name: "条", length: 100 });
    expect((await strip("s1", { name: "条" }, 100)).statusCode).toBe(200);
    const sent = await strip("s2", { name: "条", length: 100 }, 100);
    expect(sent.statusCode).toBe(422);
    expect(sent.json()).toMatchObject({
      code: "ITEM_ATTRIBUTE_INVALID",
      errors: [{ pointer: "/metadata/attributes/length", code: "NOT_ALLOWED" }],
    });
    // A PRODUCED attribute is written by the producing Job only: an import may not send it either (ADR-0023 §1).
    const produced = await strip("s2b", { name: "条", made_by: "someone" }, 100);
    expect(produced.statusCode).toBe(422);
    expect(produced.json()).toMatchObject({
      code: "ITEM_ATTRIBUTE_INVALID",
      errors: [{ pointer: "/metadata/attributes/made_by", code: "NOT_ALLOWED" }],
    });
    const refused = await strip("s3", { name: "条" }, 121);
    expect(refused.json()).toMatchObject({ code: "ITEM_CONTENT_INVALID" });
    expect((await strip("s4", { name: "条" }, 129)).statusCode).toBe(413);
    const card = await importItem([
      { name: "metadata", value: metadata({ import_key: "k10", attributes: { name: "卡", power: 1.5 } }) },
      { name: "content", value: bytes("p"), type: "image/png" },
    ]);
    expect(card.json()).toMatchObject({ errors: [{ pointer: "/metadata/attributes/power", code: "NOT_ALLOWED" }] });
  });

  test("I6 streams the content with ETag, immutable caching and the download name; If-None-Match answers 304", async () => {
    const response = await app.inject({ method: "GET", url: `/api/games/${GAME}/items/${id}/content`, headers: HOST });
    expect(response.statusCode).toBe(200);
    expect(response.body).toBe("pixels");
    const etag = response.headers.etag as string;
    expect(etag).toMatch(/^"[0-9a-f]{64}"$/);
    expect(response.headers["content-type"]).toBe("image/png");
    expect(response.headers["cache-control"]).toContain("immutable");
    const disposition = parse(String(response.headers["content-disposition"]));
    expect(disposition.type).toBe("inline");
    expect(disposition.parameters.filename).toBe(`件-导入卡-${id.slice(-6)}.png`);
    const cached = await app.inject({
      method: "GET",
      url: `/api/games/${GAME}/items/${id}/content`,
      headers: { ...HOST, "if-none-match": `W/${etag}` },
    });
    expect(cached.statusCode).toBe(304);
    expect(cached.body).toBe("");
    expect(cached.headers.etag).toBe(etag);
  });

  test("I7: no report is 404 ITEM_HAS_NO_REPORT; a report streams with its media type", async () => {
    const none = await app.inject({ method: "GET", url: `/api/games/${GAME}/items/${id}/report`, headers: HOST });
    expect(none.statusCode).toBe(404);
    expect(none.json()).toMatchObject({ code: "ITEM_HAS_NO_REPORT" });
    const report = JSON.stringify({ blocks: [{ kind: "METRIC", label: "张数", value: 3 }] });
    const created = await importItem([
      {
        name: "metadata",
        value: JSON.stringify({ product_id: "deck", attributes: { name: "卡组" }, sources: [], import_key: "r1" }),
      },
      { name: "content", value: bytes("{}"), type: "application/json" },
      { name: "report", value: bytes(report), type: REPORT_MEDIA_TYPE },
    ]);
    expect(created.statusCode).toBe(201);
    const deckId = created.json().id as string;
    const response = await app.inject({
      method: "GET",
      url: `/api/games/${GAME}/items/${deckId}/report`,
      headers: HOST,
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe(REPORT_MEDIA_TYPE);
    expect(response.json()).toEqual(JSON.parse(report));
  });

  test("I11: a report that is not a ReportDocument is 422 ITEM_REPORT_INVALID with the field path", async () => {
    const bad = JSON.stringify({ blocks: [{ kind: "LIST", entries: [1] }] });
    const response = await importItem([
      {
        name: "metadata",
        value: JSON.stringify({ product_id: "deck", attributes: { name: "卡组" }, sources: [], import_key: "r2" }),
      },
      { name: "content", value: bytes("{}"), type: "application/json" },
      { name: "report", value: bytes(bad), type: REPORT_MEDIA_TYPE },
    ]);
    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({ code: "ITEM_REPORT_INVALID" });
    expect(response.json().detail).toContain("blocks.0.entries.0");
  });

  test("a missing object is 404 ITEM_CONTENT_MISSING; an unknown item is 404 NOT_FOUND", async () => {
    const item = (await app.inject({ method: "GET", url: `/api/games/${GAME}/items/${id}`, headers: HOST })).json();
    await h.storage.delete(blobKey(item.content.sha256));
    const missing = await app.inject({ method: "GET", url: `/api/games/${GAME}/items/${id}/content`, headers: HOST });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ code: "ITEM_CONTENT_MISSING" });
    const unknown = await app.inject({ method: "GET", url: `/api/games/${GAME}/items/i1/content`, headers: HOST });
    expect(unknown.json()).toMatchObject({ code: "NOT_FOUND", status: 404 });
  });
});
