// Jobs admitted while no worker runs, executed after their album changed (ADR-0026 §3, §5): the export compares the
// frozen revision in its snapshot (withdrawn since → ALBUM_CHANGED), the allocation refuses an album no longer a draft
// (ALBUM_PUBLISHED) or deleted (ALBUM_DELETED); an album purged from the trash meanwhile leaves no row to read, and
// both fail with ALBUM_DELETED (ADR-0020 §3); none is retryable. Its own file: DBOS launches once per process.
import { expect, test } from "vitest";
import {
  call,
  cellsOf,
  createAlbum,
  createItems,
  etagOf,
  openAlbumsHarness,
  place,
  settled,
  shelfGame,
} from "./albums-harness.ts";

const game = () => shelfGame();

test("Jobs executed after the album changed: export ALBUM_CHANGED, allocation ALBUM_PUBLISHED / ALBUM_DELETED, purged ALBUM_DELETED", async () => {
  // Admitted with only the engine's client (no worker): the Jobs wait in their queues while the albums change.
  const admitting = await openAlbumsHarness({ client: true, games: [game()] });
  let ids: {
    exported: string;
    publishedThen: string;
    deletedThen: string;
    exportPurged: string;
    allocationPurged: string;
  };
  try {
    const harness = admitting;
    const items = await createItems(harness, "card", [
      { name: "一" },
      { name: "二" },
      { name: "三" },
      { name: "四" },
      { name: "五" },
    ]);
    const make = async (name: string, item: string) => {
      const album = await createAlbum(harness, name, [
        { name: "位", requirements: [{ product_id: "card", count: 1 }] },
      ]);
      const [cell] = await cellsOf(harness, album.id);
      await place(harness, album.id, [[cell?.id as string, item]]);
      return album.id;
    };
    const etag = (id: string) => etagOf(harness, id);
    // Export accepted, then the album is withdrawn.
    const toExport = await make("撤回", items[0] as string);
    await call(harness, "POST", `/albums/${toExport}:publish`, { ifMatch: await etag(toExport) });
    const exported = await call(harness, "POST", `/albums/${toExport}:export`, { body: { format: "zip" } });
    expect(exported.status).toBe(202);
    await call(harness, "POST", `/albums/${toExport}:withdraw`, { ifMatch: await etag(toExport) });
    // Allocation accepted, then the album is published.
    const toPublish = await make("发布", items[1] as string);
    const allocated = await call(harness, "POST", `/albums/${toPublish}:allocate`, {
      body: { mode: "ALL" },
      ifMatch: await etag(toPublish),
    });
    expect(allocated.status).toBe(202);
    await call(harness, "POST", `/albums/${toPublish}:publish`, { ifMatch: await etag(toPublish) });
    // Allocation accepted, then the album is deleted.
    const toDelete = await make("删除", items[2] as string);
    const deleting = await call(harness, "POST", `/albums/${toDelete}:allocate`, {
      body: { mode: "ALL" },
      ifMatch: await etag(toDelete),
    });
    expect(deleting.status).toBe(202);
    expect((await call(harness, "DELETE", `/albums/${toDelete}`, { ifMatch: await etag(toDelete) })).status).toBe(204);
    // Export and allocation accepted, then the albums are deleted and purged from the trash.
    const exportGone = await make("导出后清除", items[3] as string);
    await call(harness, "POST", `/albums/${exportGone}:publish`, { ifMatch: await etag(exportGone) });
    const exportPurged = await call(harness, "POST", `/albums/${exportGone}:export`, { body: { format: "zip" } });
    expect(exportPurged.status).toBe(202);
    const allocationGone = await make("分配后清除", items[4] as string);
    const allocationPurged = await call(harness, "POST", `/albums/${allocationGone}:allocate`, {
      body: { mode: "ALL" },
      ifMatch: await etag(allocationGone),
    });
    expect(allocationPurged.status).toBe(202);
    for (const id of [exportGone, allocationGone])
      expect((await call(harness, "DELETE", `/albums/${id}`, { ifMatch: await etag(id) })).status).toBe(204);
    const purged = await call(harness, "POST", "/trash-entries:batch-purge", {
      body: {
        entries: [exportGone, allocationGone].map((id) => ({ kind: "ALBUM", id, deletion_generation: 1 })),
      },
    });
    expect(purged.body.results.map((r: { status: number }) => r.status)).toEqual([204, 204]);
    ids = {
      exported: exported.body.id,
      publishedThen: allocated.body.id,
      deletedThen: deleting.body.id,
      exportPurged: exportPurged.body.id,
      allocationPurged: allocationPurged.body.id,
    };
  } finally {
    await admitting.close({ keepDatabase: true });
  }
  // A worker on the same database runs them now.
  const running = await openAlbumsHarness({ worker: true, testDb: admitting.testDb, games: [game()] });
  try {
    expect((await settled(running, ids.exported)).failure).toMatchObject({ code: "ALBUM_CHANGED", retryable: false });
    expect((await settled(running, ids.publishedThen)).failure).toMatchObject({
      code: "ALBUM_PUBLISHED",
      retryable: false,
    });
    expect((await settled(running, ids.deletedThen)).failure).toMatchObject({
      code: "ALBUM_DELETED",
      retryable: false,
    });
    for (const purged of [ids.exportPurged, ids.allocationPurged])
      expect((await settled(running, purged)).failure).toMatchObject({ code: "ALBUM_DELETED", retryable: false });
  } finally {
    await running.close();
  }
});
