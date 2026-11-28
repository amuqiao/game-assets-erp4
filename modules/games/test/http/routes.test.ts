// G1–G3 through Fastify with the platform plugins; the database and the catalog are fakes (ADR-0037 http layer).
import { Writable } from "node:stream";
import { createHttpServer, createLogger, type HttpServer, type Tx } from "@erp4/platform";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { ProductRegistrations, RegistrationRow } from "../../application/ports.ts";
import { productDeclarationView } from "../../application/projection.ts";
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
  expect(body.items[0]).toMatchObject({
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
