// 在交付前同时检查两款模型、门轴、帧边界与识色区域。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { modelAsset } from "@erp4/sdk";
import { decodePng } from "@erp4/sdk/png";

const [root] = process.argv.slice(2);
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
function verify(style) {
  const read = (file) => readFileSync(join(root, style, file));
  const receipt = JSON.parse(read("receipt.json"));
  assert.equal(receipt.builder_id, "launch_fleet");
  const glb = read("model.glb");
  assert.equal(hash(glb), receipt.model_sha256);
  modelAsset.measure_content(glb);
  const { nodes } = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString());
  const node = (name) => nodes.find((n) => n.name === name);
  assert.equal(node("Shuttle").extras.style, style);
  const [left, right] = ["Left", "Right"].map((side) => {
    const hinge = node(`RearHinge${side}`);
    for (const part of ["Panel", "Glass", "Handle"])
      assert.ok(hinge.children.includes(nodes.indexOf(node(side + part))));
    return hinge;
  });
  assert.ok(left.translation[0] < 0 && left.translation[0] === -right.translation[0]);
  assert.deepEqual(left.translation.slice(1), right.translation.slice(1));
  assert.equal(node("Boarding").translation[0], 0);
  assert.ok(node("Boarding").translation[2] < left.translation[2]);
  assert.ok(left.extras.overshootDegrees > left.extras.swingDegrees && left.extras.swingDegrees > 90);
  for (const key of ["swingDegrees", "overshootDegrees"]) assert.equal(left.extras[key], -right.extras[key]);
  function image(file, w, h) {
    const bytes = read(file);
    assert.equal(hash(bytes), receipt.files[file]);
    const { width, height, data } = decodePng(bytes, { max_dimension: 4096 });
    assert.deepEqual([width, height], [w, h]);
    return data;
  }
  const portrait = image("portrait.png", 512, 384);
  assert.ok(portrait.some((a, i) => i % 4 === 3 && a === 255) && portrait.some((a, i) => i % 4 === 3 && a === 0));
  const drive = image("drive.png", 1296, 792);
  const poses = Array.from({ length: 9 }, (_, frame) => {
    const offset = (x, y, row) => 4 * ((264 * row + y) * 1296 + frame * 144 + x);
    let min = 144,
      max = -1,
      top = 264,
      bottom = -1;
    for (let y = 0; y < 264; y++)
      for (let x = 0; x < 144; x++) {
        if (x >= 53 && x < 91 && y >= 80 && y < 114) {
          const i = offset(x, y, 0);
          assert.ok(drive[i] === drive[i + 1] && drive[i] === drive[i + 2] && drive[i + 3] === 255);
          assert.equal(drive[offset(x, y, 1) + 3], 0);
          assert.ok(drive[offset(x, y, 2) + 3] <= 32);
        }
        if (Math.max(drive[offset(x, y, 0) + 3], drive[offset(x, y, 1) + 3], drive[offset(x, y, 2) + 3]) < 64) continue;
        min = Math.min(x, min);
        max = Math.max(x, max);
        top = Math.min(y, top);
        bottom = y;
      }
    assert.ok(min > 0 && max < 143 && top > 0 && bottom < 263 && top < bottom);
    assert.ok(Math.abs(min + max - 143) <= 2);
    return { top, bottom, width: max - min + 1 };
  });
  assert.ok(poses.slice(1).every((p) => p.top < poses[0].top && p.bottom === poses[0].bottom));
  assert.ok(poses[8].width > poses[7].width && poses[7].width > poses[0].width);
  return receipt;
}
const tour = verify("tour"),
  swift = verify("swift");
assert.equal(tour.source_sha256, swift.source_sha256);
for (const file of ["portrait.png", "drive.png"]) assert.notEqual(tour.files[file], swift.files[file]);
console.log("Fleet checks passed");
