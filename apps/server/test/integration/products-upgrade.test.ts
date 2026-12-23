// The roll-out of ADR-0043 on a library at migration 0022 (before the lifecycle): registered products carry the old
// declaration snapshots and one product the code dropped long ago was deactivated (`deactivated_at`). Migrating to the
// latest and starting the api must plan exactly that product as a deletion (no spurious changes to the others), and
// confirming it must succeed. The old snapshots are the G2 representation of today's code, which is what 0022 stored.
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrateEngine } from "@erp4/jobs";
import { journal, MIGRATIONS_FOLDER, runMigrations } from "@erp4/migrations";
import type { GamesService } from "@erp4/mod-games";
import { createTestDatabase, type TestDatabase } from "@erp4/testkit";
import { afterAll, beforeAll, expect, test } from "vitest";
import { GAMES } from "../../host/index.ts";
import { type AlbumsHarness, call, openAlbumsHarness, settled } from "./albums-harness.ts";

const PIXEL_BUS = "pixel-bus";
let h: AlbumsHarness;

/** The migrations up to and including 0022, as a drizzle folder of their own. */
function folderUpTo0022(): string {
  const folder = mkdtempSync(join(tmpdir(), "erp4-migrations-0022-"));
  cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
  const path = join(folder, "meta", "_journal.json");
  const raw = JSON.parse(readFileSync(path, "utf8")) as { entries: { idx: number; tag: string }[] };
  const last = journal().find((e) => e.tag.startsWith("0022_"));
  if (last === undefined) throw new Error("Migration 0022 is not in the journal");
  raw.entries = raw.entries.filter((e) => e.idx <= last.idx);
  writeFileSync(path, JSON.stringify(raw));
  return folder;
}

/** What 0022 stored for every product of today's games: the G2 representation without `pending`. */
async function snapshots(): Promise<{ game_id: string; product_id: string; position: number; declaration: unknown }[]> {
  const source = await openAlbumsHarness({ games: GAMES });
  try {
    const games = source.host.assembled.services.get("games") as GamesService;
    return GAMES.flatMap((game) =>
      game.products.map((product, position) => {
        const { pending: _pending, ...declaration } = games.declaredProduct(game.id, product.id) as Record<
          string,
          unknown
        >;
        return { game_id: game.id, product_id: product.id, position, declaration };
      }),
    );
  } finally {
    await source.close();
  }
}

let testDb: TestDatabase;

beforeAll(async () => {
  const old = await snapshots();
  testDb = await createTestDatabase();
  await runMigrations(testDb.url, folderUpTo0022());
  await migrateEngine(testDb.url);
  const { default: pg } = await import("pg");
  const client = new pg.Client({ connectionString: testDb.url });
  await client.connect();
  try {
    for (const row of old)
      await client.query(
        `INSERT INTO games.products (game_id, product_id, declaration, position, registered_at)
         VALUES ($1, $2, $3::jsonb, $4, now())`,
        [row.game_id, row.product_id, JSON.stringify(row.declaration), row.position],
      );
    // The product the code dropped long ago: a deactivated registration under pixel-bus with a ladder row and no items.
    const donor = old.find((r) => r.game_id === PIXEL_BUS && r.product_id === "backdrop");
    if (donor === undefined) throw new Error("pixel-bus has no backdrop to copy a stale snapshot from");
    await client.query(
      `INSERT INTO games.products (game_id, product_id, declaration, position, registered_at, deactivated_at)
       VALUES ($1, 'theme', $2::jsonb, 99, now(), now())`,
      [PIXEL_BUS, JSON.stringify({ ...(donor.declaration as object), id: "theme", title: "主题" })],
    );
  } finally {
    await client.end();
  }
  await runMigrations(testDb.url);
  h = await openAlbumsHarness({ games: GAMES, testDb, worker: true });
}, 180_000);

afterAll(async () => {
  await h?.close();
});

test("the plan holds the stale product as a deletion and nothing else", async () => {
  for (const game of GAMES) {
    const plan = (await call(h, "GET", "/product-plan", { game: game.id })).body;
    const entries = plan.entries.map((e: { product_id: string; kind: string }) => `${e.kind} ${e.product_id}`);
    expect(entries, game.id).toEqual(game.id === PIXEL_BUS ? ["DELETE theme"] : []);
  }
  const listed = (await call(h, "GET", "/products?page_size=100", { game: PIXEL_BUS })).body.items;
  expect(listed.find((p: { id: string }) => p.id === "theme")?.pending).not.toBeNull();
});

test("confirming it deletes the registration and the plan is empty again", async () => {
  const plan = (await call(h, "GET", "/product-plan", { game: PIXEL_BUS })).body;
  const entry = plan.entries[0];
  const accepted = await call(h, "POST", "/products/theme:apply", {
    game: PIXEL_BUS,
    body: { plan_digest: entry.digest },
  });
  expect(accepted.status, JSON.stringify(accepted.body)).toBe(202);
  const job = await settled(h, accepted.body.id, PIXEL_BUS);
  expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
  expect(job.result).toMatchObject({ kind: "DELETE", items_affected: 0 });
  expect((await call(h, "GET", "/product-plan", { game: PIXEL_BUS })).body.entries).toEqual([]);
  const left = await h.sql.query("SELECT product_id FROM games.products WHERE game_id = $1 AND product_id = 'theme'", [
    PIXEL_BUS,
  ]);
  expect(left.rows).toEqual([]);
  const changes = (await call(h, "GET", "/products/theme/changes", { game: PIXEL_BUS })).body.items;
  expect(changes[0]).toMatchObject({ category: "DELETE" });
});
