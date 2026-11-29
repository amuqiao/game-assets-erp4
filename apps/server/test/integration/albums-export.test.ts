// Export on PostgreSQL + MinIO with the worker in this process (ADR-0026 §5, ADR-0040 A17, J12): the generic ZIP
// (canonical manifest + originals) downloaded through J12 with an RFC 8187 file name; the same revision exported twice
// — once in Asia/Shanghai, once in UTC — gives the same bytes; a game exporter's refusal lists every problem located
// to its cell; a bad output name is EXPORT_OUTPUT_INVALID; stored sizes over 512 MB are refused before any byte is
// read; a missing original is ITEM_CONTENT_MISSING; the endpoint's checks.
import type { ExporterDeclaration, ExportSnapshot } from "@erp4/sdk";
import { afterAll, beforeAll, expect, test } from "vitest";
import {
  type AlbumsHarness,
  call,
  cellsOf,
  createAlbum,
  createItems,
  etagOf,
  GAME,
  HOST,
  type JobBody,
  openAlbumsHarness,
  place,
  readZip,
  settled,
  shelfGame,
} from "./albums-harness.ts";

/** Every card must be SR; problems located to slot and cell. */
const srOnly: ExporterDeclaration = {
  format: "shelf.sr",
  title: "只要 SR",
  description: "每格都要是 SR 卡",
  export: (snapshot: ExportSnapshot) => {
    const problems = snapshot.slots.flatMap((slot, slot_index) =>
      slot.cells
        .filter((c) => c.item.attributes.rarity !== "SR")
        .map((c) => ({ slot_index, cell_id: c.cell_id, code: "NOT_SR", message: `${c.item.title} 不是 SR` })),
    );
    if (problems.length > 0) return { problems };
    return { files: [{ name: "cards.json", media_type: "application/json", bytes: new TextEncoder().encode("[]") }] };
  },
};

/** Writes a name outside the file convention. */
const badName: ExporterDeclaration = {
  format: "shelf.bad",
  title: "坏文件名",
  description: "输出不合约定的文件名",
  export: () => ({ files: [{ name: "../escape.txt", media_type: "text/plain", bytes: new Uint8Array([1]) }] }),
};

const game = () => shelfGame({ exporters: [srOnly, badName] });

let h: AlbumsHarness;
beforeAll(async () => {
  h = await openAlbumsHarness({ worker: true, games: [game()] });
});
afterAll(() => h.close());

/** A published album of `items` (one slot of cards). */
async function published(name: string, items: readonly string[]) {
  const album = await createAlbum(h, name, [
    { name: "第 1 位", requirements: [{ product_id: "card", count: items.length }] },
  ]);
  const cells = await cellsOf(h, album.id);
  expect(
    (
      await place(
        h,
        album.id,
        cells.map((c, i) => [c.id, items[i] as string] as const),
      )
    ).status,
  ).toBe(200);
  const done = await call(h, "POST", `/albums/${album.id}:publish`, { ifMatch: await etagOf(h, album.id) });
  expect(done.status).toBe(200);
  return { id: album.id, cells: cells.map((c) => c.id), revision: done.body.revision as number };
}

async function exportJob(albumId: string, format: string, harness = h): Promise<JobBody> {
  const submitted = await call(harness, "POST", `/albums/${albumId}:export`, { body: { format } });
  expect(submitted.status, JSON.stringify(submitted.body)).toBe(202);
  return settled(harness, submitted.body.id);
}

async function download(job: JobBody) {
  const file = job.result.files[0];
  const response = await h.app.inject({
    method: "GET",
    url: `/api/games/${GAME}/jobs/${job.id}/files/${encodeURIComponent(file.name)}`,
    headers: HOST,
  });
  expect(response.statusCode).toBe(200);
  return { bytes: response.rawPayload, disposition: response.headers["content-disposition"] as string, file };
}

test("the generic ZIP: canonical manifest + originals, downloaded through J12 with its Chinese file name", async () => {
  const items = await createItems(h, "card", [
    { name: "火", rarity: "SR", recommended: true },
    { name: "水", rarity: "N" },
  ]);
  const album = await published("第一册", items);
  const job = await exportJob(album.id, "zip");
  expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
  expect(job.basis).toMatchObject({ album_revision: album.revision });
  expect(job.result).toMatchObject({
    album_revision: album.revision,
    format: "zip",
    files: [{ name: "第一册.zip", media_type: "application/zip" }],
  });
  const { bytes, disposition, file } = await download(job);
  expect(bytes.byteLength).toBe(file.size_bytes);
  expect(disposition).toContain(`filename*=UTF-8''${encodeURIComponent("第一册.zip")}`);
  const entries = readZip(new Uint8Array(bytes));
  // Sorted by path in the archive.
  expect(Object.keys(entries)).toEqual([...[...items].sort().map((id) => `items/${id}.png`), "manifest.json"]);
  const manifestText = new TextDecoder().decode(entries["manifest.json"]);
  const manifest = JSON.parse(manifestText);
  expect(manifest).toMatchObject({
    format: "erp4.album/1",
    album: { id: album.id, name: "第一册", revision: album.revision },
    slots: [
      {
        index: 0,
        name: "第 1 位",
        cells: album.cells.map((cell_id, i) => ({
          cell_id,
          item: { item_id: items[i], product: "card", media_type: "image/png", file: `items/${items[i]}.png` },
        })),
      },
    ],
  });
  expect(manifest.slots[0].cells[0].item).toMatchObject({ title: "火", recommended: true, grade: "top" });
  // Canonical: keys sorted at every level.
  expect(manifestText.indexOf('"album"')).toBeLessThan(manifestText.indexOf('"format"'));
  const original = await h.storage.readBytes(
    `blobs/sha256/${manifest.slots[0].cells[0].item.sha256.slice(0, 2)}/${manifest.slots[0].cells[0].item.sha256}`,
  );
  expect(Buffer.from(entries[`items/${items[0]}.png`] as Uint8Array).equals(Buffer.from(original as Uint8Array))).toBe(
    true,
  );
});

