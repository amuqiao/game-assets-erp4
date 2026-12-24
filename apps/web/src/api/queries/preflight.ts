// 原件只提交给当前游戏已登记的同步工具，浏览器不推断生产结果。
import { z } from "zod";
import { api, unwrap } from "../client.ts";

export const Preflight = z.strictObject({
  tool: z.string().min(1),
  input: z.string().min(1),
  bytes: z.string().min(1),
  fields: z.array(z.string()),
  rows: z.string().min(1).optional(),
});
export const PreflightResult = z.object({
  ok: z.boolean(),
  summary: z.string().min(1),
  resolved_seed: z.number().int().optional(),
});
export async function checkProduction(
  gameId: string,
  declaration: z.output<typeof Preflight>,
  itemId: string,
  fields: Record<string, unknown>,
  signal: AbortSignal,
) {
  const bytes = unwrap(
    await api.GET("/api/games/{game_id}/items/{item_id}/content", {
      params: { path: { game_id: gameId, item_id: itemId } },
      parseAs: "arrayBuffer",
      signal,
    }),
  );
  const data = new Uint8Array(bytes);
  const parts: string[] = [];
  for (let offset = 0; offset < data.length; offset += 8192)
    parts.push(String.fromCharCode(...data.subarray(offset, offset + 8192)));
  const response = unwrap(
    await api.POST("/api/games/{game_id}/tools/{tool_name}:call", {
      params: { path: { game_id: gameId, tool_name: declaration.tool }, header: { "x-client": "WORKBENCH" } },
      body: { input: { ...fields, [declaration.bytes]: btoa(parts.join("")) } },
      signal,
    }),
  );
  return PreflightResult.parse(response.output);
}
