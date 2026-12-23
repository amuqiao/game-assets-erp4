// Agent 只解析一个 JSON；总期限覆盖接口发现和响应读体，写请求失败不代表未执行。
import spec from "@erp4/api-types/openapi.json" with { type: "json" };
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { run } from "../../src/main.ts";
import { API, io } from "./io.ts";

const server = setupServer(http.get(`${API}/api/openapi.json`, () => HttpResponse.json(spec)));
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  server.resetHandlers();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
afterAll(() => server.close());

function onlyError(cli: ReturnType<typeof io>) {
  expect(cli.out).toEqual([]);
  expect(cli.err).toHaveLength(1);
  const error: Record<string, unknown> = JSON.parse(cli.err[0] ?? "");
  expect(error).toMatchObject({
    code: expect.any(String),
    request_id: expect.toBeOneOf([null, expect.any(String)]),
    retryable: expect.any(Boolean),
    issues: expect.any(Array),
    next_action: expect.any(String),
  });
  return error;
}

test("HTTP conflict preserves its request ID and issues and requests a new review", async () => {
  server.use(
    http.get(`${API}/api/games`, () =>
      HttpResponse.json(
        {
          code: "DRAFT_CHANGED",
          title: "草稿已变化",
          request_id: "review-r2",
          errors: [{ pointer: "/base_content", message: "草稿已变化" }],
        },
        { status: 409 },
      ),
    ),
  );
  const cli = io();
  expect(await run(["api", "listGames", "--json"], cli.value)).toBe(1);
  expect(onlyError(cli)).toMatchObject({
    code: "DRAFT_CHANGED",
    request_id: "review-r2",
    retryable: false,
    next_action: "refresh_review",
    issues: [{ pointer: "/base_content", message: "草稿已变化" }],
  });
});

test("usage errors are a single JSON before any network request", async () => {
  const cli = io();
  expect(await run(["api", "--json", "--timeout", "0"], cli.value)).toBe(2);
  expect(onlyError(cli)).toMatchObject({
    code: "CLI_USAGE_ERROR",
    request_id: null,
    retryable: false,
    next_action: "fix_request",
  });
});

test("an empty successful response still emits one JSON value", async () => {
  server.use(http.get(`${API}/api/games`, () => new HttpResponse(null, { status: 204 })));
  const cli = io();
  expect(await run(["api", "listGames", "--json"], cli.value)).toBe(0);
  expect(cli.out).toEqual(["null"]);
  expect(cli.err).toEqual([]);
});

test("a missing ETag and binary HTTP problem use the same machine error", async () => {
  const etag = io();
  server.use(http.get(`${API}/api/games`, () => HttpResponse.json({ items: [] })));
  expect(await run(["api", "listGames", "--json", "--with-etag"], etag.value)).toBe(1);
  expect(onlyError(etag)).toMatchObject({ code: "ETAG_MISSING", request_id: expect.any(String) });
  server.use(
    http.get(`${API}/api/games/:game/items/:item/content`, () =>
      HttpResponse.json({ code: "ITEM_NOT_FOUND", title: "件不存在", request_id: "missing-file" }, { status: 404 }),
    ),
  );
  const file = io();
  expect(
    await run(
      ["api", "getItemContent", "--param", "game_id=g", "--param", "item_id=i", "--out", "out.png", "--json"],
      file.value,
    ),
  ).toBe(1);
  expect(onlyError(file)).toMatchObject({ code: "ITEM_NOT_FOUND", request_id: "missing-file", retryable: false });
  expect(file.written.size).toBe(0);
});

// MSW 负责 HTTP。原生响应先正常读完，在调用者的读体边界挂起，避免 Node 26/Undici
// 与 MSW 的半截 socket 流中断触发原生断言，同时保留真实请求 signal 的传播。
function stalledResponse() {
  return HttpResponse.json({ pending: true }, { headers: { "X-Test-Stall": "true" } });
}

