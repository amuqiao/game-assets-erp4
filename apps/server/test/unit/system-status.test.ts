// Y1 reports each component's state, a failing one as DOWN (never an error response), and the LAN play listener's real
// state (ADR-0029 §4). Configuration problems are not in Y1 (Y2, ADR-0040; agent 裁决，M5).
import { createLogger, type Database } from "@erp4/platform";
import { expect, test } from "vitest";
import { lanGatewayStatus, systemStatusProbe } from "../../host/system-status.ts";

const down = async () => {
  throw new Error("offline");
};

test("failing components are DOWN and the answer has no configuration problems", async () => {
  const probe = systemStatusProbe({
    database: { pool: { query: down }, transaction: down } as unknown as Database,
    storage: { ping: down },
    jobs: { workerHeartbeats: down },
    logger: createLogger({ level: "fatal" }),
  });
  const status = await probe();
  expect(Object.keys(status).sort()).toEqual(["database", "object_storage", "play_gateway", "worker"]);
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
