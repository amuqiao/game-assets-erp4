import { createHash } from "node:crypto";
import { describe, expect, test } from "vitest";
import {
  canonicalJson,
  type ExportSnapshot,
  PACK_FORMAT,
  packManifest,
  packManifestFile,
  SLOT_MANIFEST_FORMAT,
  type SlotManifest,
  slotManifestDigest,
} from "../../src/index.ts";

const manifest: SlotManifest = {
  format: SLOT_MANIFEST_FORMAT,
  game_id: "g",
  pack: "default.art",
  slots: [
    { name: "a.b", product_id: "skin_image", spec: { frames: 1, alpha: true, anchors: ["x", "y"] } },
    { name: "a.c", product_id: "skin_image", title: "标题", spec: { alpha: false, frames: 2 } },
  ],
};

describe("slotManifestDigest", () => {
  test("is the SHA-256 of the compact canonical JSON of format, game_id, pack and slots", () => {
    const compact =
      '{"format":"erp4.slot-manifest/1","game_id":"g","pack":"default.art","slots":[' +
      '{"name":"a.b","product_id":"skin_image","spec":{"alpha":true,"anchors":["x","y"],"frames":1}},' +
      '{"name":"a.c","product_id":"skin_image","spec":{"alpha":false,"frames":2},"title":"标题"}]}';
    expect(slotManifestDigest(manifest)).toBe(createHash("sha256").update(compact).digest("hex"));
  });

  test("does not depend on key order, drops undefined members and keeps array order", () => {
    const shuffled: SlotManifest = {
      slots: [
        {
          spec: { anchors: ["x", "y"], frames: 1, alpha: true },
          product_id: "skin_image",
          name: "a.b",
          title: undefined,
        },
        { title: "标题", spec: { frames: 2, alpha: false }, name: "a.c", product_id: "skin_image" },
      ] as SlotManifest["slots"],
      pack: "default.art",
      game_id: "g",
      format: SLOT_MANIFEST_FORMAT,
    };
    expect(slotManifestDigest(shuffled)).toBe(slotManifestDigest(manifest));
    expect(slotManifestDigest({ ...manifest, slots: [...manifest.slots].reverse() })).not.toBe(
      slotManifestDigest(manifest),
    );
  });

  test("members that spell out a default (target = name, part null, variant 1) do not change the digest", () => {
    const spelled: SlotManifest = {
      ...manifest,
      slots: manifest.slots.map((s) => ({ ...s, target: s.name, part: null, variant: 1 })),
    };
    expect(slotManifestDigest(spelled)).toBe(slotManifestDigest(manifest));
  });

  test("a target other than the name, a part or a variant above 1 changes the digest, each on its own", () => {
    const first = manifest.slots[0] as SlotManifest["slots"][number];
    const digests = [{ target: "a" }, { part: "doorL" }, { variant: 2 }].map((extra) =>
      slotManifestDigest({ ...manifest, slots: [{ ...first, ...extra }, ...manifest.slots.slice(1)] }),
    );
    expect(new Set([...digests, slotManifestDigest(manifest)]).size).toBe(4);
  });

  test("any change to a spec changes the digest", () => {
    const first = manifest.slots[0] as SlotManifest["slots"][number];
    const changed = {
      ...manifest,
      slots: [{ ...first, spec: { ...first.spec, frames: 2 } }, ...manifest.slots.slice(1)],
    };
    expect(slotManifestDigest(changed)).not.toBe(slotManifestDigest(manifest));
  });
});

const snapshot = (over: Partial<ExportSnapshot["album"]> = {}): ExportSnapshot => ({
  album: {
    id: "alb",
    game_id: "g",
    name: "default.art",
    revision: 3,
    published_at: "2026-12-13T00:00:00.000Z",
    exporter: "game.skin",
    format: "game.skin",
    manifest: { game_id: "g", pack: "default.art", digest: "d".repeat(64) },
    ...over,
  },
  slots: [],
  sources: {},
});

const file = (slot: string) => ({
  slot,
  path: `${slot}.png`,
  item_id: `i-${slot}`,
  sha256: "0".repeat(64),
  media_type: "image/png",
  size_bytes: 10,
  attributes: { frames: 1 },
});

describe("packManifest", () => {
  test("files are sorted by slot name; delivery is true only for the album's own exporter", () => {
    const pack = packManifest(snapshot(), [file("b"), file("a")]);
    expect(pack.format).toBe(PACK_FORMAT);
    expect(pack.files.map((f) => f.slot)).toEqual(["a", "b"]);
    expect([pack.delivery, pack.exporter, pack.pack, pack.game_id, pack.manifest_digest]).toEqual([
      true,
      "game.skin",
      "default.art",
      "g",
      "d".repeat(64),
    ]);
    const projection = packManifest(snapshot({ format: "zip" }), []);
    expect([projection.delivery, projection.exporter]).toEqual([false, "zip"]);
  });

  test("an album without a manifest binding has null pack, game and digest", () => {
    const pack = packManifest(snapshot({ manifest: null }), []);
    expect([pack.game_id, pack.pack, pack.manifest_digest]).toEqual([null, null, null]);
  });

  test("the file is canonical, indented and ends with a newline; the same input gives the same bytes", () => {
    const a = packManifestFile(snapshot(), [file("a")]);
    const b = packManifestFile(snapshot(), [file("a")]);
    expect(a.name).toBe("pack.json");
    expect(a.media_type).toBe("application/json");
    expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(true);
    const text = new TextDecoder().decode(a.bytes);
    expect(text.endsWith("}\n")).toBe(true);
    expect(JSON.parse(text)).toEqual(packManifest(snapshot(), [file("a")]));
  });
});

test("canonicalJson sorts keys at every level", () => {
  expect(canonicalJson({ b: { d: 1, c: [{ z: 1, y: 2 }] }, a: null })).toBe(
    '{"a":null,"b":{"c":[{"y":2,"z":1}],"d":1}}',
  );
});
