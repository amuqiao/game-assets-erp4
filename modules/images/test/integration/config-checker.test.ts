// IMAGE_PROVIDER_NOT_SET in Y2's summary on PostgreSQL (ADR-0013 §3, ADR-0040 Y2): the images checker as the module
// wires it (its settings store) frozen into the platform registry beside another checker — ordered by code, reported
// only for a game whose Job types reach images.generate, gone once the provider is set.
import { Writable } from "node:stream";
import {
  createAudit,
  createDatabase,
  createLogger,
  createPlatformRegistries,
  type Database,
  type ObjectStorage,
} from "@erp4/platform";
import type { GameDeclaration } from "@erp4/sdk";
import { createTestDatabase, migrateDatabase, type TestDatabase } from "@erp4/testkit";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createFakeMatcher, createImageSends, imagesParts } from "../../module.ts";

/** Only `id` and `jobs[].type` / `child_types` are read by the checker. */
const painter = {
  id: "painter",
  jobs: [
    { type: "art.batch", child_types: ["example.art_draw"] },
    { type: "example.art_draw", child_types: ["images.generate"] },
  ],
} as unknown as GameDeclaration;
const counter = { id: "counter", jobs: [{ type: "card_lab.card_draw" }] } as unknown as GameDeclaration;
const games = [painter, counter];

let testDb: TestDatabase;
let database: Database;
let sql: pg.Pool;
let issues: (gameId: string) => Promise<readonly { code: string; object: unknown }[]>;

beforeAll(async () => {
  testDb = await createTestDatabase();
  await migrateDatabase(testDb.url);
  database = createDatabase({ url: testDb.url, poolMax: 4, logger: createLogger({ level: "fatal" }) });
  sql = new pg.Pool({ connectionString: testDb.url, max: 1 });
  const { configChecker } = imagesParts({
    openai: null,
    evidenceRetentionDays: null,
    sends: createImageSends(),
    matcher: createFakeMatcher(),
    registry: { game: (id) => games.find((g) => g.id === id) },
    database,
    storage: {} as ObjectStorage,
    audit: createAudit(),
    logger: createLogger({ level: "fatal", destination: new Writable({ write: (_c, _e, done) => done() }) }),
    jobs: { readJob: async () => undefined, inputHolders: async () => [] },
  });
  const registries = createPlatformRegistries();
  registries.freeze({
    gameData: [],
    upgradeContracts: [],
    referenceCheckers: [],
    trashKinds: [],
    configCheckers: [
      configChecker,
      // Registered after images but with a smaller code: the summary orders by code.
      { code: "GRADE_LADDER_INVALID", check: async () => [{ title: "阶梯失效", detail: null, object: null }] },
    ],
  });
  issues = (gameId) => database.transaction((tx) => registries.configIssues.issues(tx, gameId));
});

afterAll(async () => {
  await sql?.end();
  await database?.close();
  await testDb?.drop();
});

test("reported for a game that buys images until its provider is set; never for one that buys none", async () => {
  expect(await issues("painter")).toEqual([
    { code: "GRADE_LADDER_INVALID", title: "阶梯失效", detail: null, object: null },
    {
      code: "IMAGE_PROVIDER_NOT_SET",
      title: "本游戏还没有选择生图供应商",
      detail: expect.any(String),
      object: { kind: "IMAGE_SETTINGS", id: "painter", name: "生图设置" },
    },
  ]);
  expect((await issues("counter")).map((i) => i.code)).toEqual(["GRADE_LADDER_INVALID"]);
  await sql.query(
    "INSERT INTO images.settings (game_id, provider, default_model, revision, updated_at) VALUES ('painter', 'FAKE', 'fake-flat', 1, now())",
  );
  expect((await issues("painter")).map((i) => i.code)).toEqual(["GRADE_LADDER_INVALID"]);
});
