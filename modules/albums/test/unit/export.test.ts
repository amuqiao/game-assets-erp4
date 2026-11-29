// Export rules (ADR-0026 §5) without a database: the 512 MB bound on distinct stored files, the canonical manifest,
// the download name, ZIP entry paths checked segment by segment, the deterministic ZIP (same entries → same bytes,
// whatever the insertion order or the process's time zone), and the thread task's input (exact-length copies, each
// listed once for transfer).
import { unzipSync } from "fflate";
import { afterEach, expect, test } from "vitest";
import { entryPathProblems } from "../../application/export.ts";
import { canonicalJson, EXPORT_MAX_BYTES, exportBytes, fileBase, manifestOf } from "../../domain/export.ts";
import { deterministicZip, packEntries, type ZipEntry } from "../../infrastructure/zip.ts";
import { ZIP_TASK, zipTaskInput } from "../../infrastructure/zip-pool.ts";

const zone = process.env.TZ;
afterEach(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

test("the bound counts each stored file once (an item and a source sharing bytes)", () => {
  expect(
    exportBytes([
      { sha256: "a", size_bytes: 10 },
      { sha256: "a", size_bytes: 10 },
      { sha256: "b", size_bytes: 5 },
    ]),
  ).toBe(15);
  expect(EXPORT_MAX_BYTES).toBe(536_870_912);
});

test("canonical JSON sorts keys at every level, keeps array order and ends with a newline", () => {
  const a = canonicalJson({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: null }, u: undefined });
  const b = canonicalJson({ a: { c: null, d: [3, { y: 2, z: 1 }] }, b: 1 });
  expect(a).toBe(b);
  expect(a).toBe(
    '{\n  "a": {\n    "c": null,\n    "d": [\n      3,\n      {\n        "y": 2,\n        "z": 1\n      }\n    ]\n  },\n  "b": 1\n}\n',
  );
});

test("the manifest lists slots in order with their index and each item's file", () => {
  const manifest = manifestOf(
    {
      album: { id: "a1", name: "册", revision: 3, published_at: "2026-11-29T00:00:00.000Z" },
      slots: [
        {
          slot_id: "s1",
          name: "位",
          cells: [
            {
              cell_id: "c1",
              item: {
                item_id: "i1",
                product: "card",
                title: "火",
                grade: "starter",
                recommended: true,
                attributes: { power: 3 },
                sha256: "ab",
                media_type: "text/plain",
                size_bytes: 4,
              },
            },
          ],
        },
      ],
    },
    (t) => (t === "text/plain" ? "txt" : "bin"),
  );
  expect(manifest.format).toBe("erp4.album/1");
  expect(manifest.slots[0]).toMatchObject({ index: 0, slot_id: "s1", cells: [{ item: { file: "items/i1.txt" } }] });
});

test("the download name is one segment: separators, dots and control characters become _", () => {
  expect(fileBase("第一册")).toBe("第一册");
  expect(fileBase("a/b\\c..d\u0007")).toBe("a_b_c__d_");
  expect([...fileBase("长".repeat(130))].length).toBe(100);
});

test("ZIP entry paths are checked segment by segment", () => {
  expect(entryPathProblems([{ path: "manifest.json" }, { path: "items/i1.png" }])).toEqual([]);
  expect(entryPathProblems([{ path: "../x.txt" }, { path: "a//b.txt" }, { path: "a\\b.txt" }])).toEqual([
    "条目「../x.txt」第 1 段：文件名不能是 . 或 .. 或含 ..",
    "条目「a//b.txt」第 2 段：段为空",
    "条目「a\\b.txt」第 1 段：文件名含 / 或 \\",
  ]);
});

const entries: ZipEntry[] = [
  { path: "manifest.json", bytes: new TextEncoder().encode('{"a":1}\n'), level: 6 },
  { path: "items/b.png", bytes: new Uint8Array([1, 2, 3]), level: 0 },
  { path: "items/a.txt", bytes: new TextEncoder().encode("hello hello hello"), level: 6 },
];

test("the ZIP is sorted by path and its bytes do not depend on insertion order", () => {
  const zip = deterministicZip(entries);
  expect(Buffer.from(deterministicZip([...entries].reverse())).equals(Buffer.from(zip))).toBe(true);
  const unpacked = unzipSync(zip);
  expect(Object.keys(unpacked)).toEqual(["items/a.txt", "items/b.png", "manifest.json"]);
  expect(new TextDecoder().decode(unpacked["items/a.txt"])).toBe("hello hello hello");
});

test("the ZIP's bytes are the same in Asia/Shanghai and UTC (1980-01-01 00:00 local in every zone)", () => {
  process.env.TZ = "Asia/Shanghai";
  const shanghai = deterministicZip(entries);
  process.env.TZ = "UTC";
  const utc = deterministicZip(entries);
  expect(Buffer.from(shanghai).equals(Buffer.from(utc))).toBe(true);
  // DOS time 00:00, DOS date 1980-01-01 in the first local header (offsets 10 and 12).
  const view = new DataView(utc.buffer, utc.byteOffset);
  expect(view.getUint16(10, true)).toBe(0);
  expect(view.getUint16(12, true)).toBe((0 << 9) | (1 << 5) | 1);
});

test("a repeated or integer-like path is a programming error", () => {
  expect(() => deterministicZip([entries[0] as ZipEntry, entries[0] as ZipEntry])).toThrow(/twice/);
  expect(() => deterministicZip([{ path: "12", bytes: new Uint8Array(), level: 0 }])).toThrow(/integer-like/);
});

test("the thread input copies every entry into an exact-length buffer of its own, listed once for transfer", () => {
  // A small Buffer is a slice of Node's shared pool; two entries reference the same bytes.
  const pooled = Buffer.from("tiny");
  expect(pooled.buffer.byteLength).toBeGreaterThan(pooled.byteLength);
  const shared = new Uint8Array([7, 8, 9]);
  const empty = new Uint8Array(0);
  const source: ZipEntry[] = [
    { path: "a.txt", bytes: pooled, level: 6 },
    { path: "b.png", bytes: shared, level: 0 },
    { path: "c.png", bytes: shared, level: 0 },
    { path: "d.txt", bytes: empty, level: 6 },
  ];
  const input = zipTaskInput(source);
  const transfer = ZIP_TASK.transfer?.(input) ?? [];
  expect(transfer.map((b) => b.byteLength)).toEqual([4, 3, 3, 0]);
  expect(new Set(transfer).size).toBe(4);
  for (const b of transfer) expect([pooled.buffer, shared.buffer, empty.buffer]).not.toContain(b);
  // Moving them (as piscina's transferList does) neither throws DataCloneError nor touches the caller's bytes.
  const moved = structuredClone(input, { transfer: [...transfer] });
  expect(transfer.every((b) => b.byteLength === 0)).toBe(true);
  expect(pooled.toString()).toBe("tiny");
  expect([...shared]).toEqual([7, 8, 9]);
  // The thread packs exactly what packing the caller's entries in place gives.
  expect(Buffer.from(packEntries(moved)).equals(Buffer.from(deterministicZip(source)))).toBe(true);
});

test("moving the caller's buffers directly would fail: a shared buffer listed twice is a DataCloneError", () => {
  const shared = new Uint8Array([1, 2]);
  expect(() =>
    structuredClone({ a: shared.buffer, b: shared.buffer }, { transfer: [shared.buffer, shared.buffer] }),
  ).toThrow(expect.objectContaining({ name: "DataCloneError" }));
});
