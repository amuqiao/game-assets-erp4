// The Swagger UI of the local api (`/api/docs`, @fastify/swagger-ui): reachable, serving the same document as
// `/api/openapi.json`, and invisible in it (the 0040 ↔ OpenAPI comparison would refuse a path outside the inventory).
// And the play token never reaches a log line: the request line has no headers, `authorization` is redacted wherever
// it is logged, and a failing gateway request logs its error without the token.
import { Writable } from "node:stream";
import { createLogger, type HttpServer } from "@erp4/platform";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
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
const SECRET = "Q3VyaW91cy1hYm91dC10aGUtdG9rZW4tYXJlLXlvdT8";
const TOKEN = `0190f3c4-8b4a-7c3e-9f00-0123456789ab.${SECRET}`;

const lines: string[] = [];
let app: HttpServer;
beforeAll(async () => {
  const destination = new Writable({
    write(chunk, _encoding, done) {
      lines.push(String(chunk));
      done();
    },
  });
  app = await createOfflineApiApp(async () => STATUS, { logger: createLogger({ level: "trace", destination }) });
});
afterAll(() => app.close());

describe("Swagger UI at /api/docs", () => {
  test("serves the UI and its assets on the local api", async () => {
    for (const url of [
      "/api/docs",
      "/api/docs/",
      "/api/docs/static/swagger-ui.css",
      "/api/docs/static/swagger-initializer.js",
    ]) {
      const response = await app.inject({ method: "GET", url, headers: HOST });
      expect(response.statusCode, url).toBe(200);
    }
    const page = await app.inject({ method: "GET", url: "/api/docs", headers: HOST });
    expect(page.headers["content-type"]).toMatch(/^text\/html/);
  });

  test("serves the same document as /api/openapi.json, and none of its own routes is in it", async () => {
    const contract = (await app.inject({ method: "GET", url: "/api/openapi.json", headers: HOST })).json();
    const docs = (await app.inject({ method: "GET", url: "/api/docs/json", headers: HOST })).json();
    expect(docs).toEqual(contract);
    const paths = Object.keys(contract.paths as Record<string, unknown>);
    expect(paths.filter((path) => path.startsWith("/api/docs") || path.startsWith("/players"))).toEqual([]);
  });

  test("the local access guard covers it", async () => {
    const response = await app.inject({ method: "GET", url: "/api/docs", headers: { host: "evil.example:5401" } });
    expect(response.statusCode).toBe(400);
  });
});

describe("the play token in logs", () => {
  test("gateway requests, refused or failing, log no token", async () => {
    // Well-formed: the offline app has no database, so the request fails with a logged 500 after reading the token.
    const failing = await app.inject({
      method: "GET",
      url: "/api/play/share",
      headers: { ...HOST, authorization: `Bearer ${TOKEN}` },
    });
    expect(failing.statusCode).toBe(500);
    const refused = await app.inject({
      method: "GET",
      url: `/api/play/content?x=1`,
      headers: { ...HOST, authorization: `Bearer ${SECRET}` },
    });
    expect(refused.statusCode).toBe(400);
    await new Promise((resolve) => setImmediate(resolve));
    const log = lines.join("");
    expect(log).toContain("http.unhandled_error");
    expect(log).toContain("http.request_completed");
    expect(log).not.toContain(SECRET);
  });

  test("an authorization header logged with a request is redacted or never serialised", async () => {
    // Fastify's `req` serializer keeps method, url and addresses only; a plain headers object is redacted by pino.
    app.log.info({ req: { headers: { authorization: `Bearer ${TOKEN}` } } }, "a request with its headers");
    app.log.info({ headers: { authorization: `Bearer ${TOKEN}` } }, "headers");
    app.log.info({ upstream: { headers: { authorization: `Bearer ${TOKEN}` } } }, "nested headers");
    await new Promise((resolve) => setImmediate(resolve));
    const logged = lines.slice(-3).map((line) => JSON.parse(line));
    expect(logged[0].req.headers).toBeUndefined();
    expect(logged[1].headers.authorization).toBe("[REDACTED]");
    expect(logged[2].upstream.headers.authorization).toBe("[REDACTED]");
    expect(lines.join("")).not.toContain(SECRET);
  });
});
