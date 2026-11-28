import spec from "@erp4/api-types/openapi.json" with { type: "json" };
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { humanize, type Io, run } from "../../src/main.ts";

const API = "http://127.0.0.1:5999";
const seen: Request[] = [];

const server = setupServer(
  http.get(`${API}/api/openapi.json`, () => HttpResponse.json(spec)),
  http.get(`${API}/api/games`, ({ request }) => {
    seen.push(request);
    return HttpResponse.json({
      items: [{ id: "example", title: "示例游戏", error_prefix: "EXAMPLE" }],
      total: 1,
      page: 1,
      page_size: 50,
    });
  }),
  http.get(`${API}/api/games/:gameId/products`, ({ params, request }) => {
    seen.push(request);
    if (params.gameId !== "example")
      return HttpResponse.json(
        { type: "about:blank", title: "游戏不存在", status: 404, code: "GAME_NOT_FOUND", request_id: "r1" },
        { status: 404, headers: { "Content-Type": "application/problem+json" } },
      );
    return HttpResponse.json({ items: [], total: 0, page: 1, page_size: 50 });
  }),
);

beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  server.resetHandlers();
  seen.length = 0;
});
afterAll(() => server.close());

function io(env: Record<string, string> = { ERP4_API_URL: API }) {
  const out: string[] = [];
  const err: string[] = [];
  const value: Io = { env, out: (text) => out.push(text), err: (text) => err.push(text) };
  return { value, out, err };
}

test("openapi prints the contract the api serves", async () => {
  const cli = io();
  expect(await run(["openapi"], cli.value)).toBe(0);
  expect(JSON.parse(cli.out.join(""))).toEqual(spec);
});

test("api calls an operation by its id with checked parameters", async () => {
  const cli = io();
  expect(await run(["api", "listGames", "--param", "page_size=50", "--json"], cli.value)).toBe(0);
  expect(JSON.parse(cli.out.join(""))).toMatchObject({ total: 1, items: [{ id: "example" }] });
  const [request] = seen;
  expect(new URL(request?.url ?? "").searchParams.get("page_size")).toBe("50");
  expect(request?.headers.get("x-request-id")).toMatch(/^[A-Za-z0-9._:-]+$/);
  expect(request?.headers.get("x-client")).toBeNull();
});

test("path parameters fill the path; people's output is a table", async () => {
  const cli = io();
  expect(await run(["api", "listGames"], cli.value)).toBe(0);
  expect(cli.out.join("")).toBe("id       title     error_prefix\nexample  示例游戏  EXAMPLE\n共 1 项");
  expect(await run(["api", "listProducts", "--param", "game_id=example"], cli.value)).toBe(0);
  expect(new URL(seen.at(-1)?.url ?? "").pathname).toBe("/api/games/example/products");
});

test("a problem answer is printed with its code and title, exit 1", async () => {
  const cli = io();
  expect(await run(["api", "listProducts", "--param", "game_id=nope"], cli.value)).toBe(1);
  expect(cli.err.join("")).toBe("错误 404 GAME_NOT_FOUND：游戏不存在");
});

test.each([
  [["api", "noSuchOperation"], "合同里没有 operationId「noSuchOperation」（erp4 openapi 可查看全部）"],
  [["api", "listProducts"], "缺少必填参数：game_id"],
  [["api", "listGames", "--param", "bogus=1"], "接口不接受参数「bogus」"],
  [["api", "listGames", "--param", "page"], "--param 需要 名=值"],
  [["frobnicate"], "未知命令「frobnicate」"],
])("usage mistakes exit 2: %j", async (argv, message) => {
  const cli = io();
  expect(await run(argv, cli.value)).toBe(2);
  expect(cli.err).toEqual([message]);
});

test("the api address must be configured", async () => {
  const cli = io({});
  expect(await run(["openapi"], cli.value)).toBe(2);
  expect(cli.err).toEqual(["ERP4_API_URL 未设置（见 .env.example）"]);
});

test("humanize shows non-page bodies as indented JSON", () => {
  expect(humanize({ ok: true })).toBe('{\n  "ok": true\n}');
});
