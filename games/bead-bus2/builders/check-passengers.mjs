// 从交付收据反查原件、动画轨道和每个图格。禁止用静态截图混充跑步动画。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { modelAsset } from "@erp4/sdk";
import { decodePng } from "@erp4/sdk/png";
import { validateSkinImage } from "../src/server/skin/content.ts";

const [root, ...selected] = process.argv.slice(2);
if (!root) throw new Error("Expected <root-directory> [style ...]");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const spec = JSON.parse(readFileSync(new URL("./passenger-v1/builder.json", import.meta.url), "utf8"));
const styles = selected.length ? selected : spec.params.style;
assert.equal(new Set(styles).size, styles.length, "Duplicate passenger style");
for (const style of styles) assert.ok(spec.params.style.includes(style), `Unknown passenger style: ${style}`);
const sources = new Set();
for (const style of styles) {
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
  for (const name of ["LArm", "RArm", "LLeg", "RLeg"]) assert.ok(node(name), `Missing continuous limb: ${name}`);
  assert.ok(
    !scene.nodes.some((n) => /(?:Elbow|Knee|UpperArm|Forearm|Thigh|Shin)$/.test(n.name)),
    "Segmented joints remain",
  );
  assert.equal(scene.animations.length, 1, "All joints must play in one clip");
  const clip = scene.animations[0];
  for (const limb of ["LFoot", "RFoot", "LHand", "RHand"]) {
    const track = clip.channels.find(
      (c) => scene.nodes[c.target.node].name === limb && c.target.path === "translation",
    );
    assert.ok(track, limb);
    const sampler = clip.samplers[track.sampler];
    const coords = scene.accessors[sampler.output];
    assert.equal(coords.count, 10);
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
    const frames = op === "RUN" ? 8 : op === "DRIVE" ? 9 : 1;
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
            if (x >= 11 && x <= 35 && y >= 10 && y <= 27)
              assert.ok(data[i] === 255 && data[i + 3] === 255, "Color patch contaminated");
          }
          if (op !== "DRIVE" || y >= 44) silhouette.push(data[i + 3]);
        }
      assert.ok(silhouette.includes(255));
      if (op !== "DRIVE" || f > 0) poses.add(hash(Buffer.from(silhouette)));
    }
    assert.equal(poses.size, op === "PORTRAIT" ? 1 : 8, `${style} duplicate poses`);
    if (op !== "DRIVE") continue;
    assert.deepEqual(validateSkinImage(bytes, { target_slot: "bead.body", frames: 9, frame_width: 48 }), []);
    const visible = (x, y, f = 0) => data[at(x, y, f) + 3] > 0;
    const tone = (x, y, f = 0) => data[at(x, y, f)];
    const span = (f) => Array.from({ length: w }, (_, x) => visible(x, 20, f)).filter(Boolean).length;
    for (let f = 0; f < frames; f++) {
      assert.equal(span(f), span(0), "Head scale changes between poses");
      assert.ok(tone(1, 20, f) < 230 && tone(1, 20, f) > tone(46, 20, f), "Side bevel lighting");
      assert.ok(tone(24, 33, f) > tone(24, 39, f) && tone(24, 39, f) > tone(24, 43, f), "Bottom bevel gradient");
      assert.ok(tone(24, 43, f) >= 155 && tone(24, 43, f) <= 190, "Bottom bevel thickness");
      for (const [x, y] of [
        [1, 20],
        [46, 20],
        [24, 33],
        [24, 39],
        [24, 43],
      ])
        assert.equal(tone(x, y, f), tone(x, y), "Head illumination changes between poses");
    }
    for (const x of [2, 45])
      for (let y = 7; y <= 43; y++) assert.ok(visible(x, y) || visible(x, y - 37), "Gap between packed cells");
    assert.ok(visible(18, 44) && visible(29, 44), "Missing short toe tips");
    for (let y = 44; y < height; y++)
      for (let x = 0; x < w; x++) {
        if (visible(x, y)) assert.ok(y <= 46 && x >= 12 && x <= 35 && Math.abs(x - 23.5) > 1, "Standing body exposed");
      }
    const support = new Set();
    const arms = new Set();
    let foot = 0;
    for (let f = 1; f <= 8; f++) {
      let left = 43,
        right = 43;
      for (let y = 44; y < 59; y++)
        for (let x = 0; x < w; x++) {
          if (data[at(x, y, f) + 3] < 128) continue;
          foot = Math.max(foot, y + 1);
          if (x < 12 || x >= 36) arms.add(Math.sign(x - 24));
          if (x >= 15 && x <= 20) left = y;
          if (x >= 27 && x <= 32) right = y;
        }
      if (Math.abs(left - right) >= 6) support.add(Math.sign(left - right));
    }
    assert.equal(support.size, 2, "Supporting foot must alternate");
    assert.equal(arms.size, 2, "Both arms must swing");
    assert.ok(foot >= 51 && foot <= 53, "Strides must stay compact");
    if (style === "sky") assert.ok(visible(24, 2) && !visible(4, 2) && data[at(24, 8)] < 225);
    if (style === "pixel") assert.ok(visible(8, 2) && !visible(24, 2));
  }
  console.log("PASSENGER PASS", style, glb.length);
}
assert.equal(sources.size, 1, "Mismatched builder snapshots");
