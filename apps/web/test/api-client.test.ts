import { HttpResponse, http } from "msw";
import { expect, test } from "vitest";
import { ApiError, createApiClient, requestHeaders, unwrap } from "../src/api/client.ts";
import { problem, server } from "./msw.ts";

const client = createApiClient(window.location.origin);

test("every request carries a fresh X-Request-Id; reads carry no X-Client", async () => {
  const seen: Headers[] = [];
  server.use(
    http.get("/api/system-status", ({ request }) => {
      seen.push(request.headers);
      return HttpResponse.json({});
    }),
  );
  await client.GET("/api/system-status");
  await client.GET("/api/system-status");
  const [first, second] = seen;
  expect(first?.get("x-request-id")).toMatch(/^[A-Za-z0-9._:-]{1,128}$/);
  expect(first?.get("x-request-id")).not.toBe(second?.get("x-request-id"));
  expect(first?.get("x-client")).toBeNull();
});

test("writes declare X-Client: WORKBENCH", async () => {
  const onRequest = requestHeaders.onRequest;
  if (onRequest === undefined) throw new Error("requestHeaders has no onRequest");
  const request = new Request("http://localhost/api/games/example/jobs", { method: "POST" });
  const out = await onRequest({ request } as Parameters<typeof onRequest>[0]);
  expect(out instanceof Request ? out.headers.get("x-client") : null).toBe("WORKBENCH");
});

test("a problem answer becomes an ApiError with the problem's fields", async () => {
  server.use(http.get("/api/games", () => problem(404, "GAME_NOT_FOUND", "游戏不存在")));
  const error = await client
    .GET("/api/games")
    .then(unwrap, (e: unknown) => e)
    .catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect(error).toMatchObject({ status: 404, code: "GAME_NOT_FOUND", title: "游戏不存在", requestId: "test-request" });
});

test("a non-problem failure still becomes an ApiError naming the status", async () => {
  server.use(http.get("/api/games", () => new HttpResponse("bad gateway", { status: 502 })));
  const error = await client
    .GET("/api/games")
    .then(unwrap)
    .catch((e: unknown) => e);
  expect(error).toMatchObject({ status: 502, code: "UNEXPECTED_RESPONSE", title: "请求失败（HTTP 502）" });
});
