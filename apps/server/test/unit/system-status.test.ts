// Y1 carries the process-level configuration issues found at start-up (ADR-0039 §2: the old OPENAI_API_KEY name),
// whatever the components' state.
import { createLogger, type Database } from "@erp4/platform";
import { expect, test } from "vitest";
import { systemStatusProbe } from "../../host/system-status.ts";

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
});
