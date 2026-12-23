// 默认款为连体网格。只验本制作包的收据，保留旧款独立的分件验收。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { modelAsset } from "@erp4/sdk";
import { decodePng } from "@erp4/sdk/png";
import { validateSkinImage } from "../src/server/skin/content.ts";

const [dir] = process.argv.slice(2);
if (!dir) throw Error("Expected <output-directory>");
const read = (file) => readFileSync(join(dir, file));
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const spec = JSON.parse(readFileSync(new URL("./passenger-gloss/builder.json", import.meta.url)));
const receipt = JSON.parse(read("receipt.json"));
for (const key of ["game_id", "builder_id", "version"]) assert.equal(receipt[key], spec[key]);
const glb = read("model.glb");
assert.equal(hash(glb), receipt.model_sha256);
modelAsset.measure_content(glb);
const scene = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString());
const shapes = scene.nodes.filter((n) => n.mesh !== undefined);
assert.deepEqual(shapes.map((n) => n.name).sort(), ["Body", "Head"]);
assert.ok(shapes.every((n) => n.skin === 0));
assert.equal(scene.skins[0].joints.length, 16);
assert.equal(scene.animations.length, 1);
for (const sampler of scene.animations[0].samplers) {
  assert.equal(scene.accessors[sampler.input].count, 26, "Expected stand and one closed running cycle");
}
function image(operation) {
  const name = `${operation.toLowerCase()}.png`;
  const bytes = read(name);
  assert.equal(hash(bytes), receipt.files[name]);
  const png = decodePng(bytes, { max_dimension: 2048 });
  assert.deepEqual([png.width, png.height], spec.outputs[operation].size);
  return png;
}
image("PORTRAIT");
image("RUN");
const mask = image("SHINE");
const atlas = image("DRIVE");
const frames = atlas.width / mask.width;
assert.equal(frames, 9);
assert.equal(atlas.height, mask.height);
assert.deepEqual(
  validateSkinImage(read("drive.png"), { target_slot: "bead.body", frames, frame_width: mask.width }),
  [],
);
// 投影后检查头下独立的双手、连贯的躯干和两只鞋。仅检出变动的 alpha 无法防止漏烘双臂。
function visible(frame, x, y) {
  return atlas.data[(y * atlas.width + frame * mask.width + x) * 4 + 3] >= 128;
}
function area(frame, left, right, top, bottom) {
  let count = 0;
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) if (visible(frame, x, y)) count++;
  }
  return count;
}
for (const [left, right] of [
  [1, 11],
  [37, 47],
]) {
  assert.ok(area(0, left, right, 44, 52) >= 12, "Missing standing glove");
}
assert.ok(area(0, 21, 27, 44, 49) >= 16, "Missing standing torso");
assert.ok(area(0, 11, 22, 51, 59) >= 15 && area(0, 26, 37, 51, 59) >= 15, "Missing standing shoes");
assert.ok(!area(0, 23, 25, 53, 59), "Merged soles");
const poses = new Set();
let peak = 0;
for (let f = 0; f < frames; f++) {
  if (f > 0) {
    assert.ok(area(f, 1, 11, 44, 52) + area(f, 37, 47, 44, 52) >= 12, "Missing running glove");
    assert.ok(area(f, 11, 37, 51, 59) >= 12, "Missing running shoe");
  }
  const feet = [];
  for (let y = 0; y < mask.height; y++)
    for (let x = 0; x < mask.width; x++) {
      const shine = mask.data[(y * mask.width + x) * 4 + 3];
      const i = (y * atlas.width + f * mask.width + x) * 4;
      const alpha = atlas.data[i + 3];
      if (y >= 44) feet.push(alpha);
      if (shine) {
        assert.equal(alpha, 255, "Highlight outside head");
        assert.ok(y < 44 && !(x >= 11 && x <= 35 && y >= 10 && y <= 27), "Highlight contaminates palette");
        peak = Math.max(peak, shine);
      }
    }
  poses.add(hash(Buffer.from(feet)));
}
assert.equal(poses.size, frames, "Duplicate silhouettes");
assert.ok(peak > 100 && peak < 200, "Missing or blown highlights");
console.log("PASS: passenger model, standing and running silhouettes, palette, highlight mask and bake receipts");
