// Player builds on the api listener (ADR-0029 §1, §3): `/players/<game>/**` serves the build with the sandbox CSP,
// `nosniff`, `no-referrer` and `Access-Control-Allow-Origin: *` on every response — 404s for missing files, unknown
// games, dot files and traversal included — and never serves anything outside the build root.
import { connect } from "node:net";
import type { HttpServer } from "@erp4/platform";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { playerBuilds } from "../../host/http/players.ts";
import { createOfflineApiApp } from "../../host/openapi.ts";
import type { SystemStatus } from "../../host/system-status.ts";
import { type PlayerBuildFixture, playerBuildFixture, toyGame } from "../fixtures/player-build.ts";

const HOST = { host: "127.0.0.1:5401" };
const STATUS: SystemStatus = {
  database: { status: "UP", migration_version: null },
  object_storage: { status: "UP" },
  worker: { status: "UP", last_heartbeat_at: null },
  play_gateway: { status: "DISABLED", address: null },
  config_issues: [],
};

let fixture: PlayerBuildFixture;
let app: HttpServer;
beforeAll(async () => {
  fixture = playerBuildFixture();
  app = await createOfflineApiApp(async () => STATUS, { players: playerBuilds([toyGame()], fixture.gamesDir) });
});
afterAll(async () => {
  await app.close();
  fixture.remove();
});

const get = (url: string, method: "GET" | "HEAD" = "GET") => app.inject({ method, url, headers: HOST });

/** The headers every response under `/players/` carries. */
function expectPlayerHeaders(headers: Record<string, unknown>): void {
  expect(headers["content-security-policy"]).toBe("sandbox allow-scripts");
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["referrer-policy"]).toBe("no-referrer");
  expect(headers["access-control-allow-origin"]).toBe("*");
  expect(headers["access-control-allow-credentials"]).toBeUndefined();
  // Helmet defaults that would break a framed, opaque-origin player stay off.
  expect(headers["x-frame-options"]).toBeUndefined();
  expect(headers["cross-origin-resource-policy"]).toBeUndefined();
  expect(headers["strict-transport-security"]).toBeUndefined();
}

describe("serving a build", () => {
  test("the entry html, its assets and a directory with a trailing slash", async () => {
    const entry = await get("/players/toy/level.html");
    expect(entry.statusCode).toBe(200);
    expect(entry.headers["content-type"]).toMatch(/^text\/html/);
    expect(entry.body).toContain("<title>level</title>");
    expectPlayerHeaders(entry.headers);

    const asset = await get("/players/toy/assets/a.js");
    expect(asset.statusCode).toBe(200);
    expect(asset.headers["content-type"]).toMatch(/javascript/);
    expectPlayerHeaders(asset.headers);

    const directory = await get("/players/toy/view/");
    expect(directory.statusCode).toBe(200);
    expect(directory.body).toContain("<title>view</title>");

    const head = await get("/players/toy/level.html", "HEAD");
    expect(head.statusCode).toBe(200);
    expectPlayerHeaders(head.headers);
  });

  test("a revalidated file (304) keeps the headers", async () => {
    const first = await get("/players/toy/level.html");
    const again = await app.inject({
      method: "GET",
      url: "/players/toy/level.html",
      headers: { ...HOST, "if-none-match": String(first.headers.etag) },
    });
    expect(again.statusCode).toBe(304);
    expectPlayerHeaders(again.headers);
  });
});

describe("refusals carry the same headers and say nothing more than 404", () => {
  test.each(["/players/toy/missing.js", "/players/nope/level.html", "/players/toy", "/players/"])(
    "%s → 404 problem",
    async (url) => {
      const response = await get(url);
      expect(response.statusCode).toBe(404);
      expect(response.headers["content-type"]).toMatch(/^application\/problem\+json/);
      expect(response.json()).toMatchObject({ code: "NOT_FOUND", status: 404 });
      expectPlayerHeaders(response.headers);
    },
  );

  test.each([
    "/players/toy/.env",
    "/players/toy/%2eenv",
    "/players/toy/.erp4-sources.json",
    "/players/toy/assets/..%2f.env",
    "/players/toy/..%2f..%2fsrc%2fshared%2findex.ts",
    "/players/toy/assets%5c..%5c.env",
    "/players/toy/level.html%00.js",
  ])("dot files and traversal %s → 404, never the file", async (url) => {
    const response = await get(url);
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ code: "NOT_FOUND" });
    expect(response.body).not.toContain("SECRET");
    expect(response.body).not.toContain("rule");
    expectPlayerHeaders(response.headers);
  });

  test("encoded dots the router resolves out of /players/ reach the api's own 404, never the file", async () => {
    const response = await get("/players/toy/%2e%2e/%2e%2e/src/shared/index.ts");
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ code: "NOT_FOUND" });
    expect(response.body).not.toContain("rule");
  });

  test("a raw request line with `..` (no client-side normalisation) never leaves the build root", async () => {
    await app.listen({ host: "127.0.0.1", port: 0 });
    const address = app.server.address();
    if (address === null || typeof address === "string") throw new Error("not listening on TCP");
    const reply = await new Promise<string>((resolve, reject) => {
      const socket = connect(address.port, "127.0.0.1", () => {
        socket.write(
          "GET /players/toy/../../src/shared/index.ts HTTP/1.1\r\nHost: 127.0.0.1:5401\r\nConnection: close\r\n\r\n",
        );
      });
      let data = "";
      socket.on("data", (chunk) => {
        data += chunk.toString("utf8");
      });
      socket.on("end", () => resolve(data));
      socket.on("error", reject);
    });
    expect(reply).toMatch(/^HTTP\/1\.1 404/);
    expect(reply).not.toContain("export const rule");
  });
});
