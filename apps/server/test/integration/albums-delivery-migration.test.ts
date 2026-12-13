// 册位的交付字段一次性回填（ADR-0044 §7，迁移 0028）：从 0027 的库出发，造出带轮换、零件、大写名、回收站与手动册的数据，
// 迁到最新后核对 `target`、`part`、`variant` 与交付键小写化。
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { journal, MIGRATIONS_FOLDER, runMigrations } from "@erp4/migrations";
import { createTestDatabase, type TestDatabase } from "@erp4/testkit";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";

let testDb: TestDatabase;
let client: pg.Client;

/** The migrations up to and including the one whose tag starts with `prefix`, as a drizzle folder of their own. */
function folderUpTo(prefix: string): string {
  const folder = mkdtempSync(join(tmpdir(), "erp4-migrations-"));
  cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
  const path = join(folder, "meta", "_journal.json");
  const raw = JSON.parse(readFileSync(path, "utf8")) as { entries: { idx: number; tag: string }[] };
  const last = journal().find((e) => e.tag.startsWith(prefix));
  if (last === undefined) throw new Error(`Migration ${prefix} is not in the journal`);
  raw.entries = raw.entries.filter((e) => e.idx <= last.idx);
  writeFileSync(path, JSON.stringify(raw));
  return folder;
}

let seq = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;

interface OldSlot {
  readonly name: string;
  readonly spec?: object | null;
}

async function album(exporter: string, slots: readonly OldSlot[], deleted = false): Promise<string[]> {
  const id = uuid();
  await client.query(
    `INSERT INTO albums.albums (id, game_id, name, exporter, state, created_at, updated_at, deleted_at)
     VALUES ($1, 'bead-bus2', $2, $3, 'DRAFT', now(), now(), $4)`,
    [id, `册 ${id}`, exporter, deleted ? new Date() : null],
  );
  const ids: string[] = [];
  for (const [position, slot] of slots.entries()) {
    const slotId = uuid();
    ids.push(slotId);
    await client.query(
      "INSERT INTO albums.slots (id, album_id, name, position, spec) VALUES ($1, $2, $3, $4, $5::jsonb)",
      [
        slotId,
        id,
        slot.name,
        position,
        slot.spec === undefined || slot.spec === null ? null : JSON.stringify(slot.spec),
      ],
    );
  }
  return ids;
}

const layered = { layers: ["shade", "detail", "highlight"] };
let art: string[];
let trashed: string[];
let manual: string[];
let zip: string[];

beforeAll(async () => {
  testDb = await createTestDatabase();
  await runMigrations(testDb.url, folderUpTo("0027_"));
  client = new pg.Client({ connectionString: testDb.url });
  await client.connect();
  art = await album("bead-bus2.skin", [
    { name: "car.body", spec: layered },
    { name: "car.body.doorL", spec: layered },
    { name: "car.body.doorR", spec: layered },
    { name: "car.wheel", spec: { frames: 1 } },
    { name: "car.wheel.2", spec: { frames: 1 } },
    { name: "car.wheel.10", spec: { frames: 1 } },
    { name: "ui.Button", spec: { width: 1 } },
    { name: "Plain" },
    { name: "plain" },
    { name: "level.0" },
  ]);
  trashed = await album("bead-bus2.audio", [{ name: "SFX.Click.2" }], true);
  // A hand-made album (no spec): the parts are told by name; `car.wheel.doorL` has no body named `car.wheel`.
  manual = await album("bead-bus2.skin", [{ name: "bus" }, { name: "bus.doorL" }, { name: "lone.doorR" }]);
  zip = await album("zip", [{ name: "第 1 关" }, { name: "Level.3" }]);
  await runMigrations(testDb.url);
}, 180_000);

afterAll(async () => {
  await client?.end();
  await testDb?.drop();
});

async function read(ids: readonly string[]) {
  const { rows } = await client.query<{
    id: string;
    name: string;
    target: string;
    part: string | null;
    variant: number;
  }>("SELECT id, name, target, part, variant FROM albums.slots WHERE id = ANY($1::uuid[])", [ids]);
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => {
    const r = byId.get(id) as (typeof rows)[number];
    return [r.name, r.target, r.part, r.variant];
  });
}

test("the rotation suffix becomes the variant and the parts of a layered body are split off", async () => {
  expect(await read(art)).toEqual([
    ["car.body", "car.body", null, 1],
    // Lower-cased as a delivery key; target and part keep their case, so the match name `car.body.doorL` is unchanged.
    ["car.body.doorl", "car.body", "doorL", 1],
    ["car.body.doorr", "car.body", "doorR", 1],
    ["car.wheel", "car.wheel", null, 1],
    ["car.wheel.2", "car.wheel", null, 2],
    ["car.wheel.10", "car.wheel", null, 10],
    ["ui.button", "ui.Button", null, 1],
    // Two names that differ only in case would collide as keys: left as they are, for publishing to report.
    ["Plain", "Plain", null, 1],
    ["plain", "plain", null, 1],
    // `.0` is no rotation number (variants start at 1).
    ["level.0", "level.0", null, 1],
  ]);
});

test("albums in the trash and hand-made albums are backfilled too", async () => {
  expect(await read(trashed)).toEqual([["sfx.click.2", "SFX.Click", null, 2]]);
  expect(await read(manual)).toEqual([
    ["bus", "bus", null, 1],
    ["bus.doorl", "bus", "doorL", 1],
    ["lone.doorr", "lone.doorR", null, 1],
  ]);
});

test("an album of the platform's ZIP keeps its names (they are no delivery keys)", async () => {
  expect(await read(zip)).toEqual([
    ["第 1 关", "第 1 关", null, 1],
    ["Level.3", "Level", null, 3],
  ]);
});

test("the game's delivery exporters become asset-pack, one audit record each; the generic ZIP stays", async () => {
  const { rows } = await client.query<{ exporter: string; n: string }>(
    "SELECT exporter, count(*) AS n FROM albums.albums GROUP BY exporter ORDER BY exporter",
  );
  expect(rows.map((r) => [r.exporter, Number(r.n)])).toEqual([
    ["asset-pack", 3],
    ["zip", 1],
  ]);
  const audit = await client.query<{ before: unknown; after: unknown; action: string; source: string }>(
    "SELECT before, after, action, source FROM audit.records WHERE request_id = 'migration-0029' ORDER BY before->>'exporter'",
  );
  expect(audit.rows).toEqual([
    {
      before: { exporter: "bead-bus2.audio" },
      after: { exporter: "asset-pack" },
      action: "ALBUM_MIGRATE_EXPORTER",
      source: "STARTUP",
    },
    {
      before: { exporter: "bead-bus2.skin" },
      after: { exporter: "asset-pack" },
      action: "ALBUM_MIGRATE_EXPORTER",
      source: "STARTUP",
    },
    {
      before: { exporter: "bead-bus2.skin" },
      after: { exporter: "asset-pack" },
      action: "ALBUM_MIGRATE_EXPORTER",
      source: "STARTUP",
    },
  ]);
});
