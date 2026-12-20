// 从交付收据反查原件、动画轨道和每个图格。禁止用静态截图混充跑步动画。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { modelAsset } from "@erp4/sdk";
import { decodePng } from "@erp4/sdk/png";
import { validateSkinImage } from "../src/server/skin/content.ts";

const [root] = process.argv.slice(2);
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const spec = JSON.parse(readFileSync(new URL("./passenger-v1/builder.json", import.meta.url), "utf8"));
const sources = new Set();
for (const style of spec.params.style) {
  const read = (file) => readFileSync(join(root, style, file));
  const receipt = JSON.parse(read("receipt.json"));
  assert.equal(receipt.builder_id, spec.builder_id);
  assert.equal(receipt.game_id, spec.game_id);
  assert.equal(receipt.version, spec.version);
  assert.match(receipt.source_sha256, /^[a-f0-9]{64}$/);
  sources.add(receipt.source_sha256);
  const glb = read("model.glb");
  assert.equal(hash(glb), receipt.model_sha256);
  modelAsset.measure_content(glb);
  const scene = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString());
  const node = (name) => scene.nodes.find((n) => n.name === name);
  assert.equal(node("Passenger").extras.style, style);
  assert.ok(node("HeadShape") && node("Torso") && node("Smile"));
  assert.equal(scene.nodes.filter((n) => n.name.startsWith("Eye")).length, 2);
  assert.equal(scene.animations.length, 1, "All joints must play in one clip");
  const clip = scene.animations[0];
  for (const limb of ["LFoot", "RFoot", "LHand", "RHand", "LKnee", "RKnee", "LElbow", "RElbow"]) {
    const track = clip.channels.find(
      (c) => scene.nodes[c.target.node].name === limb && c.target.path === "translation",
    );
    assert.ok(track, limb);
    const sampler = clip.samplers[track.sampler];
    const coords = scene.accessors[sampler.output];
    assert.equal(coords.count, 11);
    assert.equal(coords.type, "VEC3");
    assert.equal(coords.componentType, 5126);
    const view = scene.bufferViews[coords.bufferView];
    const pos = (frame, i) =>
      glb.readFloatLE(
        28 +
          glb.readUInt32LE(12) +
          (view.byteOffset ?? 0) +
          (coords.byteOffset ?? 0) +
          (frame - 1) * (view.byteStride ?? 12) +
          4 * i,
      );
    for (let i = 0; i < 3; i++) assert.ok(Math.abs(pos(2, i) - pos(10, i)) < 0.0001, `${limb} run seam`);
    assert.ok(
      new Set(Array.from({ length: 8 }, (_, i) => [0, 1, 2].map((axis) => pos(i + 2, axis).toFixed(4)).join())).size >=
        5,
      `${limb} frozen`,
    );
  }
  for (const [op, { size }] of Object.entries(spec.outputs)) {
    const file = `${op.toLowerCase()}.png`;
    const bytes = read(file);
    assert.equal(hash(bytes), receipt.files[file]);
    const { width, height, data } = decodePng(bytes, { max_dimension: 2048 });
    assert.deepEqual([width, height], size);
    const frames = op === "RUN" ? 8 : op === "DRIVE" ? 10 : 1;
    const w = width / frames;
    const at = (x, y, f = 0) => 4 * (y * width + f * w + x);
    const poses = new Set();
    for (let f = 0; f < frames; f++) {
      const silhouette = [];
      for (let y = 0; y < height; y++)
        for (let x = 0; x < w; x++) {
          const i = at(x, y, f);
          if (x === 0 || y === 0 || x === w - 1 || y === height - 1)
            assert.equal(data[i + 3], 0, `${style} ${file} touches edge`);
          if (op === "DRIVE") {
            assert.equal(data[i], data[i + 1]);
            assert.equal(data[i], data[i + 2]);
            if (x >= 14 && x <= 32 && y >= 11 && y <= 24)
              assert.ok(data[i] === 255 && data[i + 3] === 255, "Color patch contaminated");
          }
          if (op !== "DRIVE" || y >= 44) silhouette.push(data[i + 3]);
        }
      assert.ok(silhouette.includes(255));
      if (op !== "DRIVE" || (f > 0 && f < 9)) poses.add(hash(Buffer.from(silhouette)));
    }
    assert.equal(poses.size, op === "PORTRAIT" ? 1 : 8, `${style} duplicate poses`);
    if (op !== "DRIVE") continue;
    assert.deepEqual(validateSkinImage(bytes, { target_slot: "bead.body", frames: 10, frame_width: 48 }), []);
    const visible = (x, y, f = 0) => data[at(x, y, f) + 3] > 0;
    for (const x of [2, 45]) for (let y = 7; y <= 43; y++) assert.ok(visible(x, y), "Gap between cells");
    assert.ok(visible(7, 46) && visible(40, 46), "Missing hands");
    assert.ok(visible(18, 54) && visible(29, 54) && !visible(24, 54), "Feet must be separated");
    assert.ok(!visible(18, 54, 9) && !visible(29, 54, 9), "Feet must tuck when boarding");
    if (style === "sky") assert.ok(visible(24, 2) && !visible(4, 2) && data[at(24, 8)] < 225);
    if (style === "pixel") assert.ok(visible(8, 2) && !visible(24, 2));
  }
  console.log("PASSENGER PASS", style, glb.length);
}
assert.equal(sources.size, 1, "Mismatched builder snapshots");
