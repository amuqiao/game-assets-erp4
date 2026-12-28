import { zipSync } from "fflate";
import { expect, test } from "vitest";
import { readPngArchive } from "../../src/png/index.ts";

const data = new Uint8Array([1, 2, 3]);
const read = (bytes: Uint8Array) => readPngArchive(bytes, { maxFiles: 2, maxBytes: 512 });
test("flat PNG archives preserve order, Unicode and bytes", () => {
  for (const level of [0, 6] as const) {
    const zip = zipSync({ "月.png": data, "b.png": data }, { level });
    expect(read(zip).map(({ name, bytes }) => [name, ...bytes])).toEqual([
      ["月.png", 1, 2, 3],
      ["b.png", 1, 2, 3],
    ]);
  }
});
test("bad paths, duplicate names, extra entries and excessive expansion are rejected", () => {
  for (const name of ["../x.png", "folder/x.png", "x\\y.png", "meta.json", "X.png", "__proto__"]) {
    expect(() => read(zipSync({ "x.png": data, [name]: data }))).toThrow();
  }
  expect(() => read(zipSync({}))).toThrow();
  expect(() => read(data)).toThrow();
  expect(() => read(zipSync({ "a.png": data, "b.png": data, "c.png": data }))).toThrow();
  expect(() => read(zipSync({ "a.png": new Uint8Array(513) }))).toThrow();
  const corrupt = zipSync({ "a.png": data }, { level: 0 });
  corrupt[35] = 8;
  expect(() => read(corrupt)).toThrow(/a.png/);
});
