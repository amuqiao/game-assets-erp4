import { createTestDatabase, type TestDatabase } from "@erp4/testkit";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createAudit } from "../../src/audit/audit.ts";
import { auditRecords } from "../../src/audit/table.ts";
import { connOf } from "../../src/connection/index.ts";
import { runInContext } from "../../src/context/request-context.ts";
import { createDatabase, type Database } from "../../src/db/database.ts";

// Until migrations exist (M1 step 5) the table is created here, mirroring src/audit/table.ts.
const DDL = sql`
  CREATE SCHEMA audit;
  CREATE TABLE audit.records (
    id uuid PRIMARY KEY, game_id text, request_id text NOT NULL, source text NOT NULL, job_id uuid,
    object_kind text NOT NULL, object_id text NOT NULL, object_name text NOT NULL, action text NOT NULL,
    before jsonb, after jsonb, created_at timestamptz NOT NULL DEFAULT now()
  )`;

let testDb: TestDatabase;
let database: Database;
const audit = createAudit();
const object = { kind: "ALBUM", id: "a1", name: "第一册" } as const;

beforeAll(async () => {
  testDb = await createTestDatabase();
  database = createDatabase({ url: testDb.url, poolMax: 2 });
  await database.transaction(async (tx) => {
    await connOf(tx).db.execute(DDL);
  });
});

afterAll(async () => {
  await database.close();
  await testDb.drop();
});

const rows = () => database.transaction(async (tx) => connOf(tx).db.select().from(auditRecords));

test("records who did what in the caller's transaction, from the ambient context", async () => {
  await runInContext({ request_id: "req-1", source: "WORKBENCH", game_id: "example" }, () =>
    database.transaction((tx) =>
      audit.record(tx, { object, action: "ALBUM_RENAME", before: { name: "旧" }, after: { name: "第一册" } }),
    ),
  );
  const [row] = await rows();
  expect(row).toMatchObject({
    game_id: "example",
    request_id: "req-1",
    source: "WORKBENCH",
    job_id: null,
    object_kind: "ALBUM",
    object_id: "a1",
    object_name: "第一册",
    action: "ALBUM_RENAME",
    before: { name: "旧" },
    after: { name: "第一册" },
  });
});

test("rolls back with the write it records", async () => {
  const before = (await rows()).length;
  await expect(
    runInContext({ request_id: "req-2", source: "CLI" }, () =>
      database.transaction(async (tx) => {
        await audit.record(tx, { object, action: "ALBUM_DELETE", before: { name: "第一册" } });
        throw new Error("write failed");
      }),
    ),
  ).rejects.toThrow("write failed");
  expect((await rows()).length).toBe(before);
});

test("a write without a source in its context is refused", async () => {
  await expect(
    runInContext({ request_id: "req-3" }, () =>
      database.transaction((tx) => audit.record(tx, { object, action: "ALBUM_CREATE" })),
    ),
  ).rejects.toThrow("request source");
});
