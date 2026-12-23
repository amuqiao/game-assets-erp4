// 素材包读取器（ADR-0044 §2、§7、§8）：示例包（正样本与负样本）逐个按 `expect.json` 读，SHA-256 纯实现与 node:crypto 一致，
// 读取器与它的依赖不引 `node:*`，以及读取器各规则的细节。
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import type { ExampleExpectation } from "../../examples/asset-pack/build.ts";
import { ASSET_PACK_FILE_NAME, AssetPackError, readAssetPack, sha256Hex } from "../../src/asset-pack/index.ts";

const root = fileURLToPath(new URL("../../examples/asset-pack/", import.meta.url));

/** 示例目录里的全部文件（路径相对示例目录，不含 expect.json）。 */
function filesOf(dir: string): Record<string, Uint8Array> {
  const files: Record<string, Uint8Array> = {};
  for (const name of readdirSync(join(root, dir)))
    if (name !== "expect.json" && statSync(join(root, dir, name)).isFile())
      files[name] = new Uint8Array(readFileSync(join(root, dir, name)));
  return files;
}
const expectationOf = (dir: string) =>
  JSON.parse(readFileSync(join(root, dir, "expect.json"), "utf8")) as ExampleExpectation;
const examples = ["positive", "negative"].flatMap((group) =>
  readdirSync(join(root, group)).map((name) => `${group}/${name}`),
);

describe("the example packs", () => {
  test.each(examples)("%s reads as its expect.json says", (dir) => {
    const { reader } = expectationOf(dir);
    const files = filesOf(dir);
    if (reader.outcome === "rejected") {
      const options = dir === "negative/projection" ? {} : { extensions: [] };
      let error: unknown;
      try {
        readAssetPack(files, options);
      } catch (e) {
        error = e;
      }
      expect(error, dir).toBeInstanceOf(AssetPackError);
      expect((error as AssetPackError).code).toBe(reader.code);
      return;
    }
    const result = readAssetPack(files);
    expect(result.entries.map((e) => e.key)).toEqual(reader.entries);
    expect(result.skipped).toHaveLength(reader.skipped ?? 0);
    expect(result.rejected).toHaveLength(reader.rejected ?? 0);
    expect(result.warnings.length).toBe((reader.skipped ?? 0) + (reader.rejected ?? 0));
  });

  test("the layered example keeps the composite order apart from the row order", () => {
    const [entry] = readAssetPack(filesOf("positive/layered")).entries;
    if (entry?.kind !== "image") throw new Error("expected an image entry");
    expect(entry.layers?.map((l) => [l.name, l.row, l.blend])).toEqual([
      ["shade", 0, "multiply"],
      ["highlight", 2, "screen"],
      ["detail", 1, "normal"],
    ]);
  });

  test("defaults are filled in: target is the key, no part, variant 1, no group, no extensions", () => {
    const files = filesOf("positive/single-image");
    const index = JSON.parse(new TextDecoder().decode(files[ASSET_PACK_FILE_NAME]));
    for (const entry of index.entries)
      for (const member of ["target", "part", "variant", "group"]) delete entry[member];
    files[ASSET_PACK_FILE_NAME] = new TextEncoder().encode(JSON.stringify(index));
    const [entry] = readAssetPack(files).entries;
    expect([entry?.target, entry?.part, entry?.variant, entry?.group, entry?.extensions]).toEqual([
      "icon.star",
      null,
      1,
      null,
      {},
    ]);
  });

  test("a projection is read only when asked for", () => {
    const files = filesOf("negative/projection");
    expect(() => readAssetPack(files)).toThrow(/NOT_A_DELIVERY/);
    expect(readAssetPack(files, { allowProjection: true }).projection).toBe(true);
  });

  test("a required extension the reader knows is accepted", () => {
    const files = filesOf("negative/unknown-required-extension");
    expect(readAssetPack(files, { extensions: ["acme"] }).entries).toHaveLength(1);
  });

  test("a later minor of major 1 is read; members the reader does not know are ignored", () => {
    const files = filesOf("positive/single-image");
    const index = JSON.parse(new TextDecoder().decode(files[ASSET_PACK_FILE_NAME]));
    index.version = "1.7";
    index.future = { anything: true };
    index.entries[0].future_block = [1, 2];
    index.entries[0].image.future_member = "x";
    files[ASSET_PACK_FILE_NAME] = new TextEncoder().encode(JSON.stringify(index));
    expect(readAssetPack(files).version).toBe("1.7");
  });

  test("every problem of a pack is listed at once", () => {
    const files = filesOf("positive/rotation-sfx");
    const index = JSON.parse(new TextDecoder().decode(files[ASSET_PACK_FILE_NAME]));
    index.entries[0].sha256 = "f".repeat(64);
    index.entries[1].size_bytes += 1;
    index.entries[2].path = "missing.wav";
    files[ASSET_PACK_FILE_NAME] = new TextEncoder().encode(JSON.stringify(index));
    let error: AssetPackError | undefined;
    try {
      readAssetPack(files);
    } catch (e) {
      error = e as AssetPackError;
    }
    expect(error?.problems.map((p) => p.code).sort()).toEqual([
      "FILE_MISSING",
      "FILE_SHA256_MISMATCH",
      "FILE_SIZE_MISMATCH",
    ]);
  });

  test("an injected hash replaces the pure one", () => {
    const files = filesOf("positive/single-image");
    let calls = 0;
    readAssetPack(files, {
      sha256: (bytes) => {
        calls += 1;
        return createHash("sha256").update(bytes).digest("hex");
      },
    });
    expect(calls).toBe(1);
  });

  test("a map of files works as well as a record, and a missing index or foreign format is refused", () => {
    const files = new Map(Object.entries(filesOf("positive/single-image")));
    expect(readAssetPack(files).entries).toHaveLength(1);
    expect(() => readAssetPack(new Map())).toThrow(/INDEX_MISSING/);
    expect(() =>
      readAssetPack({ [ASSET_PACK_FILE_NAME]: new TextEncoder().encode('{"format":"erp4.pack/1"}') }),
    ).toThrow(/NOT_AN_ASSET_PACK/);
    expect(() => readAssetPack({ [ASSET_PACK_FILE_NAME]: new TextEncoder().encode("not json") })).toThrow(
      /INDEX_UNREADABLE/,
    );
  });
});

