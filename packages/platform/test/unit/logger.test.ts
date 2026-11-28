import { Writable } from "node:stream";
import { expect, test } from "vitest";
import { runInContext, withContext } from "../../src/context/request-context.ts";
import { createLogger } from "../../src/logging/logger.ts";

function capture() {
  const lines: Record<string, unknown>[] = [];
  const destination = new Writable({
    write(chunk, _encoding, done) {
      lines.push(JSON.parse(String(chunk)));
      done();
    },
  });
  return { lines, logger: createLogger({ level: "info", destination }) };
}

test("every line carries the ambient context", async () => {
  const { lines, logger } = capture();
  logger.info({ event: "outside" }, "no context");
  runInContext({ request_id: "req-1", source: "CLI", game_id: "example" }, () => {
    withContext({ module: "items", job_id: "j1", attempt: 2 }, () => logger.info({ event: "items.created" }, "x"));
  });
  await new Promise((resolve) => setImmediate(resolve));
  expect(lines[0]).not.toHaveProperty("request_id");
  expect(lines[1]).toMatchObject({
    event: "items.created",
    request_id: "req-1",
    source: "CLI",
    game_id: "example",
    module: "items",
    job_id: "j1",
    attempt: 2,
  });
});

test("secrets and authorization headers are redacted", async () => {
  const { lines, logger } = capture();
  logger.info({ token: "t-1", headers: { authorization: "Bearer abc" }, provider: { api_key: "k" } }, "secret");
  await new Promise((resolve) => setImmediate(resolve));
  expect(JSON.stringify(lines[0])).not.toMatch(/t-1|Bearer abc|"k"/);
  expect(lines[0]).toMatchObject({ token: "[REDACTED]", headers: { authorization: "[REDACTED]" } });
});
