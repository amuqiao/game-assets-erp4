// The LISTEN connection (ADR-0015 §2): opening it fails loudly and leaves no connection behind.
import { createLogger } from "@erp4/platform";
import { createTestDatabase, type TestDatabase } from "@erp4/testkit";
import pg from "pg";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { startJobSignals } from "../../src/infrastructure/signals.ts";

let testDb: TestDatabase;

beforeAll(async () => {
  testDb = await createTestDatabase();
});

afterAll(async () => {
  await testDb.drop();
});

test("a LISTEN that fails after connecting rejects the start and closes the connection", async () => {
  const query = vi
    .spyOn(pg.Client.prototype, "query")
    .mockImplementationOnce((() => Promise.reject(new Error("LISTEN refused"))) as typeof pg.Client.prototype.query);
  const end = vi.spyOn(pg.Client.prototype, "end");
  try {
    await expect(
      startJobSignals({ databaseUrl: testDb.url, logger: createLogger({ level: "fatal" }) }),
    ).rejects.toThrow("LISTEN refused");
    expect(end).toHaveBeenCalledTimes(1);
  } finally {
    query.mockRestore();
    end.mockRestore();
  }
});
