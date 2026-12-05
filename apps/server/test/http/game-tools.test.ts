// 登记的每个游戏的工具走一遍真实装配的 HTTP 路径（ADR-0027 §8）：G10 按声明顺序列出 `TOOLS`，每个工具的每个
// `examples` 经 G11 得 200，`output` 与 SDK 的 `invokeTool` 结果相同。只按 host 的 `GAMES` 遍历，不写游戏特例；
// `pnpm drill:game` 跑这个文件，证明脚手架建出的游戏的工具接得上 G10/G11（ADR-0027 §6）。
import type { HttpServer } from "@erp4/platform";
import { invokeTool } from "@erp4/sdk";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { GAMES } from "../../host/index.ts";
import { createOfflineApiApp } from "../../host/openapi.ts";
import type { SystemStatus } from "../../host/system-status.ts";

const HOST = { host: "127.0.0.1:5401" };
const STATUS: SystemStatus = {
  database: { status: "UP", migration_version: "0001_jobs_notify" },
  object_storage: { status: "UP" },
  worker: { status: "UP", last_heartbeat_at: "2026-11-29T00:00:00.000Z" },
  play_gateway: { status: "DISABLED", address: null },
};

let app: HttpServer;
beforeAll(async () => {
  app = await createOfflineApiApp(async () => STATUS);
});
afterAll(() => app.close());

for (const game of GAMES)
  describe(`${game.id} tools over HTTP`, () => {
    const tools = game.tools ?? [];

    test("G10 lists the declared tools in order", async () => {
      const response = await app.inject({
        method: "GET",
        url: `/api/games/${game.id}/tools?page_size=200`,
        headers: HOST,
      });
      expect(response.statusCode).toBe(200);
      expect(response.json().items.map((t: { name: string }) => t.name)).toEqual(tools.map((t) => t.name));
    });

    for (const tool of tools)
      test(`G11 answers every example of ${tool.name} with the invokeTool output`, async () => {
        for (const input of tool.examples) {
          const expected = invokeTool(tool, input);
          if (expected.kind !== "OK") throw new Error(`${tool.name} example fails: ${expected.kind}`);
          const response = await app.inject({
            method: "POST",
            url: `/api/games/${game.id}/tools/${tool.name}:call`,
            headers: { ...HOST, "x-client": "CLI" },
            payload: { input },
          });
          expect(response.statusCode).toBe(200);
          expect(response.json()).toEqual({ output: expected.output });
        }
      });
  });
