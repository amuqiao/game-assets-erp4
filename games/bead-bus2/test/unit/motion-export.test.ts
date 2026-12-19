import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { type ExportSnapshot, slotManifestDigest } from "@erp4/sdk";
import { expect, test } from "vitest";
import { departureManifest, exportMotion, manifestForMotion } from "../../src/server/motion/export.ts";
import { defaultMotion, motionConfig } from "../../src/shared/motion/config.ts";
import { type MotionTemplate, motionTemplates } from "../../src/shared/motion/manifest.ts";

const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const content = new TextEncoder().encode(JSON.stringify(defaultMotion, null, 2));
const item = {
  item_id: "item",
  product: "procedural_motion",
  title: "猫",
  attributes: {},
  grade: "",
  recommended: false,
  content,
  media_type: "application/json",
  sha256: hash(content),
  media: { sample_frames: null },
  sources: [],
};
const cell = { cell_id: "cell", item };
const slot = {
  slot_id: "slot",
  name: "departure",
  target: "departure",
  part: null,
  variant: 1,
  spec: departureManifest.slots[0].spec,
  state: "ACTIVE" as const,
  title: null,
  cells: [cell],
};
const manifest = { game_id: "bead-bus2", pack: "home.motion", digest: slotManifestDigest(departureManifest) };
const album = {
  id: "id",
  game_id: "bead-bus2",
  name: "home.motion",
  revision: 3,
  published_at: "2026-12-20T00:00:00.000Z",
  exporter: "bead-bus2.motion",
  format: "bead-bus2.motion",
  manifest,
};
const snapshot: ExportSnapshot = { album, slots: [slot], sources: {} };
test("template is byte-locked and a formal single-slot snapshot exports only config", () => {
  expect(hash(readFileSync(new URL("../../src/shared/motion/cat-v1.ts", import.meta.url)))).toBe(
    defaultMotion.source_sha256,
  );
  expect(exportMotion(snapshot)).toMatchObject({ files: [{ name: "departure.json", media_type: "application/json" }] });
});
test("refuse projections, wrong bindings, stale slots, incompatible or damaged items", () => {
  const reject = (change: Partial<ExportSnapshot>) =>
    expect(exportMotion({ ...snapshot, ...change })).toMatchObject({ problems: [{ code: "MOTION_DELIVERY_INVALID" }] });
  for (const change of [
    { game_id: "other" },
    { exporter: "zip" },
    { format: "zip" },
    { manifest: null },
    { manifest: { ...manifest, digest: "unknown" } },
    { manifest: { ...manifest, pack: "wrong" } },
  ])
    reject({ album: { ...album, ...change } });
  reject({ slots: [slot, slot] });
  for (const change of [
    { state: "STALE" as const },
    { target: "another" },
    { spec: { ...slot.spec, source_sha256: "0".repeat(64) } },
    { cells: [] },
    { cells: [cell, cell] },
  ])
    reject({ slots: [{ ...slot, ...change }] });
  for (const change of [{ sha256: "0".repeat(64) }, { product: "level" }, { content: new Uint8Array() }])
    reject({ slots: [{ ...slot, cells: [{ ...cell, item: { ...item, ...change } }] }] });
});

test.each(Object.keys(motionTemplates) as MotionTemplate[])(
  "exports only %s with the matching source, slot and manifest",
  (name) => {
    const template = motionTemplates[name];
    const config = motionConfig(name);
    expect(hash(readFileSync(new URL(`../../src/shared/motion/${template.file}`, import.meta.url)))).toBe(
      config.source_sha256,
    );
    const declaration = manifestForMotion(config);
    const original = new TextEncoder().encode(JSON.stringify(config));
    const chosen = { ...item, content: original, sha256: hash(original) };
    const selected = { ...slot, spec: declaration.slots[0].spec, cells: [{ ...cell, item: chosen }] };
    const delivery = {
      ...snapshot,
      album: { ...album, manifest: { ...manifest, digest: slotManifestDigest(declaration) } },
      slots: [selected],
    };
    expect(exportMotion(delivery)).toMatchObject({ files: [{ name: "departure.json" }] });
    if (name !== "cat_pixel") {
      expect(exportMotion({ ...delivery, album })).toHaveProperty("problems");
      expect(exportMotion({ ...delivery, slots: [{ ...selected, spec: slot.spec }] })).toHaveProperty("problems");
    }
  },
);

test.each(Object.keys(motionTemplates) as MotionTemplate[])(
  "tuned %s requires its own v2 slot and manifest",
  (name) => {
    const config = motionConfig(name, "#ff9933", { stroke: 95, speed: 110, amplitude: 120 });
    const versioned = manifestForMotion(config);
    const original = new TextEncoder().encode(JSON.stringify(config));
    const cells = [{ ...cell, item: { ...item, content: original, sha256: hash(original) } }];
    const slots = [{ ...slot, spec: versioned.slots[0].spec, cells }];
    const delivery = {
      ...snapshot,
      slots,
      album: { ...album, manifest: { ...manifest, digest: slotManifestDigest(versioned) } },
    };
    expect(exportMotion(delivery)).toMatchObject({ files: [{ name: "departure.json" }] });
    const v1 = manifestForMotion(motionConfig(name));
    expect(exportMotion({ ...delivery, slots: [{ ...slot, spec: v1.slots[0].spec, cells }] })).toHaveProperty(
      "problems",
    );
    expect(
      exportMotion({ ...delivery, album: { ...album, manifest: { ...manifest, digest: slotManifestDigest(v1) } } }),
    ).toHaveProperty("problems");
  },
);