describe("sha256Hex", () => {
  test("agrees with node:crypto on the padding edges and on random content", () => {
    const sizes = [0, 1, 3, 55, 56, 57, 63, 64, 65, 119, 120, 128, 1000, 70_000];
    for (const size of sizes) {
      const bytes = new Uint8Array(size).map((_, i) => (i * 31 + size) & 0xff);
      expect(sha256Hex(bytes), `${size} bytes`).toBe(createHash("sha256").update(bytes).digest("hex"));
    }
    expect(sha256Hex(new TextEncoder().encode("abc"))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});

describe("the reader runs in any runtime", () => {
  test("neither it nor what it imports uses a node: module", () => {
    const dir = fileURLToPath(new URL("../../src/asset-pack/", import.meta.url));
    const sources = [...readdirSync(dir), "../canonical-json.ts"].map((name) => readFileSync(join(dir, name), "utf8"));
    for (const source of sources) expect(source).not.toMatch(/from "node:|require\("node:|from "fflate|from "fast-png/);
  });
});

test("contract packs expose exact selections and reject orphaned, duplicated or mismatched bindings", () => {
  const files = filesOf("positive/single-image");
  const index = JSON.parse(new TextDecoder().decode(files[ASSET_PACK_FILE_NAME]));
  const { key, item_id } = index.entries[0];
  const output = { role: "main", key, item_id };
  const selection = { position: "cover", product_id: "picture", item_id, outputs: [output] };
  const contract = { id: "simple", version: 2, digest: "a".repeat(64) };
  const read = (fields: object) =>
    readAssetPack({
      ...files,
      [ASSET_PACK_FILE_NAME]: new TextEncoder().encode(JSON.stringify({ ...index, ...fields })),
    });
  const valid = { asset_contract: contract, selections: [selection] };
  expect(read(valid)).toMatchObject(valid);
  expect(() => read({ asset_contract: contract })).toThrow(/SELECTION/);
  expect(() => read({ selections: [selection] })).toThrow(/SELECTION/);
  for (const selections of [
    [selection, selection],
    [{ ...selection, outputs: [output, output] }],
    [{ ...selection, outputs: [{ ...output, item_id: "other" }] }],
    [{ ...selection, outputs: [{ ...output, key: "missing" }] }],
  ])
    expect(() => read({ asset_contract: contract, selections })).toThrow(/SELECTION/);
});
