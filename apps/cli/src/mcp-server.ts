// `erp4 mcp` 的服务器（ADR-0038 §3，ADR-0027 §8）：MCP 服务器，把各游戏声明的工具交给 agent。只经 HTTP：每次
// `tools/list` 都现取 G1 + G10（增删工具后重启 api，客户端重新列出即可见，CLI 不用改），`tools/call` 转发 G11。
// 用官方 SDK 的低层 `Server`：G10 的 JSON Schema 原样透传（高层 `McpServer` 只收 zod）。
// 错误映射按 MCP 规范：名字拆不开、游戏或工具不存在是协议错误（-32602）；入参不合、工具出错是执行错误
// （`isError: true`，文字交给模型自行改正）；api 不可达是 -32603。标准输出只写协议消息，日志写标准错误。
import type { components } from "@erp4/api-types";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  type CallToolResult,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
  type Tool as McpTool,
} from "@modelcontextprotocol/sdk/types.js";
import { apiUrl, Failure, type Io } from "./cli-types.ts";
import { type Answer, call } from "./http.ts";

type Tool = components["schemas"]["Tool"];
type Problem = components["schemas"]["Problem"];
type Page<T> = { readonly items: readonly T[] };

/** 注册数据每游戏 ≤ 200 条（ADR-0040 §1.2），一页取全。 */
const ALL = "page_size=200";

/** 对外名 `<游戏 id>_<工具名>`：游戏 id 是 kebab-case、工具名是 snake_case，在第一个 `_` 处拆开（ADR-0027 §8）。 */
export function splitToolName(name: string): { readonly game: string; readonly tool: string } | undefined {
  const at = name.indexOf("_");
  if (at <= 0 || at === name.length - 1) return undefined;
  return { game: name.slice(0, at), tool: name.slice(at + 1) };
}

/** api 的一次读；网络错误与非 2xx 都是服务器错误（-32603）。 */
async function read<T>(base: string, path: string): Promise<T> {
  const answer = await reach(() => call("GET", `${base}${path}`));
  if (!answer.ok) throw new McpError(ErrorCode.InternalError, problemText(answer));
  return answer.body as T;
}

async function reach(send: () => Promise<Answer>): Promise<Answer> {
  try {
    return await send();
  } catch (error) {
    if (error instanceof Failure) throw new McpError(ErrorCode.InternalError, error.message);
    throw error;
  }
}

/** problem 写成给模型看的几行字；字段指针去掉 `/input` 前缀（模型给的 arguments 本身就是 input）。 */
function problemText(answer: Answer): string {
  const body = answer.body;
  if (typeof body !== "object" || body === null || !("code" in body)) return `错误 ${answer.status}：${String(body)}`;
  const problem = body as Problem;
  const lines = [`${problem.title}（${problem.code}）`];
  if (problem.detail) lines.push(problem.detail);
  for (const error of problem.errors ?? [])
    lines.push(`${error.pointer.replace(/^\/input(?=\/|$)/, "") || "(参数整体)"}：${error.message}`);
  return lines.join("\n");
}

export function mcpServer(io: Io): Server {
  const base = apiUrl(io.env);
  const server = new Server({ name: "erp4", version: "0.0.0" }, { capabilities: { tools: {} } });

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const games = await read<Page<components["schemas"]["Game"]>>(base, `/api/games?${ALL}`);
    const tools: McpTool[] = [];
    for (const game of games.items) {
      const page = await read<Page<Tool>>(base, `/api/games/${encodeURIComponent(game.id)}/tools?${ALL}`);
      for (const tool of page.items)
        tools.push({
          name: `${game.id}_${tool.name}`,
          title: `${game.title}·${tool.title}`,
          description: tool.description,
          inputSchema: tool.input_schema as McpTool["inputSchema"],
          outputSchema: tool.output_schema as McpTool["outputSchema"],
          annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
        });
    }
    return { tools };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request): Promise<CallToolResult> => {
    const { name, arguments: input = {} } = request.params;
    const parts = splitToolName(name);
    if (parts === undefined) throw new McpError(ErrorCode.InvalidParams, `未知工具 ${name}`);
    const url = `${base}/api/games/${encodeURIComponent(parts.game)}/tools/${encodeURIComponent(parts.tool)}:call`;
    const answer = await reach(() => call("POST", url, { body: { input } }));
    if (answer.ok) {
      const output = (answer.body as components["schemas"]["ToolResult"]).output;
      return { structuredContent: output, content: [{ type: "text", text: JSON.stringify(output) }] };
    }
    if (answer.status === 404) throw new McpError(ErrorCode.InvalidParams, `未知工具 ${name}：${problemText(answer)}`);
    return { isError: true, content: [{ type: "text", text: problemText(answer) }] };
  });

  server.onerror = (error) => io.err(`mcp：${error instanceof Error ? error.message : String(error)}`);
  return server;
}
