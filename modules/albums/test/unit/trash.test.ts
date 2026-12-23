// How restoring and purging an album judge (ADR-0020 §3), over in-memory stores: state and generation first; restore
// clears the cells whose item is not in the library (deleted, or purged: no facts) and lists them in album order,
// comes back as a draft with revision + 1; purge removes the rows.
import { AppError, type Tx } from "@erp4/platform";
import { expect, test } from "vitest";
import type { CellRecord } from "../../application/ports.ts";
import { type AlbumTrashDeps, purgeAlbum, restoreAlbum, type TrashAlbumRecord } from "../../application/trash.ts";

const tx = {} as Tx;
const GAME = "shelf";
const at = new Date("2026-11-29T00:00:00Z");

const album: TrashAlbumRecord = {
  id: "a1",
  game_id: GAME,
  name: "春季册",
  exporter: "zip",
  manifest: null,
  state: "PUBLISHED",
  revision: 4,
  content_version: 0,
  archives: [],
  published_at: at,
  created_at: at,
  updated_at: at,
  deleted_at: at,
  deletion_generation: 2,
};

const cell = (id: string, item: string | null): CellRecord => ({
  id,
  slot_id: "s1",
  product_id: "card",
  item_id: item,
  ordinal: 0,
});

function setup(row: TrashAlbumRecord | undefined) {
  const written: { cell_id: string; item_id: string | null }[][] = [];
  const audit: { action: string; after?: unknown }[] = [];
  let current = row;
  const deps = {
    trash: {
      find: async () => current,
      restore: async () => {
        current = {
          ...(current as TrashAlbumRecord),
          deleted_at: null,
          state: "DRAFT",
          published_at: null,
          revision: 5,
        };
        return current;
      },
      remove: async () => {
        current = undefined;
      },
    },
    store: {
      cells: async () => [cell("c1", "live"), cell("c2", "deleted"), cell("c3", null), cell("c4", "purged")],
      setItems: async (_tx: Tx, changes: { cell_id: string; item_id: string | null }[]) => void written.push(changes),
    },
    items: {
      facts: async () => [
        { id: "live", deleted_at: null },
        { id: "deleted", deleted_at: at },
      ],
    },
    audit: { record: async (_tx: Tx, entry: { action: string; after?: unknown }) => void audit.push(entry) },
  } as unknown as AlbumTrashDeps;
  return { deps, written, audit, current: () => current };
}

const codeOf = (error: unknown) => (error instanceof AppError ? error.code : error);

test("restore refuses an unknown album, one not in the trash and a stale generation", async () => {
  expect(
    codeOf(await restoreAlbum(tx, setup(undefined).deps, GAME, { id: "a1", deletion_generation: 2 }).catch((e) => e)),
  ).toBe("NOT_FOUND");
  const live = setup({ ...album, deleted_at: null }).deps;
  expect(codeOf(await restoreAlbum(tx, live, GAME, { id: "a1", deletion_generation: 2 }).catch((e) => e))).toBe(
    "TRASH_NOT_DELETED",
  );
  const stale = setup(album).deps;
  expect(codeOf(await purgeAlbum(tx, stale, GAME, { id: "a1", deletion_generation: 1 }).catch((e) => e))).toBe(
    "TRASH_GENERATION_MISMATCH",
  );
});

test("restore clears the cells of items not in the library, lists them, and comes back as a draft", async () => {
  const { deps, written, audit, current } = setup(album);
  const output = await restoreAlbum(tx, deps, GAME, { id: "a1", deletion_generation: 2 });
  expect(output.cleared_cells).toEqual([
    { slot_id: "s1", cell_id: "c2", item_id: "deleted" },
    { slot_id: "s1", cell_id: "c4", item_id: "purged" },
  ]);
  expect(written).toEqual([
    [
      { cell_id: "c2", item_id: null },
      { cell_id: "c4", item_id: null },
    ],
  ]);
  expect(current()).toMatchObject({ state: "DRAFT", deleted_at: null, revision: 5 });
  expect(audit.map((a) => a.action)).toEqual(["ALBUM_RESTORE"]);
});

test("purge removes the album and records ALBUM_PURGE", async () => {
  const { deps, audit, current } = setup(album);
  await purgeAlbum(tx, deps, GAME, { id: "a1", deletion_generation: 2 });
  expect(current()).toBeUndefined();
  expect(audit.map((a) => a.action)).toEqual(["ALBUM_PURGE"]);
});