test("the same revision exported twice, in Asia/Shanghai and in UTC, gives the same bytes", async () => {
  const items = await createItems(h, "card", [{ name: "风", rarity: "SR" }]);
  const album = await published("时区", items);
  const zone = process.env.TZ;
  try {
    process.env.TZ = "Asia/Shanghai";
    const shanghai = await download(await exportJob(album.id, "zip"));
    process.env.TZ = "UTC";
    const utc = await download(await exportJob(album.id, "zip"));
    expect(Buffer.from(shanghai.bytes).equals(Buffer.from(utc.bytes))).toBe(true);
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test("a game exporter's refusal fails with ALBUM_EXPORT_REJECTED and every problem located to its cell", async () => {
  const items = await createItems(h, "card", [
    { name: "甲", rarity: "N" },
    { name: "乙", rarity: "SR" },
    { name: "丙", rarity: "N" },
  ]);
  const album = await published("拒绝", items);
  const job = await exportJob(album.id, "shelf.sr");
  expect(job.state).toBe("FAILED");
  expect(job.failure).toMatchObject({ code: "ALBUM_EXPORT_REJECTED", retryable: false });
  expect(job.failure.problems).toEqual([
    { slot_index: 0, cell_id: album.cells[0], code: "NOT_SR", message: "甲 不是 SR" },
    { slot_index: 0, cell_id: album.cells[2], code: "NOT_SR", message: "丙 不是 SR" },
  ]);
  // An album that passes: the exporter's file packed into the ZIP.
  const passing = await published("全 SR", await createItems(h, "card", [{ name: "丁", rarity: "SR" }]));
  const ok = await exportJob(passing.id, "shelf.sr");
  expect(ok.result.files[0].name).toBe("全 SR.shelf.sr.zip");
  expect(Object.keys(readZip(new Uint8Array((await download(ok)).bytes)))).toEqual(["cards.json"]);
});

test("an output name outside the file convention is EXPORT_OUTPUT_INVALID", async () => {
  const album = await published("坏名", await createItems(h, "card", [{ name: "戊" }]));
  const job = await exportJob(album.id, "shelf.bad");
  expect(job.failure).toMatchObject({ code: "EXPORT_OUTPUT_INVALID", retryable: false });
  expect(job.failure.detail).toContain("../escape.txt");
});

test("stored sizes over 512 MB are refused before reading (ALBUM_EXPORT_TOO_LARGE); a missing original is ITEM_CONTENT_MISSING", async () => {
  const [big] = await createItems(h, "card", [{ name: "大" }]);
  const album = await published("超限", [big as string]);
  await h.sql.query("UPDATE items.items SET content_size_bytes = $1 WHERE id = $2", [600 * 1024 * 1024, big]);
  const tooLarge = await exportJob(album.id, "zip");
  expect(tooLarge.failure).toMatchObject({ code: "ALBUM_EXPORT_TOO_LARGE", retryable: false });

  const [gone] = await createItems(h, "card", [{ name: "丢" }]);
  const lost = await published("丢原件", [gone as string]);
  const sha = (await h.sql.query<{ s: string }>("SELECT content_sha256 AS s FROM items.items WHERE id = $1", [gone]))
    .rows[0]?.s as string;
  await h.storage.delete(`blobs/sha256/${sha.slice(0, 2)}/${sha}`);
  const missing = await exportJob(lost.id, "zip");
  expect(missing.failure).toMatchObject({ code: "ITEM_CONTENT_MISSING", retryable: false });
  expect(missing.failure.detail).toContain(gone);
});

test("endpoint checks: a draft is ALBUM_NOT_PUBLISHED, an unknown format EXPORTER_NOT_FOUND, an unknown album 404", async () => {
  const draft = await createAlbum(h, "草稿", [{ name: "位", requirements: [{ product_id: "card", count: 1 }] }]);
  expect(await call(h, "POST", `/albums/${draft.id}:export`, { body: { format: "zip" } })).toMatchObject({
    status: 409,
    body: { code: "ALBUM_NOT_PUBLISHED" },
  });
  const album = await published("格式", await createItems(h, "card", [{ name: "己" }]));
  expect(await call(h, "POST", `/albums/${album.id}:export`, { body: { format: "nope" } })).toMatchObject({
    status: 422,
    body: { code: "EXPORTER_NOT_FOUND" },
  });
  expect(
    (await call(h, "POST", "/albums/01930000-0000-7000-8000-000000000000:export", { body: { format: "zip" } })).status,
  ).toBe(404);
});
