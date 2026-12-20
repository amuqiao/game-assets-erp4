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
  // 网格白名单同时排除头饰、五官、手球、鞋与分段关节。
  const limbs = ["LArm", "RArm", "LLeg", "RLeg"];
  const meshNames = ["HeadShape", "Torso", ...limbs];
  assert.deepEqual(
    scene.nodes.map((n) => n.name).sort(),
    ["Passenger", "Head", ...meshNames].sort(),
    "Unexpected passenger parts",
  );
  assert.deepEqual(
    scene.nodes
      .filter((n) => n.mesh !== undefined)
      .map((n) => n.name)
      .sort(),
    meshNames.sort(),
  );
  assert.deepEqual(
    node("Head").children,
    [scene.nodes.indexOf(node("HeadShape"))],
    "Head must contain only the plain block",
  );
  for (const name of ["Head", "Torso", ...limbs])
    assert.ok(node("Passenger").children.includes(scene.nodes.indexOf(node(name))), `${name} must belong to Passenger`);
  for (const [name, frame] of Object.entries({ stand: 1, run_first: 2, run_last: 9, run_loop: 10 }))
    assert.equal(node("Passenger").extras[`pose_${name}`], frame, `Unexpected ${name} frame`);
  assert.equal(scene.animations.length, 1, "All limbs must play in one clip");
  const clip = scene.animations[0];
  const samples = (index, type, count) => {
    const accessor = scene.accessors[index];
    assert.equal(accessor.count, 10, "Expected stand, eight run phases and loop seam");
    assert.equal(accessor.type, type);
    assert.equal(accessor.componentType, 5126);
    const view = scene.bufferViews[accessor.bufferView];
    return Array.from({ length: 10 }, (_, frame) =>
      Array.from({ length: count }, (_, axis) => {
        const value = glb.readFloatLE(
          28 +
            glb.readUInt32LE(12) +
            (view.byteOffset ?? 0) +
            (accessor.byteOffset ?? 0) +
            frame * (view.byteStride ?? count * 4) +
            axis * 4,
        );
        assert.ok(Number.isFinite(value), "Non-finite animation sample");
        return value;
      }),
    );
  };
  let timeline;
  for (const limb of limbs) {
    const moving = new Set();
    for (const [path, type, count] of [
      ["translation", "VEC3", 3],
      ["rotation", "VEC4", 4],
    ]) {
      const tracks = clip.channels.filter((c) => scene.nodes[c.target.node].name === limb && c.target.path === path);
      assert.equal(tracks.length, 1, `Missing or duplicate ${limb} ${path} track`);
      const sampler = clip.samplers[tracks[0].sampler];
      assert.equal(sampler.interpolation ?? "LINEAR", "LINEAR", `${limb} must use continuous interpolation`);
      const times = samples(sampler.input, "SCALAR", 1).flat();
      for (let i = 1; i < times.length; i++) {
        assert.ok(times[i] > times[i - 1], "Animation times must increase");
        assert.ok(Math.abs(times[i] - times[i - 1] - (times[1] - times[0])) < 0.0001, "Uneven animation sampling");
      }
      if (timeline) assert.deepEqual(times, timeline, "Limbs must share the same timeline");
      timeline = times;
      const values = samples(sampler.output, type, count);
      // 四元数 q 与 -q 表示同一姿态，闭环按旋转等价比较。
      const sign = path === "rotation" && values[1].reduce((dot, v, i) => dot + v * values[9][i], 0) < 0 ? -1 : 1;
      for (let axis = 0; axis < count; axis++)
        assert.ok(Math.abs(values[1][axis] - sign * values[9][axis]) < 0.0001, `${limb} ${path} run seam`);
      const phases = new Set(values.slice(1, 9).map((v) => v.map((axis) => axis.toFixed(4)).join()));
      if (phases.size >= 5) moving.add(path);
    }
    assert.ok(moving.has("rotation"), `${limb} frozen or not swinging`);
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
  }
  console.log("PASSENGER PASS", style, glb.length);
}
assert.equal(sources.size, 1, "Mismatched builder snapshots");
