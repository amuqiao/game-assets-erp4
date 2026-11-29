// Export rules (ADR-0026 §5) without a database: the 512 MB bound on distinct stored files, the canonical manifest,
// the download name and ZIP entry paths checked segment by segment. The deterministic ZIP and its thread task are the
// platform's (`packages/platform/test/unit/zip.test.ts`).
import { expect, test } from "vitest";
import { entryPathProblems } from "../../application/export.ts";
import { canonicalJson, EXPORT_MAX_BYTES, exportBytes, fileBase, manifestOf } from "../../domain/export.ts";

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
