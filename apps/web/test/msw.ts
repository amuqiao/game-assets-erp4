// The mocked api (ADR-0037 §1): handlers answer the contract's paths with the typed fixtures.
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { ALLOCATORS, EXPORTERS } from "./album-fixtures.ts";
import { GAMES, JOB_TYPES, PRODUCTS, page, SYSTEM_STATUS } from "./fixtures.ts";
import { CARD_LAB_PRODUCTS } from "./item-fixtures.ts";

export const server = setupServer(
  http.get("/api/games", () => HttpResponse.json(GAMES)),
  http.get("/api/games/:gameId/products", ({ params }) =>
    HttpResponse.json(params.gameId === "card-lab" ? CARD_LAB_PRODUCTS : PRODUCTS),
  ),
  http.get("/api/games/:gameId/job-types", ({ params }) =>
    HttpResponse.json(params.gameId === "card-lab" ? page([]) : JOB_TYPES),
  ),
  http.get("/api/system-status", () => HttpResponse.json(SYSTEM_STATUS)),
  http.get("/api/games/:gameId/album-placements", () => HttpResponse.json(page([]))),
  http.get("/api/games/:gameId/allocators", () => HttpResponse.json(ALLOCATORS)),
  http.get("/api/games/:gameId/exporters", () => HttpResponse.json(EXPORTERS)),
  http.get("/api/games/:gameId/albums", () => HttpResponse.json(page([]))),
  http.get("/api/games/:gameId/players", () => HttpResponse.json(page([]))),
  http.get("/api/games/:gameId/audit-records", () => HttpResponse.json(page([]))),
  http.get("/api/games/:gameId/config-issues", () => HttpResponse.json(page([]))),
  http.get("/api/games/:gameId/schedules", () => HttpResponse.json(page([]))),
  http.get("/api/games/:gameId/product-plan", () => HttpResponse.json({ entries: [], computed_at: null })),
  http.get("/api/games/:gameId/products/:productId/changes", () => HttpResponse.json(page([]))),
);

export const problem = (status: number, code: string, title: string) =>
  HttpResponse.json(
    { type: "about:blank", title, status, code, request_id: "test-request" },
    { status, headers: { "Content-Type": "application/problem+json" } },
  );
