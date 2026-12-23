import type { Tx } from "@erp4/platform";
import { expect, test, vi } from "vitest";
import type { AlbumsDeps } from "../../application/deps.ts";
import { getAlbumCells } from "../../application/queries.ts";

vi.mock("../../application/views.ts", () => ({
  albumCellsView: vi.fn(async () => ({ review_digest: "review", cells: [], actions: {}, problems: [] })),
}));

const tx = {} as Tx;
test("A11 establishes its read-only snapshot before the album or any review facts are read", async () => {
  const reads: string[] = [];
  const deps = {
    registry: { game: () => ({ id: "game" }) },
    store: {
      snapshot: async () => {
        reads.push("snapshot");
      },
      find: async () => {
        reads.push("album");
        return { id: "album" };
      },
    },
  } as unknown as AlbumsDeps;
  await expect(getAlbumCells(tx, deps, "game", "album")).resolves.toMatchObject({ review_digest: "review" });
  expect(reads).toEqual(["snapshot", "album"]);
});

test("A11 does not return an unchecked view when the snapshot cannot be established", async () => {
  const find = vi.fn();
  const failure = new Error("Cannot establish snapshot");
  const deps = {
    store: {
      snapshot: async () => {
        throw failure;
      },
      find,
    },
  } as unknown as AlbumsDeps;
  await expect(getAlbumCells(tx, deps, "game", "album")).rejects.toBe(failure);
  expect(find).not.toHaveBeenCalled();
});
