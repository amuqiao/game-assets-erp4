// Y1 carries the process-level configuration issues found at start-up (ADR-0039 §2: the old OPENAI_API_KEY name),
// whatever the components' state, and the LAN play listener's real state (ADR-0029 §4).
import { createLogger, type Database } from "@erp4/platform";
import { expect, test } from "vitest";
import { lanGatewayStatus, systemStatusProbe } from "../../host/system-status.ts";

const down = async () => {
  throw new Error("offline");
};

test("config issues from start-up are reported as they are", async () => {
  const issue = {
    code: "OPENAI_API_KEY_RENAMED",
    title: "OpenAI 密钥用了旧变量名",
    detail: "改名为 ERP4_OPENAI_API_KEY",
  };
  const probe = systemStatusProbe({
    database: { pool: { query: down }, transaction: down } as unknown as Database,
    storage: { ping: down },
    jobs: { workerHeartbeats: down },
    logger: createLogger({ level: "fatal" }),
    configIssues: [issue],
  });
  const status = await probe();
  expect(status.config_issues).toEqual([issue]);
  expect(status.database.status).toBe("DOWN");
  expect(status.play_gateway).toEqual({ status: "DISABLED", address: null });
});

test("the LAN listener is UP while it listens, DOWN once stopped, with the address phones open", async () => {
  const server = { listening: true };
  const probe = systemStatusProbe({
    database: { pool: { query: down }, transaction: down } as unknown as Database,
    storage: { ping: down },
    jobs: { workerHeartbeats: down },
    logger: createLogger({ level: "fatal" }),
    playGateway: lanGatewayStatus(server, "http://192.168.1.5:5402"),
  });
  expect((await probe()).play_gateway).toEqual({ status: "UP", address: "http://192.168.1.5:5402" });
  server.listening = false;
  expect((await probe()).play_gateway).toEqual({ status: "DOWN", address: "http://192.168.1.5:5402" });
});
