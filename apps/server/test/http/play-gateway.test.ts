// The play gateway's route group (ADR-0013 §3, ADR-0029 §3, ADR-0039 §1) on the api listener as the process builds it:
// CORS answers only inside the group's prefixed scope, only for `Origin: null`, only GET with `Authorization`; the
// local access guard lets preflights through without `X-Client` but still checks `Host`; outside the scope no route
// answers a preflight, so writes stay behind `X-Client`.
import type { HttpServer } from "@erp4/platform";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { PLAY_GATEWAY, routeGroupProblems } from "../../host/http/route-groups.ts";
import { createOfflineApiApp } from "../../host/openapi.ts";
import type { SystemStatus } from "../../host/system-status.ts";

const HOST = { host: "127.0.0.1:5401" };
const STATUS: SystemStatus = {
  database: { status: "UP", migration_version: null },
  object_storage: { status: "UP" },
  worker: { status: "UP", last_heartbeat_at: null },
  play_gateway: { status: "DISABLED", address: null },
  config_issues: [],
};

let app: HttpServer;
beforeAll(async () => {
  app = await createOfflineApiApp(async () => STATUS);
});
afterAll(() => app.close());

const preflight = (url: string, method: string, headers: Record<string, string> = {}) =>
  app.inject({
    method: "OPTIONS",
    url,
    headers: { ...HOST, origin: "null", "access-control-request-method": method, ...headers },
  });

const corsHeaders = (headers: Record<string, unknown>) =>
  Object.keys(headers).filter((name) => name.startsWith("access-control-"));

describe("CORS inside the play gateway's scope", () => {
  test("a sandboxed player's GET preflight with Authorization is allowed", async () => {
    const response = await preflight("/api/play/share", "GET", { "access-control-request-headers": "authorization" });
    expect(response.statusCode).toBe(204);
    expect(response.headers["access-control-allow-origin"]).toBe("null");
    expect(response.headers["access-control-allow-methods"]).toBe("GET");
    expect(response.headers["access-control-allow-headers"]).toBe("Authorization");
    expect(String(response.headers.vary)).toMatch(/Origin/);
    expect(response.headers["access-control-allow-credentials"]).toBeUndefined();
  });

  test("a preflight for POST with X-Client is not allowed by the browser: neither is announced", async () => {
    const response = await preflight("/api/play/content", "POST", {
      "access-control-request-headers": "x-client, content-type",
    });
    expect(String(response.headers["access-control-allow-methods"])).not.toMatch(/POST/i);
    expect(String(response.headers["access-control-allow-headers"])).not.toMatch(/x-client/i);
  });

  test("another origin gets no Access-Control-Allow-Origin", async () => {
    const response = await preflight("/api/play/share", "GET", { origin: "http://evil.example" });
    expect(response.headers["access-control-allow-origin"]).toBeUndefined();
  });

  test("an actual gateway request from the player carries the CORS headers (ETag readable)", async () => {
    const response = await app.inject({ method: "GET", url: "/api/play/share", headers: { ...HOST, origin: "null" } });
    expect(response.statusCode).toBe(404);
    expect(response.headers["access-control-allow-origin"]).toBe("null");
    expect(response.headers["access-control-expose-headers"]).toBe("ETag");
  });
});

describe("no CORS outside the scope", () => {
  test("a write route's preflight from Origin: null gets no CORS headers", async () => {
    const response = await preflight("/api/games/example/play-shares", "POST", {
      "access-control-request-headers": "x-client, content-type",
    });
    expect(response.statusCode).toBe(404);
    expect(corsHeaders(response.headers)).toEqual([]);
  });

  test.each(["/api/playground", "/api/play", "/api/games"])("OPTIONS %s gets no CORS headers", async (url) => {
    const response = await preflight(url, "GET");
    expect(corsHeaders(response.headers)).toEqual([]);
  });

  test("player pages answer no preflight: only the static scope's Access-Control-Allow-Origin: *", async () => {
    const response = await preflight("/players/example/level.html", "GET", {
      "access-control-request-headers": "x-client",
    });
    expect(response.statusCode).toBe(404);
    expect(corsHeaders(response.headers)).toEqual(["access-control-allow-origin"]);
    expect(response.headers["access-control-allow-origin"]).toBe("*");
  });

  test("other GETs from Origin: null get no CORS headers", async () => {
    const response = await app.inject({ method: "GET", url: "/api/games", headers: { ...HOST, origin: "null" } });
    expect(response.statusCode).toBe(200);
    expect(corsHeaders(response.headers)).toEqual([]);
  });
});

describe("the local access guard and preflights", () => {
  test("a preflight passes without X-Client; a plain OPTIONS still needs it", async () => {
    expect((await preflight("/api/play/share", "GET")).statusCode).toBe(204);
    const plain = await app.inject({ method: "OPTIONS", url: "/api/play/share", headers: { ...HOST, origin: "null" } });
    expect(plain.statusCode).toBe(400);
    expect(plain.json()).toMatchObject({ errors: [{ pointer: "/headers/x-client", code: "REQUIRED" }] });
  });

  test("a preflight with a foreign Host is still refused", async () => {
    const response = await preflight("/api/play/share", "GET", { host: "evil.example:5401" });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ errors: [{ pointer: "/headers/host" }] });
  });
});

describe("the group's prefix", () => {
  test("is no string prefix of any route outside the group", async () => {
    const document = (await app.inject({ method: "GET", url: "/api/openapi.json", headers: HOST })).json();
    const paths = Object.keys(document.paths as Record<string, unknown>);
    const bare = PLAY_GATEWAY.prefix.slice(0, -1);
    expect(paths.filter((path) => path.startsWith(bare)).sort()).toEqual(
      ["/api/play/content", "/api/play/share", "/api/play/sources/{role}"].sort(),
    );
  });

  test("assembly refuses unknown groups, grouped routes outside the prefix and other routes under it", () => {
    const route = (url: string, group?: string) => ({
      method: "GET" as const,
      url,
      handler: async () => null,
      ...(group === undefined ? {} : { group }),
    });
    expect(
      routeGroupProblems([route("/api/play/share", "play-gateway"), route("/api/games"), route("/api/playground")]),
    ).toEqual([]);
    expect(
      routeGroupProblems([
        route("/api/play/share"),
        route("/api/games/x/play", "play-gateway"),
        route("/api/play/", "play-gateway"),
        route("/api/x", "nope"),
      ]),
    ).toEqual([
      "route /api/play/share is not in group play-gateway but starts with its prefix /api/play/",
      "route /api/games/x/play of group play-gateway is not under its prefix /api/play/",
      "route /api/play/ of group play-gateway is not under its prefix /api/play/",
      "route /api/x names unknown route group nope",
    ]);
  });
});
