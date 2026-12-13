// Export on PostgreSQL + MinIO with the worker in this process (ADR-0026 §5, ADR-0040 A17, J12): the generic ZIP
// (canonical manifest + originals) downloaded through J12 with an RFC 8187 file name; a game exporter's refusal lists
// every problem located to its cell (byte equality across time zones is proven on threads started in each zone, in
// modules/albums/test/integration/export-pool.test.ts); a bad output name is EXPORT_OUTPUT_INVALID; stored sizes over
// 512 MB are refused before any byte is read; a missing original is ITEM_CONTENT_MISSING; the endpoint's checks.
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

/** The snapshots the delivery exporters were handed, by format (the exporter runs in this process). */
const seen = new Map<string, ExportSnapshot>();

/** What the exporters below write about the album they were handed (the platform's own pack is the `asset-pack` exporter). */
const deliveryFile = (snapshot: ExportSnapshot, files: readonly unknown[]) => ({
  name: "delivery.json",
  media_type: "application/json",
  bytes: new TextEncoder().encode(
    JSON.stringify({
      game_id: snapshot.album.manifest?.game_id ?? null,
      pack: snapshot.album.manifest?.pack ?? null,
      delivery: snapshot.album.exporter === snapshot.album.format,
      exporter: snapshot.album.format,
      manifest_digest: snapshot.album.manifest?.digest ?? null,
      files,
    }),
  ),
});

/** A delivery exporter: `<slot>.png` per slot and `delivery.json`; it reads only the cells' items. */
const deliver = (format: string): ExporterDeclaration => ({
  format,
  title: format,
  description: "每个册位一个文件与 delivery.json",
  needs_source_bytes: false,
  export: (snapshot) => {
    seen.set(format, snapshot);
    const files = snapshot.slots.map((slot) => {
      const item = slot.cells[0]?.item;
      if (item === undefined) throw new Error("empty slot");
      return {
        slot: slot.name,
        path: `${slot.name}.png`,
        item_id: item.item_id,
        sha256: item.sha256,
        media_type: item.media_type,
        size_bytes: item.content.byteLength,
        attributes: { height: item.attributes.height ?? null },
      };
    });
    return {
      files: [
        deliveryFile(snapshot, files),
        ...snapshot.slots.map((slot) => ({
          name: `${slot.name}.png`,
          media_type: "image/png",
          bytes: slot.cells[0]?.item.content as Uint8Array,
        })),
      ],
    };
  },
});

/** Writes more than the 512 MB an export may output (its input is small). */
const huge: ExporterDeclaration = {
  format: "shelf.huge",
  title: "过大输出",
  description: "输出超过上限",
  needs_source_bytes: false,
  export: () => ({
    files: [{ name: "huge.wav", media_type: "audio/wav", bytes: new Uint8Array(513 * 1024 * 1024) }],
  }),
};

const game = () =>
  shelfGame({ slotted: true, exporters: [srOnly, badName, deliver("shelf.pack"), deliver("shelf.proj"), huge] });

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

const apply = (payload: object) => call(h, "POST", "/albums:apply-manifest", { body: payload });

test("a delivery album: the default format is its exporter and writes pack.json with the digest and attributes; a projection says so", async () => {
  const [one, two] = await createItems(h, "skin", [
    { name: "车身", attributes: { target_slot: "car.body", height: 20 } },
    { name: "车门", attributes: { target_slot: "car.door", height: 10 } },
  ]);
  const manifest = {
    exporter: "shelf.pack",
    manifest: {
      format: "erp4.slot-manifest/1",
      game_id: GAME,
      pack: "export.pack",
      slots: [
        { name: "car.body", product_id: "skin", spec: { max_height: 30 } },
        { name: "car.door", product_id: "skin", spec: { max_height: 30 } },
      ],
    },
  };
  const applied = await apply(manifest);
  expect(applied.status).toBe(201);
  const album = applied.body.album;
  const cells = await cellsOf(h, album.id);
  await place(h, album.id, [
    [cells[0]?.id as string, one as string],
    [cells[1]?.id as string, two as string],
  ]);
  expect((await call(h, "POST", `/albums/${album.id}:publish`, { ifMatch: await etagOf(h, album.id) })).status).toBe(
    200,
  );

  // No `format`: the album's delivery exporter.
  const submitted = await call(h, "POST", `/albums/${album.id}:export`, { body: {} });
  expect(submitted.status, JSON.stringify(submitted.body)).toBe(202);
  const job = await settled(h, submitted.body.id);
  expect(job.state, JSON.stringify(job.failure)).toBe("SUCCEEDED");
  expect(job.basis).toMatchObject({ format: "shelf.pack" });
  const delivered = seen.get("shelf.pack") as ExportSnapshot;
  expect(delivered.album).toMatchObject({
    exporter: "shelf.pack",
    format: "shelf.pack",
    manifest: { game_id: GAME, pack: "export.pack", digest: applied.body.digest },
  });
  expect(delivered.slots[0]).toMatchObject({ name: "car.body", spec: { max_height: 30 }, state: "ACTIVE" });
  // needs_source_bytes: false: no source is read.
  expect(delivered.sources).toEqual({});
  const entries = readZip((await download(job)).bytes);
  const pack = JSON.parse(new TextDecoder().decode(entries["delivery.json"]));
  expect(pack).toMatchObject({
    game_id: GAME,
    pack: "export.pack",
    delivery: true,
    exporter: "shelf.pack",
    manifest_digest: applied.body.digest,
    files: [
      { slot: "car.body", path: "car.body.png", item_id: one, attributes: { height: 20 } },
      { slot: "car.door", path: "car.door.png", item_id: two, attributes: { height: 10 } },
    ],
  });
  expect(Object.keys(entries).sort()).toEqual(["car.body.png", "car.door.png", "delivery.json"]);

  // Another exporter is a projection: the same pack, `delivery: false`.
  const projected = await exportJob(album.id, "shelf.proj");
  const projection = JSON.parse(new TextDecoder().decode(readZip((await download(projected)).bytes)["delivery.json"]));
  expect(projection).toMatchObject({ delivery: false, exporter: "shelf.proj", manifest_digest: applied.body.digest });
});

test("the output of an exporter is held to 512 MB too: ALBUM_EXPORT_TOO_LARGE", async () => {
  const album = await published("大输出", await createItems(h, "card", [{ name: "小" }]));
  const job = await exportJob(album.id, "shelf.huge");
  expect(job.failure).toMatchObject({ code: "ALBUM_EXPORT_TOO_LARGE", retryable: false });
});
