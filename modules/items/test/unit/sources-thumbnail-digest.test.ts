// Sources against declared roles, the thumbnail tie-break and rule digests.
import { parse } from "content-disposition";
import { describe, expect, test } from "vitest";
import { canonicalJson, digestOf } from "../../domain/digest.ts";
import { contentDisposition, downloadName } from "../../domain/file-name.ts";
import { checkSources, type FoundSource } from "../../domain/sources.ts";
import { type ImageCandidate, pickThumbnail } from "../../domain/thumbnail.ts";
import { deck } from "../fixtures/specs.ts";

const found = new Map<string, FoundSource>([
  ["c1", { product_id: "card" }],
  ["c2", { product_id: "card" }],
  ["d1", { product_id: "deck" }],
]);
const codes = (links: Parameters<typeof checkSources>[1]) =>
  checkSources(deck, links, found).issues.map((i) => [i.path.join("/"), i.code]);

describe("checkSources", () => {
  test("a single role at position 0, a many-role at 0..n-1", () => {
    const checked = checkSources(
      deck,
      [
        { role: "lead", position: null, item_id: "c1" },
        { role: "extra", position: 1, item_id: "c1" },
        { role: "extra", position: 0, item_id: "c2" },
      ],
      found,
    );
    expect(checked.issues).toEqual([]);
    expect(checked.links).toEqual([
      { role: "lead", position: 0, source_item_id: "c1" },
      { role: "extra", position: 1, source_item_id: "c1" },
      { role: "extra", position: 0, source_item_id: "c2" },
    ]);
  });

  test("roles, positions, counts, required roles and the source items are checked", () => {
    expect(codes([])).toEqual([["", "REQUIRED"]]);
    expect(
      codes([
        { role: "lead", position: 0, item_id: "c1" },
        { role: "hero", position: null, item_id: "c1" },
        { role: "extra", position: null, item_id: "c1" },
      ]),
    ).toEqual([
      ["0/position", "NOT_ALLOWED"],
      ["1/role", "NOT_ALLOWED"],
      ["2/position", "REQUIRED"],
      ["", "REQUIRED"],
    ]);
    expect(
      codes([
        { role: "lead", position: null, item_id: "nope" },
        { role: "extra", position: 0, item_id: "d1" },
        { role: "extra", position: 0, item_id: "c2" },
        { role: "extra", position: 2, item_id: "c2" },
      ]),
    ).toEqual([
      ["0/item_id", "REF_NOT_FOUND"],
      ["1/item_id", "REF_PRODUCT_MISMATCH"],
      ["2/position", "DUPLICATE"],
      ["", "NOT_ALLOWED"],
    ]);
    expect(
      codes([
        { role: "lead", position: null, item_id: "c1" },
        ...[0, 1, 2, 3].map((position) => ({ role: "extra", position, item_id: "c2" })),
      ]),
    ).toEqual([["", "OUT_OF_RANGE"]]);
  });
});

describe("pickThumbnail", () => {
  const hop = (role_index: number, position = 0, role = `r${role_index}`) => ({ role_index, role, position });
  const candidate = (item_id: string, ...hops: ReturnType<typeof hop>[]): ImageCandidate => ({ item_id, hops });

  test("the item itself, else the nearest level", () => {
    expect(pickThumbnail([candidate("far", hop(0), hop(0)), candidate("self")])).toBe("self");
    expect(pickThumbnail([candidate("far", hop(0), hop(0)), candidate("near", hop(1))])).toBe("near");
    expect(pickThumbnail([])).toBeNull();
  });

  test("same level: role declaration order, then position, hop by hop from the item", () => {
    expect(pickThumbnail([candidate("second-role", hop(1)), candidate("first-role", hop(0, 5))])).toBe("first-role");
    expect(pickThumbnail([candidate("pos2", hop(0, 2)), candidate("pos1", hop(0, 1))])).toBe("pos1");
    expect(pickThumbnail([candidate("via-second", hop(1), hop(0)), candidate("via-first", hop(0), hop(3, 9))])).toBe(
      "via-first",
    );
    // A role the code no longer declares sorts after declared ones.
    expect(pickThumbnail([candidate("gone", hop(-1, 0, "old")), candidate("kept", hop(4))])).toBe("kept");
  });

  test("the choice does not depend on the order candidates arrive in", () => {
    const all = [candidate("a", hop(0, 1)), candidate("b", hop(0, 0)), candidate("c", hop(1, 0))];
    expect(pickThumbnail(all)).toBe("b");
    expect(pickThumbnail([...all].reverse())).toBe("b");
  });
});

describe("digests", () => {
  test("canonical JSON sorts keys at every level and keeps array order", () => {
    expect(canonicalJson({ b: 1, a: [{ d: 2, c: 1 }], u: undefined })).toBe('{"a":[{"c":1,"d":2}],"b":1}');
    expect(digestOf({ a: 1, b: [1, 2] })).toBe(digestOf({ b: [1, 2], a: 1 }));
    expect(digestOf({ b: [2, 1] })).not.toBe(digestOf({ b: [1, 2] }));
    expect(digestOf({ source: "NONE", grades: [] })).not.toBe(digestOf({ source: "CODE", grades: [] }));
  });
});

describe("download names", () => {
  test("件-<名称>-<短码>.<扩展名>, unsafe characters replaced", () => {
    const id = "0193a000-0000-7000-8000-00000abc1234";
    expect(downloadName("火龙/卡:1", id, "image/png", "content")).toBe("件-火龙_卡_1-bc1234.png");
    expect(downloadName("便签", id, "application/vnd.erp4.report+json", "report")).toBe("件-便签-报告-bc1234.json");
    expect(downloadName("小巴", id, "model/gltf-binary", "content")).toBe("件-小巴-bc1234.glb");
    expect(contentDisposition("件-小巴-bc1234.glb", id, "model/gltf-binary")).toContain("filename=item-bc1234.glb");
    expect(downloadName("x", id, "application/x-unknown", "content")).toBe("件-x-bc1234.bin");
    const header = parse(contentDisposition("件-a(1)'b-bc1234.txt", id, "text/plain"));
    expect(header.type).toBe("inline");
    // The UTF-8 name round-trips (RFC 8187, including ' ( ) that encodeURIComponent leaves bare); the fallback is ASCII.
    expect(header.parameters.filename).toBe("件-a(1)'b-bc1234.txt");
    expect(header.parameters["filename*"]).toBe("UTF-8''%E4%BB%B6-a%281%29%27b-bc1234.txt");
    expect(contentDisposition("件-a-bc1234.txt", id, "text/plain")).toMatch(/; filename=item-bc1234\.txt;/);
  });
});
