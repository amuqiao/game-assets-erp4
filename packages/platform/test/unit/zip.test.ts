// The deterministic ZIP and its thread-pool task (ADR-0026 §5, ADR-0014 §4; shared by the album and item exports): the
// same entries give the same bytes in any order and time zone, and the thread input moves without DataCloneError.
import { unzipSync } from "fflate";
import { afterEach, expect, test } from "vitest";
import { deterministicZip, packZip, ZIP_TASK, type ZipEntry, zipTaskInput } from "../../src/index.ts";

const zone = process.env.TZ;
afterEach(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

test("the task declares its file, export and moved result", () => {
  expect(ZIP_TASK.export).toBe("packZip");
  expect(ZIP_TASK.file.endsWith("/zip/zip.ts")).toBe(true);
  expect(ZIP_TASK.moveResult).toBe(true);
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
  expect(Buffer.from(packZip(moved)).equals(Buffer.from(deterministicZip(source)))).toBe(true);
});

test("moving the caller's buffers directly would fail: a shared buffer listed twice is a DataCloneError", () => {
  const shared = new Uint8Array([1, 2]);
  expect(() =>
    structuredClone({ a: shared.buffer, b: shared.buffer }, { transfer: [shared.buffer, shared.buffer] }),
  ).toThrow(expect.objectContaining({ name: "DataCloneError" }));
});
