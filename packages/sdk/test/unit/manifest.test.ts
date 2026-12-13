import { createHash } from "node:crypto";
import { describe, expect, test } from "vitest";
import { SLOT_MANIFEST_FORMAT, type SlotManifest, slotManifestDigest } from "../../src/index.ts";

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
