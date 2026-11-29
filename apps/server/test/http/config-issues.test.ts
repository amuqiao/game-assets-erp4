// Y2 `GET /config-issues` (ADR-0040 §2.10): the host's route over the frozen checkers' summary — one read
// transaction, the summary's order kept, paged, 404 for an unknown game (the summary itself is tested with the
// platform registries and the images checker on PostgreSQL).
import { Writable } from "node:stream";
import {
  type ConfigIssues,
  createErrorRegistry,
  createHttpServer,
  createLogger,
  type Database,
  type FrozenRegistry,
  type HttpServer,
  PLATFORM_ERRORS,
  type Tx,
} from "@erp4/platform";
import { afterAll, beforeAll, expect, test } from "vitest";
import { configIssueRoutes } from "../../host/config-issues.ts";

let app: HttpServer;
const transactions: string[] = [];

beforeAll(async () => {
  const issues: ConfigIssues = {
    issues: async (_tx, gameId) =>
      gameId === "g"
        ? ["A_ONE", "B_TWO", "C_THREE"].map((code) => ({
            code,
            title: code,
            detail: null,
            object: { kind: "PRODUCT", id: "p", name: "产品" },
          }))
        : [],
  };
  const database: Pick<Database, "transaction"> = {
    transaction: async (work) => {
      transactions.push("open");
      return work({} as Tx);
    },
  };
  const registry: Pick<FrozenRegistry, "game"> = {
    game: (id) => (id === "g" || id === "h" ? ({ id } as unknown as ReturnType<FrozenRegistry["game"]>) : undefined),
  };
  app = await createHttpServer({
    logger: createLogger({ level: "fatal", destination: new Writable({ write: (_c, _e, done) => done() }) }),
    errors: createErrorRegistry(PLATFORM_ERRORS),
  });
  for (const route of configIssueRoutes({ issues, registry, database })) app.route(route);
  await app.ready();
});

afterAll(async () => {
  await app?.close();
});

const get = async (url: string) => {
  const response = await app.inject({ method: "GET", url, headers: { host: "127.0.0.1:5401" } });
  return { status: response.statusCode, body: response.json() };
};

test("the summary in its order, paged, read in one transaction", async () => {
  transactions.length = 0;
  const all = await get("/api/games/g/config-issues");
  expect(all.status).toBe(200);
  expect(all.body).toMatchObject({ total: 3, page: 1, page_size: 50 });
  expect(all.body.items.map((i: { code: string }) => i.code)).toEqual(["A_ONE", "B_TWO", "C_THREE"]);
  expect(all.body.items[0]).toEqual({
    code: "A_ONE",
    title: "A_ONE",
    detail: null,
    object: { kind: "PRODUCT", id: "p", name: "产品" },
  });
  expect(transactions).toEqual(["open"]);
  const second = await get("/api/games/g/config-issues?page=2&page_size=2");
  expect(second.body).toMatchObject({ total: 3, page: 2, page_size: 2 });
  expect(second.body.items.map((i: { code: string }) => i.code)).toEqual(["C_THREE"]);
  expect((await get("/api/games/h/config-issues")).body).toEqual({ items: [], total: 0, page: 1, page_size: 50 });
});

test("an unknown game is 404", async () => {
  expect((await get("/api/games/nope/config-issues")).status).toBe(404);
});
