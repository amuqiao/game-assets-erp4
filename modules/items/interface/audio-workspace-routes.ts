// 音频工作台与 CLI 共用严格合同，事务只在 HTTP 入口开启。
import { clientHeaders, type Database, defineRoute, type ModuleRoute, problemResponses } from "@erp4/platform";
import { AudioDesignSchema } from "@erp4/sdk";
import { z } from "zod";
import { type AudioWorkspaceDeps, getAudioWorkspace, saveAudioWorkspace } from "../application/audio-workspace.ts";
import { AudioWorkspace, AudioWorkspaceInput } from "../contract/audio-workspace.ts";

const game = z.strictObject({ game_id: z.string().min(1) });
const view = z
  .strictObject({
    activation: z.string(),
    design: AudioDesignSchema,
    workspace: AudioWorkspace,
    eligible_ids: z.array(z.uuid()),
  })
  .meta({ id: "AudioWorkspaceView" });
export function audioWorkspaceRoutes(
  database: Pick<Database, "transaction">,
  services: AudioWorkspaceDeps,
): ModuleRoute[] {
  return [
    defineRoute({
      method: "GET",
      url: "/api/games/:game_id/audio-workspace",
      schema: {
        operationId: "getAudioWorkspace",
        tags: ["items"],
        summary: "音频矩阵与选型",
        params: game,
        response: { 200: view, ...problemResponses(404) },
      },
      handler: async (request, reply) => {
        const { etag, ...body } = await database.transaction((tx) =>
          getAudioWorkspace(tx, services, request.params.game_id),
        );
        reply.header("etag", etag);
        return body;
      },
    }),
    defineRoute({
      method: "PUT",
      url: "/api/games/:game_id/audio-workspace",
      schema: {
        operationId: "saveAudioWorkspace",
        tags: ["items"],
        summary: "保存音频矩阵与选型",
        params: game,
        headers: clientHeaders.extend({ "if-match": z.string().optional() }),
        body: AudioWorkspaceInput,
        response: { 200: view, ...problemResponses(404, 409, 412, 422, 428) },
      },
      handler: async (request, reply) => {
        const { etag, ...body } = await database.transaction((tx) =>
          saveAudioWorkspace(tx, services, request.params.game_id, request.body, request.headers["if-match"]),
        );
        reply.header("etag", etag);
        return body;
      },
    }),
  ];
}
