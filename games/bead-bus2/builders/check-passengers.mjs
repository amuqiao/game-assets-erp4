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
  // 网格白名单排除五官和头饰；拳套、跑鞋必须随同一套骨架蒙皮。
  const limbs = ["LArm", "RArm", "LLeg", "RLeg"];
  const meshNames = ["HeadShape", "Torso", ...limbs, "LGlove", "RGlove", "LShoe", "RShoe"];
  assert.deepEqual(
    scene.nodes
      .filter((n) => n.mesh !== undefined)
      .map((n) => n.name)
      .sort(),
    meshNames.sort(),
    "Unexpected passenger meshes",
  );
  assert.ok(scene.skins?.length, "Missing passenger skin");
  const parent = new Map();
  scene.nodes.forEach((n, index) => {
    for (const child of n.children ?? []) {
      assert.ok(!parent.has(child), "Node has multiple parents");
      parent.set(child, index);
    }
  });
  const indexOf = (name) => {
    const indices = scene.nodes.flatMap((n, i) => (n.name === name ? [i] : []));
    assert.equal(indices.length, 1, `Missing or duplicate node: ${name}`);
    return indices[0];
  };
  const chains = [["Root", "Hips", "Spine", "Head"]];
  for (const side of ["L", "R"]) {
    chains.push(["Spine", `${side}UpperArm`, `${side}Forearm`, `${side}Hand`]);
    chains.push(["Hips", `${side}Thigh`, `${side}Shin`, `${side}Foot`]);
  }
  const boneNames = [...new Set(chains.flat())];
  for (const chain of chains)
    for (let i = 1; i < chain.length; i++)
      assert.equal(parent.get(indexOf(chain[i])), indexOf(chain[i - 1]), `Broken bone chain: ${chain[i]}`);
  for (const [name, frame] of Object.entries({ stand: 1, run_first: 2, run_last: 9, run_loop: 10 }))
    assert.equal(node("Passenger").extras[`pose_${name}`], frame, `Unexpected ${name} frame`);
  const samples = (index, type) => {
    const accessor = scene.accessors[index];
    assert.equal(accessor.type, type);
    assert.ok(!accessor.sparse, "Unexpected sparse passenger accessor");
    const count = { SCALAR: 1, VEC3: 3, VEC4: 4, MAT4: 16 }[type];
    const format = { 5121: [1, "readUInt8", 255], 5123: [2, "readUInt16LE", 65535], 5126: [4, "readFloatLE", 1] }[
      accessor.componentType
    ];
    assert.ok(format, "Unsupported passenger accessor component type");
    const [bytes, read, divisor] = format;
    const view = scene.bufferViews[accessor.bufferView];
    return Array.from({ length: accessor.count }, (_, frame) =>
      Array.from({ length: count }, (_, axis) => {
        const value = glb[read](
          28 +
            glb.readUInt32LE(12) +
            (view.byteOffset ?? 0) +
            (accessor.byteOffset ?? 0) +
            frame * (view.byteStride ?? count * bytes) +
            axis * bytes,
        );
        assert.ok(Number.isFinite(value), "Non-finite passenger sample");
        return accessor.normalized ? value / divisor : value;
      }),
    );
  };
  const limbBones = {
    LArm: ["LUpperArm", "LForearm"],
    RArm: ["RUpperArm", "RForearm"],
    LLeg: ["LThigh", "LShin"],
    RLeg: ["RThigh", "RShin"],
  };
  const attachments = { HeadShape: "Head", LGlove: "LHand", RGlove: "RHand", LShoe: "LFoot", RShoe: "RFoot" };
  for (const name of meshNames) {
    const skin = scene.skins[node(name).skin];
    assert.ok(skin, `${name} is not skinned`);
    assert.deepEqual(
      skin.joints.map((i) => scene.nodes[i].name).sort(),
      [...boneNames].sort(),
      "Unexpected passenger skeleton",
    );
    assert.equal(samples(skin.inverseBindMatrices, "MAT4").length, skin.joints.length, "Missing bind matrices");
    const expected = limbBones[name]?.map((bone) => skin.joints.indexOf(indexOf(bone)));
    const follow = attachments[name] && skin.joints.indexOf(indexOf(attachments[name]));
    const influenced = new Set();
    let blended = false;
    for (const primitive of scene.meshes[node(name).mesh].primitives) {
      const joints = samples(primitive.attributes.JOINTS_0, "VEC4");
      const weights = samples(primitive.attributes.WEIGHTS_0, "VEC4");
      const count = scene.accessors[primitive.attributes.POSITION].count;
      assert.equal(joints.length, count);
      assert.equal(weights.length, count);
      for (let i = 0; i < count; i++) {
        assert.ok(Math.abs(weights[i].reduce((sum, v) => sum + v, 0) - 1) < 0.0001, `${name} unnormalized weights`);
        const weightOf = (joint) =>
          weights[i].reduce((sum, weight, slot) => sum + (joints[i][slot] === joint ? weight : 0), 0);
        for (let j = 0; j < 4; j++) {
          assert.ok(
            Number.isInteger(joints[i][j]) && joints[i][j] >= 0 && joints[i][j] < skin.joints.length,
            `${name} invalid joint index`,
          );
          assert.ok(weights[i][j] >= 0 && weights[i][j] <= 1, `${name} invalid weight`);
          if (weights[i][j] > 0.5) influenced.add(joints[i][j]);
        }
        if (expected?.every((joint) => weightOf(joint) > 0.01)) blended = true;
        if (follow !== undefined)
          assert.ok(Math.abs(weightOf(follow) - 1) < 0.0001, `${name} must follow ${attachments[name]}`);
      }
    }
    if (expected)
      assert.ok(
        blended && expected.every((joint) => influenced.has(joint)),
        `${name} missing articulated skin weights`,
      );
  }
  assert.equal(scene.animations.length, 1, "All bones must play in one clip");
  const clip = scene.animations[0];
  const moving = new Set();
  let timeline;
  const tracks = new Set();
  for (const channel of clip.channels) {
    const name = scene.nodes[channel.target.node].name;
    const track = `${channel.target.node}/${channel.target.path}`;
    assert.ok(!tracks.has(track), `Duplicate animation track: ${track}`);
    tracks.add(track);
    const sampler = clip.samplers[channel.sampler];
    assert.equal(sampler.interpolation ?? "LINEAR", "LINEAR", `${name} must use continuous interpolation`);
    const times = samples(sampler.input, "SCALAR").flat();
    assert.equal(times.length, 10, "Expected stand, eight run phases and loop seam");
    for (let i = 1; i < times.length; i++) {
      assert.ok(times[i] > times[i - 1], "Animation times must increase");
      assert.ok(Math.abs(times[i] - times[i - 1] - (times[1] - times[0])) < 0.0001, "Uneven animation sampling");
    }
    if (timeline) assert.deepEqual(times, timeline, "Bones must share the same timeline");
    timeline = times;
    const rotation = channel.target.path === "rotation";
    assert.ok(rotation || ["translation", "scale"].includes(channel.target.path), "Unexpected animation path");
    const values = samples(sampler.output, rotation ? "VEC4" : "VEC3");
    assert.equal(values.length, times.length);
    const sign = rotation && values[1].reduce((dot, v, i) => dot + v * values[9][i], 0) < 0 ? -1 : 1;
    for (let axis = 0; axis < values[1].length; axis++)
      assert.ok(Math.abs(values[1][axis] - sign * values[9][axis]) < 0.0001, `${name} ${channel.target.path} run seam`);
    if (rotation) {
      for (const q of values)
        assert.ok(Math.abs(q.reduce((sum, v) => sum + v * v, 0) - 1) < 0.0001, `${name} invalid quaternion`);
      // 子骨本地旋转改变，才是相对父骨弯曲；整条刚体摆动不能满足肘膝要求。
      const phases = new Set(
        values.slice(1, 9).map((v) => {
          const sign = v[3] < 0 ? -1 : 1;
          return v.map((axis) => (sign * axis).toFixed(4)).join();
        }),
      );
      if (phases.size >= 5) moving.add(name);
    }
  }
  for (const bones of Object.values(limbBones))
    for (const bone of bones) assert.ok(moving.has(bone), `${bone} frozen or not bending`);
  for (const bone of boneNames)
    for (const path of ["translation", "rotation", "scale"])
      assert.ok(tracks.has(`${indexOf(bone)}/${path}`), `Missing ${path} track for ${bone}`);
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
