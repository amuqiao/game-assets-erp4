// The LAN play listener (ADR-0029 §4, ADR-0039 §1): a second Fastify instance with the play gateway's route group and
// the player builds only — its whole route table is listed here — answering only the configured public Host (port
// included, without case). Everything else, the contract and its Swagger UI included, is a 404.
import type { HttpServer } from "@erp4/platform";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createLanApp } from "../../host/http/lan-app.ts";
import { playerBuilds } from "../../host/http/players.ts";
import { offlineAssembly } from "../../host/openapi.ts";
import { type PlayerBuildFixture, playerBuildFixture, toyGame } from "../fixtures/player-build.ts";

const PUBLIC_HOST = "Play.Lan.Example:5402";
const HOST = { host: PUBLIC_HOST };

let fixture: PlayerBuildFixture;
let app: HttpServer;
beforeAll(async () => {
  fixture = playerBuildFixture();
  app = await createLanApp({
    ...offlineAssembly(),
    players: playerBuilds([toyGame()], fixture.gamesDir),
    publicHost: PUBLIC_HOST,
  });
});
afterAll(async () => {
  await app.close();
  fixture.remove();
});

test("the route table holds the play gateway and the player builds, nothing else", () => {
  expect(app.printRoutes()).toBe(
    [
      "└── /",
      "    ├── api/play/",
      "    │   ├── s",
      "    │   │   ├── hare (GET, HEAD)",
      "    │   │   └── ources/",
      "    │   │       └── :role (GET, HEAD)",
      "    │   ├── content (GET, HEAD)",
      "    │   └── * (OPTIONS)",
      "    └── players/toy/",
      "        └── * (HEAD, GET)",
      "",
    ].join("\n"),
  );
});

describe("Host", () => {
  test.each(["Play.Lan.Example:5402", "play.lan.example:5402", "PLAY.LAN.EXAMPLE:5402"])(
    "%s is the public host (no case)",
    async (host) => {
      const response = await app.inject({ method: "GET", url: "/players/toy/level.html", headers: { host } });
      expect(response.statusCode).toBe(200);
    },
  );

  test.each(["127.0.0.1:5401", "localhost:5402", "play.lan.example", "play.lan.example:5401", "evil.example:5402"])(
    "%s is refused",
    async (host) => {
      const response = await app.inject({ method: "GET", url: "/api/play/share", headers: { host } });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ code: "INVALID_REQUEST", errors: [{ pointer: "/headers/host" }] });
    },
  );
});

describe("only the gateway and the players", () => {
  test.each([
    ["GET", "/api/games"],
    ["GET", "/api/openapi.json"],
    ["GET", "/api/docs"],
    ["GET", "/api/docs/json"],
    ["GET", "/api/system-status"],
    ["GET", "/api/games/toy/players"],
    ["GET", "/api/games/toy/play-shares"],
    ["POST", "/api/games/toy/play-shares"],
    ["POST", "/api/games/toy/play-shares/s1:revoke"],
    ["DELETE", "/api/games/toy/items/i1"],
  ] as const)("%s %s → 404", async (method, url) => {
    const response = await app.inject({ method, url, headers: HOST });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ code: "NOT_FOUND" });
  });

  test("the gateway answers here as on the local listener: a bad token is 404, the preflight is allowed", async () => {
    const share = await app.inject({ method: "GET", url: "/api/play/share", headers: { ...HOST, origin: "null" } });
    expect(share.statusCode).toBe(404);
    expect(share.json()).toMatchObject({ code: "PLAY_SHARE_NOT_FOUND" });
    expect(share.headers["access-control-allow-origin"]).toBe("null");

    const preflight = await app.inject({
      method: "OPTIONS",
      url: "/api/play/content",
      headers: {
        ...HOST,
        origin: "null",
        "access-control-request-method": "GET",
        "access-control-request-headers": "authorization",
      },
    });
    expect(preflight.statusCode).toBe(204);
    expect(preflight.headers["access-control-allow-origin"]).toBe("null");
    expect(preflight.headers["access-control-allow-headers"]).toBe("Authorization");
  });

  test("player pages carry the sandbox headers here too", async () => {
    const response = await app.inject({ method: "GET", url: "/players/toy/level.html", headers: HOST });
    expect(response.headers["content-security-policy"]).toBe("sandbox allow-scripts");
    expect(response.headers["access-control-allow-origin"]).toBe("*");
    const dotFile = await app.inject({ method: "GET", url: "/players/toy/.env", headers: HOST });
    expect(dotFile.statusCode).toBe(404);
    expect(dotFile.headers["content-security-policy"]).toBe("sandbox allow-scripts");
  });
});
