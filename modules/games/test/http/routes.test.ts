// G1–G4 and G9 through Fastify with the platform plugins; the database and the catalog are fakes (ADR-0037 http layer).
import { Writable } from "node:stream";
import {
  createErrorRegistry,
  createHttpServer,
  createLogger,
  type HttpServer,
  PLATFORM_ERRORS,
  type Tx,
} from "@erp4/platform";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { ProductRegistrations, RegistrationRow } from "../../application/ports.ts";
import { productDeclarationView } from "../../application/projection.ts";
import { listErrorCodes, listPresets } from "../../application/queries.ts";
import { gamesRoutes } from "../../interface/routes.ts";
import { engineTypes, other, registryOf, sticker, stickers } from "../fixtures/registry.ts";

const HOST = { host: "127.0.0.1:5401" };
const registry = registryOf([stickers, other]);
const gone: RegistrationRow = {
  game_id: "stickers",
  product_id: "poster",
  declaration: { ...productDeclarationView(sticker), id: "poster", title: "海报" },
  position: 2,
  registered_at: new Date("2026-10-01T00:00:00Z"),
  deactivated_at: new Date("2026-11-01T00:00:00Z"),
};
const registrations = {
  listGame: async (_tx: Tx, gameId: string) => (gameId === "stickers" ? [gone] : []),
} as unknown as ProductRegistrations;

let app: HttpServer;
beforeAll(async () => {
  const logger = createLogger({ level: "fatal", destination: new Writable({ write: (_c, _e, done) => done() }) });
  app = await createHttpServer({ logger, errors: registry.errors, openapi: { title: "t", version: "0" } });
  const routes = gamesRoutes({
    registry,
    database: { transaction: (work) => work({} as Tx) },
    registrations,
    catalog: { types: () => engineTypes },
  });
  for (const route of routes) app.route(route);
  await app.ready();
});
afterAll(() => app.close());

const get = (url: string) => app.inject({ method: "GET", url, headers: HOST });

test("G1 lists the games in declaration order, paged", async () => {
  const all = await get("/api/games");
  expect(all.statusCode).toBe(200);
  expect(all.json()).toEqual({
    items: [
      { id: "stickers", title: "贴纸", error_prefix: "STICKERS" },
      { id: "other", title: "另一个", error_prefix: "OTHER" },
    ],
    total: 2,
    page: 1,
    page_size: 50,
  });
  const second = await get("/api/games?page=2&page_size=1");
  expect(second.json()).toMatchObject({ items: [{ id: "other" }], total: 2, page: 2, page_size: 1 });
});

test("G2 lists declared products, then deactivated ones with their last declaration", async () => {
  const response = await get("/api/games/stickers/products");
  expect(response.statusCode).toBe(200);
  const body = response.json();
  expect(body.total).toBe(3);
  expect(body.items.map((p: { id: string; deactivated_at: string | null }) => [p.id, p.deactivated_at])).toEqual([
    ["sticker", null],
    ["album", null],
    ["poster", "2026-11-01T00:00:00.000Z"],
  ]);
  expect(body.items[1].summary_attributes).toBeNull();
  expect(body.items[0]).toMatchObject({
    summary_attributes: sticker.summary_attributes,
    appearance: { icon: "STAR", color: null },
    attributes: [
      { name: "name", key: true },
      { name: "size", type: "DECIMAL", unit: "cm", constraints: { min: 0 } },
    ],
  });
});

test("G3 lists the game's types then platform types, never another game's", async () => {
  const response = await get("/api/games/stickers/job-types");
  expect(response.statusCode).toBe(200);
  const body = response.json();
  expect(body.items.map((t: { type: string; origin: string }) => [t.type, t.origin])).toEqual([
    ["stickers.bind", "GAME"],
    ["stickers.count", "GAME"],
    ["albums.export", "PLATFORM"],
  ]);
  const otherGame = (await get("/api/games/other/job-types")).json();
  expect(otherGame.items.map((t: { type: string }) => t.type)).toEqual(["albums.export"]);
});

test("registry lists accept page/page_size only, and an unknown game is GAME_NOT_FOUND", async () => {
  for (const url of ["/api/games/nope/products", "/api/games/nope/job-types"]) {
    const response = await get(url);
    expect(response.statusCode).toBe(404);
    expect(response.headers["content-type"]).toContain("application/problem+json");
    expect(response.json()).toMatchObject({ code: "GAME_NOT_FOUND", detail: "nope" });
  }
  const sorted = await get("/api/games/stickers/products?sort=title");
  expect(sorted.statusCode).toBe(400);
  expect(sorted.json()).toMatchObject({ code: "INVALID_REQUEST", errors: [{ code: "UNKNOWN_FIELD" }] });
  const tooBig = await get("/api/games?page_size=201");
  expect(tooBig.json()).toMatchObject({ code: "INVALID_REQUEST", errors: [{ pointer: "/query/page_size" }] });
});

test("G4 lists the game's presets in declaration order, `fill` defaulting to []", async () => {
  const game = {
    ...stickers,
    presets: [{ key: "quick", title: "快", description: "d", job_type: "x.y", params: { a: 1 } }],
  };
  const local = registryOf([game, other]);
  expect(listPresets(local, "stickers", { page: 1, page_size: 50 })).toEqual({
    items: [{ key: "quick", title: "快", description: "d", job_type: "x.y", params: { a: 1 }, fill: [] }],
    total: 1,
    page: 1,
    page_size: 50,
  });
  const empty = await get("/api/games/stickers/presets");
  expect(empty.statusCode).toBe(200);
  expect(empty.json()).toEqual({ items: [], total: 0, page: 1, page_size: 50 });
  expect((await get("/api/games/nope/presets")).json()).toMatchObject({ status: 404, code: "GAME_NOT_FOUND" });
});

test("G9 lists platform codes and the game's own, never another game's", async () => {
  const local = {
    ...registryOf([stickers, other]),
    errors: createErrorRegistry([
      ...PLATFORM_ERRORS,
      { code: "STICKERS_TORN", status: null, title: "撕坏了", retryable: false },
      { code: "OTHER_BROKEN", status: 422, title: "坏", retryable: false },
    ]),
  };
  const codes = listErrorCodes(local, "stickers", { page: 1, page_size: 200 }).items;
  expect(codes.find((c) => c.code === "STICKERS_TORN")).toEqual({
    code: "STICKERS_TORN",
    status: null,
    title: "撕坏了",
    hint: null,
    retryable: false,
    origin: "GAME",
  });
  expect(codes.find((c) => c.code === "NOT_FOUND")).toMatchObject({ status: 404, origin: "PLATFORM" });
  expect(codes.some((c) => c.code === "OTHER_BROKEN")).toBe(false);
  const served = await get("/api/games/stickers/error-codes");
  expect(served.statusCode).toBe(200);
  expect(served.json().items.map((c: { code: string }) => c.code)).toContain("INVALID_REQUEST");
});
