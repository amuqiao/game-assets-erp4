// 对封存建模器的真实 GLB 和两份透明分镜做离线验收。无需连接服务。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { modelAsset } from "@erp4/sdk";
import { decodePng } from "@erp4/sdk/png";

const [model, dir] = process.argv.slice(2);
const receipt = JSON.parse(readFileSync(join(dir, "receipt.json")));
const hash = (b) => createHash("sha256").update(b).digest("hex");
const binary = readFileSync(model);
modelAsset.measure_content(binary);
assert.equal(hash(binary), receipt.model_sha256);
assert.equal(receipt.builder_id, "travel_coach");
const { nodes } = JSON.parse(binary.subarray(20, 20 + binary.readUInt32LE(12)).toString());
function node(name) {
  const matches = nodes.filter((n) => n.name === name);
  assert.equal(matches.length, 1, name);
  return matches[0];
}
const [left, right] = ["Left", "Right"].map((side) => {
  const hinge = node(`RearHinge${side}`);
  for (const part of ["Panel", "Glass", "Handle"])
    assert.ok(hinge.children.includes(nodes.indexOf(node(side + part))), side + part);
  return hinge;
});
// GLB 的向上轴为 Y，车尾在负 Z。
assert.ok(left.translation[0] < 0 && left.translation[0] === -right.translation[0]);
assert.deepEqual(left.translation.slice(1), right.translation.slice(1));
assert.equal(node("Boarding").translation[0], 0);
assert.ok(node("Boarding").translation[2] < left.translation[2] && left.translation[2] < 0);
assert.ok(left.extras.swingDegrees > 90 && left.extras.overshootDegrees > left.extras.swingDegrees);
for (const key of ["swingDegrees", "overshootDegrees"]) assert.equal(left.extras[key], -right.extras[key]);

function frames(name, count) {
  const raw = readFileSync(join(dir, name));
  assert.equal(hash(raw), receipt.files[name]);
  const { width, height, data } = decodePng(raw, { max_dimension: 4096 });
  const w = width / count;
  assert.ok(Number.isInteger(w));
  return Array.from({ length: count }, (_, i) => {
    let xmin = w,
      xmax = -1,
      top = height,
      bottom = -1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < w; x++) {
        if (data[4 * (y * width + i * w + x) + 3] < 64) continue;
        xmin = Math.min(xmin, x);
        xmax = Math.max(xmax, x);
        top = Math.min(top, y);
        bottom = y;
      }
    }
    assert.ok(xmin > 0 && xmax < w - 1 && top > 0 && bottom < height - 1 && bottom > top, `${name} ${i}`);
    assert.ok(Math.abs(xmin + xmax - (w - 1)) <= 2, "unbalanced doors");
    return { top, bottom, span: xmax - xmin + 1 };
  });
}
const poses = frames("doors.png", 9);
const [closed, half, open] = frames("rear.png", 3);
assert.ok(open.span > half.span && open.span > closed.span);
assert.ok(poses.slice(1).every((p) => p.top < poses[0].top && p.bottom === poses[0].bottom));
assert.ok(poses[8].span > poses[7].span && poses[7].span > poses[0].span);
console.log("Travel coach checks passed");
