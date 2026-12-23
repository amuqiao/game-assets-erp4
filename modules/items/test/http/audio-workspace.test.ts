import {
  checkIfMatch,
  createErrorRegistry,
  createHttpServer,
  createLogger,
  type HttpServer,
  PLATFORM_ERRORS,
  type Tx,
} from "@erp4/platform";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import type { AudioWorkspaceDeps } from "../../application/audio-workspace.ts";
import { emptyAudioWorkspace } from "../../contract/audio-workspace.ts";
import { audioWorkspaceRoutes } from "../../interface/audio-workspace-routes.ts";

const result = {
  activation: "a".repeat(64),
  workspace: emptyAudioWorkspace(),
  eligible_ids: [],
  etag: '"current"',
  design: {
    schema_version: 1,
    game_id: "test",
    contract_id: "test",
    revision: 1,
    intent: "反馈",
    cues: [
      {
        key: "launch",
        name: "起步",
        group: "车",
        trigger: "点击",
        purpose: "确认",
        requirements: ["清楚"],
        avoid: ["噪声"],
        acceptance: ["可分辨"],
      },
    ],
  },
};
vi.mock("../../application/audio-workspace.ts", () => ({
  getAudioWorkspace: vi.fn(async () => result),
  saveAudioWorkspace: vi.fn(async (_tx, _services, _game, input, etag) => {
    checkIfMatch(etag, result.etag);
    return { ...result, workspace: input.workspace };
  }),
}));
let app: HttpServer;
const host = { host: "127.0.0.1:5401" };
const url = "/api/games/test/audio-workspace";
beforeAll(async () => {
  app = await createHttpServer({
    logger: createLogger({ level: "error" }),
    errors: createErrorRegistry(PLATFORM_ERRORS),
    openapi: { title: "test", version: "0" },
  });
  for (const route of audioWorkspaceRoutes({ transaction: (work) => work({} as Tx) }, {} as AudioWorkspaceDeps))
    app.route(route);
  await app.ready();
});
afterAll(() => app.close());
test("read exposes one shared matrix with an explicit version", async () => {
  const response = await app.inject({ method: "GET", url, headers: host });
  expect(response.statusCode).toBe(200);
  expect(response.headers.etag).toBe(result.etag);
  expect(response.json()).toEqual({
    activation: result.activation,
    workspace: result.workspace,
    eligible_ids: [],
    design: result.design,
  });
});
test("writes require client source and current revision", async () => {
  const payload = { activation: result.activation, workspace: emptyAudioWorkspace() };
  expect((await app.inject({ method: "PUT", url, headers: host, payload })).statusCode).toBe(400);
  expect((await app.inject({ method: "PUT", url, headers: { ...host, "x-client": "CLI" }, payload })).statusCode).toBe(
    428,
  );
  const response = await app.inject({
    method: "PUT",
    url,
    headers: { ...host, "x-client": "CLI", "if-match": result.etag },
    payload,
  });
  expect(response.statusCode).toBe(200);
  expect(response.headers.etag).toBe(result.etag);
});
test("unknown write fields fail validation rather than being silently discarded", async () => {
  const response = await app.inject({
    method: "PUT",
    url,
    headers: { ...host, "x-client": "CLI", "if-match": result.etag },
    payload: { activation: result.activation, workspace: { ...emptyAudioWorkspace(), hidden: true } },
  });
  expect(response.statusCode).toBe(400);
  expect(response.json().code).toBe("INVALID_REQUEST");
});