function arrival() {
  let entered = () => {};
  const promise = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const signals = new WeakMap<Response, AbortSignal>();
  const nativeFetch = globalThis.fetch;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const response = await nativeFetch(input, init);
    if (init?.signal) signals.set(response, init.signal);
    return response;
  });
  const hold = async <T>(response: Response, value: Promise<T>): Promise<T> => {
    const body = await value;
    const signal = signals.get(response);
    if (response.headers.get("x-test-stall") !== "true" || signal === undefined) return body;
    entered();
    return new Promise<T>((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  };
  const json = Response.prototype.json;
  vi.spyOn(Response.prototype, "json").mockImplementation(function (this: Response) {
    return hold(this, json.call(this));
  });
  const arrayBuffer = Response.prototype.arrayBuffer;
  vi.spyOn(Response.prototype, "arrayBuffer").mockImplementation(function (this: Response) {
    return hold(this, arrayBuffer.call(this));
  });
  return { promise };
}

test("the API deadline aborts a stalled OpenAPI body before a business request can be sent", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const started = arrival();
  server.use(http.get(`${API}/api/openapi.json`, () => stalledResponse()));
  const cli = io();
  const pending = run(["api", "listGames", "--json", "--timeout", "1"], cli.value);
  await started.promise;
  await vi.advanceTimersByTimeAsync(1000);
  expect(await pending).toBe(1);
  expect(onlyError(cli)).toMatchObject({ code: "REQUEST_TIMEOUT", retryable: true, next_action: "retry_read" });
});

test("a write accepted before its response body stalls is reported as unknown and is never retried", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  let writes = 0;
  const started = arrival();
  server.use(
    http.post(`${API}/api/games/:game/jobs`, () => {
      writes += 1;
      return stalledResponse();
    }),
  );
  const cli = io();
  const pending = run(
    [
      "api",
      "submitJob",
      "--param",
      "game_id=g",
      "--param",
      "Idempotency-Key=one-write",
      "--body",
      '{"type":"example.notes_write","params":{}}',
      "--json",
      "--timeout",
      "1",
    ],
    cli.value,
  );
  await started.promise;
  await vi.advanceTimersByTimeAsync(1000);
  expect(await pending).toBe(1);
  expect(onlyError(cli)).toMatchObject({
    code: "WRITE_RESULT_UNKNOWN",
    request_id: expect.any(String),
    retryable: false,
    next_action: "inspect_result",
    outcome: "unknown",
  });
  expect(writes).toBe(1);
});

test("a stalled binary body never writes a partial destination", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const started = arrival();
  server.use(http.get(`${API}/api/games/:game/items/:item/content`, () => stalledResponse()));
  const cli = io();
  const pending = run(
    [
      "api",
      "getItemContent",
      "--param",
      "game_id=g",
      "--param",
      "item_id=i",
      "--out",
      "out.png",
      "--json",
      "--timeout",
      "1",
    ],
    cli.value,
  );
  await started.promise;
  await vi.advanceTimersByTimeAsync(1000);
  expect(await pending).toBe(1);
  expect(onlyError(cli)).toMatchObject({ code: "REQUEST_TIMEOUT" });
  expect(cli.written.size).toBe(0);
});

test("job waiting aborts a stalled poll and reports the exact job to resume", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const started = arrival();
  server.use(http.get(`${API}/api/games/:game/jobs/:job`, () => stalledResponse()));
  const cli = io();
  const pending = run(["job", "wait", "g", "j-pending", "--json", "--timeout", "1"], cli.value);
  await started.promise;
  await vi.advanceTimersByTimeAsync(1000);
  expect(await pending).toBe(1);
  expect(onlyError(cli)).toMatchObject({
    code: "JOB_WAIT_TIMEOUT",
    job_id: "j-pending",
    retryable: true,
    next_action: "resume_wait",
    outcome: "unknown",
  });
});

test("contract discovery consumes the same timeout budget as the business response", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const started = arrival();
  server.use(
    http.get(`${API}/api/openapi.json`, async () => {
      await vi.advanceTimersByTimeAsync(600);
      return HttpResponse.json(spec);
    }),
    http.get(`${API}/api/games`, () => stalledResponse()),
  );
  const cli = io();
  let finished = false;
  const pending = run(["api", "listGames", "--json", "--timeout", "1"], cli.value).then((code) => {
    finished = true;
    return code;
  });
  await started.promise;
  await vi.advanceTimersByTimeAsync(399);
  expect(finished).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(await pending).toBe(1);
  expect(onlyError(cli)).toMatchObject({ code: "REQUEST_TIMEOUT" });
});

