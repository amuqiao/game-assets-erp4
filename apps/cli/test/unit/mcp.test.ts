// `erp4 mcp`（ADR-0038 §3，ADR-0027 §8）：经内存传输连一个 MCP 客户端，msw 模拟 api。工具清单现取 G1 + G10、
// 名字拆分、schema 透传；调用转发 G11；problem → isError（指针去掉 /input）；未知工具 → -32602；api 不可达 → -32603。
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { run } from "../../src/main.ts";
import { mcpServer, splitToolName } from "../../src/mcp-server.ts";
import { API, io } from "./io.ts";

const INPUT = {
  type: "object",
  properties: { rows: { type: "array" } },
  required: ["rows"],
  additionalProperties: false,
};
const OUTPUT = { type: "object", properties: { choice: { type: "number" } }, additionalProperties: false };
let tools = [
  { name: "picture_readings", title: "画面读数", description: "量画", input_schema: INPUT, output_schema: OUTPUT },
];
const calls: { url: string; client: string | null; body: unknown }[] = [];

const problem = (status: number, body: Record<string, unknown>) =>
  HttpResponse.json(
    { type: "about:blank", status, request_id: "r1", ...body },
    { status, headers: { "Content-Type": "application/problem+json" } },
  );
const page = (items: unknown[]) => HttpResponse.json({ items, total: items.length, page: 1, page_size: 200 });

const api = setupServer(
  http.get(`${API}/api/games`, () =>
    page([
      { id: "pixel-bus", title: "Pixel Bus", error_prefix: "PIXEL_BUS" },
      { id: "card-lab", title: "卡牌", error_prefix: "CARD_LAB" },
    ]),
  ),
  http.get(`${API}/api/games/:game/tools`, ({ params }) => page(params.game === "pixel-bus" ? tools : [])),
  http.post(`${API}/api/games/:game/tools/:call`, async ({ request, params }) => {
    const body = await request.json();
    calls.push({ url: request.url, client: request.headers.get("x-client"), body });
    const input = (body as { input: { rows?: string[] } }).input;
    if (params.call !== "picture_readings:call")
      return problem(404, { code: "TOOL_NOT_FOUND", title: "工具不存在或已移除" });
    if (input.rows === undefined)
      return problem(422, {
        code: "VALIDATION_FAILED",
        title: "参数不成立",
        errors: [{ pointer: "/input/rows", code: "REQUIRED", message: "必填" }],
      });
    return HttpResponse.json({ output: { choice: 4.5 } });
  }),
);
beforeAll(() => api.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  api.resetHandlers();
  calls.length = 0;
});
afterAll(() => api.close());

async function connect(env?: Record<string, string>) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await mcpServer(io(env === undefined ? {} : { env }).value).connect(serverSide);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientSide);
  return client;
}

test("tools/list asks the api every time: game-prefixed names, schemas passed through, read-only hints", async () => {
  const client = await connect();
  const listed = await client.listTools();
  expect(listed.tools).toEqual([
    {
      name: "pixel-bus_picture_readings",
      title: "Pixel Bus·画面读数",
      description: "量画",
      inputSchema: INPUT,
      outputSchema: OUTPUT,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
  ]);
  tools = [];
  expect((await client.listTools()).tools).toEqual([]);
  tools = [
    { name: "picture_readings", title: "画面读数", description: "量画", input_schema: INPUT, output_schema: OUTPUT },
  ];
});

test("tools/call forwards to G11 with X-Client and returns the output as structured content and text", async () => {
  const client = await connect();
  const result = await client.callTool({ name: "pixel-bus_picture_readings", arguments: { rows: ["jj"] } });
  expect(result).toEqual({ structuredContent: { choice: 4.5 }, content: [{ type: "text", text: '{"choice":4.5}' }] });
  expect(calls).toEqual([
    {
      url: `${API}/api/games/pixel-bus/tools/picture_readings:call`,
      client: "CLI",
      body: { input: { rows: ["jj"] } },
    },
  ]);
});

test("a rejected input is an execution error the model can correct, pointers relative to the arguments", async () => {
  const client = await connect();
  const result = await client.callTool({ name: "pixel-bus_picture_readings", arguments: {} });
  expect(result).toEqual({
    isError: true,
    content: [{ type: "text", text: "参数不成立（VALIDATION_FAILED）\n/rows：必填" }],
  });
});

test("an unknown or removed tool, or a name that does not split, is the protocol error -32602", async () => {
  const client = await connect();
  for (const name of ["pixel-bus_gone", "nounderscore"]) {
    const error = await client.callTool({ name, arguments: {} }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(McpError);
    expect((error as McpError).code).toBe(ErrorCode.InvalidParams);
  }
});

test("an unreachable api is the server error -32603, and the process keeps serving", async () => {
  const client = await connect({ ERP4_API_URL: "http://127.0.0.1:1" });
  const error = await client.listTools().catch((e: unknown) => e);
  expect((error as McpError).code).toBe(ErrorCode.InternalError);
  expect((error as McpError).message).toContain("无法连接 api");
});

test("names split at the first underscore: game ids are kebab-case, tool names snake_case", () => {
  expect(splitToolName("pixel-bus_picture_readings")).toEqual({ game: "pixel-bus", tool: "picture_readings" });
  expect(splitToolName("_x")).toBeUndefined();
  expect(splitToolName("x_")).toBeUndefined();
});

test("erp4 mcp serves until the transport closes and exits 0", async () => {
  expect(await run(["mcp"], io().value)).toBe(0);
});