test("an upload that loses its response does not repeat the import", async () => {
  let imports = 0;
  server.use(
    http.post(`${API}/api/games/:game/items\\:import`, async ({ request }) => {
      const form = await request.formData();
      expect(form.get("metadata")).toContain("import_key");
      imports += 1;
      return HttpResponse.error();
    }),
  );
  const cli = io({ binaries: { "car.png": Uint8Array.of(1, 2, 3) } });
  expect(
    await run(
      [
        "api",
        "importItem",
        "--param",
        "game_id=g",
        "--body",
        JSON.stringify({
          metadata: { product_id: "skin_image", attributes: { name: "car" }, sources: [], import_key: "car-one" },
        }),
        "--file",
        "content=car.png",
        "--json",
      ],
      cli.value,
    ),
  ).toBe(1);
  expect(onlyError(cli)).toMatchObject({
    code: "WRITE_RESULT_UNKNOWN",
    retryable: false,
    next_action: "inspect_result",
  });
  expect(imports).toBe(1);
});

test("a local download write failure remains a single machine error", async () => {
  server.use(http.get(`${API}/api/games/:game/items/:item/content`, () => HttpResponse.text("data")));
  const cli = io();
  expect(
    await run(
      ["api", "getItemContent", "--param", "game_id=g", "--param", "item_id=i", "--out", "full.bin", "--json"],
      {
        ...cli.value,
        writeFile: async () => {
          throw new Error("ENOSPC");
        },
      },
    ),
  ).toBe(1);
  expect(onlyError(cli)).toMatchObject({ code: "OUTPUT_WRITE_FAILED", retryable: false });
});

test("album conflicts preserve the cell, expected and actual selection for agent review", async () => {
  const conflicts = [
    { cell_id: "cell-one", reason_code: "CELL_ITEM_CHANGED", expected_item_id: "skin-v1", actual_item_id: "skin-v2" },
  ];
  server.use(
    http.post(`${API}/api/games/:game/albums/:album\\:set-cells`, () =>
      HttpResponse.json(
        { code: "ALBUM_CONFLICT", title: "册内容发生冲突", request_id: "album-r3", conflicts },
        { status: 409 },
      ),
    ),
  );
  const cli = io();
  expect(
    await run(
      ["api", "setAlbumCells", "--param", "game_id=g", "--param", "album_id=a", "--body", "{}", "--json"],
      cli.value,
    ),
  ).toBe(1);
  expect(onlyError(cli)).toMatchObject({
    code: "ALBUM_CONFLICT",
    request_id: "album-r3",
    next_action: "refresh_review",
    retryable: false,
    issues: conflicts,
  });
});

test("product blockers retain their holder identities in machine issues", async () => {
  const holders = [
    { kind: "ALBUM", id: "published-a", name: "已发布册" },
    { kind: "ITEM", id: "composite-one", name: "组合件" },
  ];
  server.use(
    http.post(`${API}/api/games/:game/items\\:clear`, () =>
      HttpResponse.json(
        { code: "ITEM_HAS_HOLDERS", title: "件仍被引用", request_id: "held-r1", holders },
        { status: 409 },
      ),
    ),
  );
  const cli = io();
  expect(
    await run(
      [
        "api",
        "clearItems",
        "--param",
        "game_id=g",
        "--body",
        '{"product_id":"skin_image","confirm":"skin_image"}',
        "--json",
      ],
      cli.value,
    ),
  ).toBe(1);
  expect(onlyError(cli)).toMatchObject({
    code: "ITEM_HAS_HOLDERS",
    request_id: "held-r1",
    retryable: false,
    issues: holders,
  });
});

test("a failed album publication exposes delivery problems for each missing selection", async () => {
  const problems = [{ code: "CONTRACT_SELECTION_INVALID", message: "位置「cover」缺少成品" }];
  server.use(
    http.post(`${API}/api/games/:game/albums/:album\\:publish`, () =>
      HttpResponse.json(
        { code: "ALBUM_DELIVERY_UNMET", title: "有格的件交付不了", request_id: "publish-id", problems },
        { status: 409 },
      ),
    ),
  );
  const cli = io();
  expect(await run(["api", "publishAlbum", "--param", "game_id=g", "--param", "album_id=a", "--json"], cli.value)).toBe(
    1,
  );
  expect(onlyError(cli)).toMatchObject({ code: "ALBUM_DELIVERY_UNMET", issues: problems });
});
