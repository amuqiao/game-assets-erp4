// 比例页使用默认款原模型。骨骼和头部顶点只改当前审阅实例。
import * as T from "three";
import { passengerAtlasSpec, passengerSize } from "./preview.js";

export const originalHead = { headWidth: 1, headHeight: 0.96, headDepth: 0.84, headForward: 0.043 };
export const adjustedStance = { stance: "ready", knee: 19, openArms: true };

export function studyCases(group, depth) {
  const split = "分层 85° / 68°";
  const base = { stance: "ready", depth: 84, cameraLabel: split };
  if (group === "stance")
    return [
      { ...base, label: "原始站姿", stance: "original" },
      { ...base, label: "只收脚", stance: "feet" },
      { ...base, label: "收脚与展臂" },
    ];
  if (group === "balance") {
    const tucked = { ...base, knee: adjustedStance.knee };
    return [
      { ...base, label: "收脚与展臂" },
      { ...tucked, label: "鞋尖后收" },
      { ...base, ...adjustedStance, label: "收脚并调肩肘" },
    ];
  }
  if (group === "depth")
    return [84, 92, 100].map((d) => ({
      ...base,
      depth: d,
      label: "头深 " + (d / 100).toFixed(2),
    }));
  if (group !== "camera" || ![84, 92, 100].includes(depth)) throw Error("无效的白模试算组");
  return [85, 68, null].map((angle) => {
    const label = angle ? "整身 " + angle + "°" : split;
    return { ...base, depth, angle, label, cameraLabel: label };
  });
}

export function studyRig(model) {
  const skeleton = model.getObjectByName("Body").skeleton;
  const joint = (name) => {
    const bone = skeleton.getBoneByName(name);
    if (!bone) throw Error("Missing study joint: " + name);
    return bone;
  };
  let head;
  model.traverse((m) => {
    if (m.isMesh && m.name.startsWith("Head")) head = m;
  });
  const geometry = head.geometry;
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox;
  const center = bounds.getCenter(new T.Vector3());
  const size = bounds.getSize(new T.Vector3());
  const source = originalHead;
  if (
    Math.abs(size.x - source.headWidth) > 0.001 ||
    Math.abs(size.y - source.headHeight) > 0.001 ||
    Math.abs(size.z - source.headDepth) > 0.001 ||
    Math.abs(center.z - source.headForward) > 0.001
  )
    throw Error("本组试算需要原始尺寸与位置的默认款头部");
  const positions = geometry.attributes.position;
  const original = positions.clone();
  let previous = source;
  function reshape(next) {
    if (Object.keys(source).every((key) => previous[key] === next[key])) return;
    // 始终从原顶点移动倒角。宽深沿中心对称变化，改高只动头顶，颈部接触面不动。
    const dx = (next.headWidth - source.headWidth) / 2;
    const dy = next.headHeight - source.headHeight;
    const dz = (next.headDepth - source.headDepth) / 2;
    const forward = next.headForward - source.headForward;
    for (let i = 0; i < original.count; i++) {
      const x = original.getX(i),
        y = original.getY(i),
        z = original.getZ(i);
      positions.setXYZ(
        i,
        x + Math.sign(x - center.x) * dx,
        y > center.y ? y + dy : y,
        z + Math.sign(z - center.z) * dz + forward,
      );
    }
    positions.needsUpdate = true;
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    previous = { ...next };
  }
  const axisX = new T.Vector3(1, 0, 0);
  const axisY = new T.Vector3(0, 1, 0);
  const axisZ = new T.Vector3(0, 0, 1);
  const saved = new Map();
  function rotate(bone, axis, degrees) {
    if (!saved.has(bone)) saved.set(bone, bone.quaternion.clone());
    const inverse = bone.parent.getWorldQuaternion(new T.Quaternion()).invert();
    bone.rotateOnWorldAxis(axis.clone().applyQuaternion(inverse), T.MathUtils.degToRad(degrees));
  }
  return {
    center,
    apply({ depth, shape, stance, knee = 0, openArms = false }, standing) {
      reshape(shape ?? { ...source, headDepth: depth / 100 });
      if (!standing || stance === "original") return;
      for (const [side, sign] of [
        ["L", -1],
        ["R", 1],
      ]) {
        const leg = joint(side + "Thigh"),
          foot = joint(side + "Foot");
        // 大腿后收，脚底回平，抵消原鞋尖外撇。保持鞋、腿和躯干原尺寸。
        rotate(leg, axisX, 8);
        // 从膝部把整只鞋带回重心下方，让脚踝抵消屈膝角，保持鞋底朝向。
        if (knee) rotate(joint(side + "Shin"), axisX, knee);
        rotate(foot, axisX, -8 - knee);
        rotate(leg, axisZ, -sign * 5);
        rotate(foot, axisZ, sign * 5);
        rotate(foot, axisY, -sign * 10);
        if (stance === "ready") {
          const arm = joint(side + "UpperArm");
          rotate(arm, axisX, openArms ? 54 : 45);
          rotate(arm, axisZ, sign * (openArms ? 10 : 8));
          if (openArms) rotate(joint(side + "Forearm"), axisZ, sign * 2);
        }
      }
    },
    restore() {
      for (const [bone, q] of saved) bone.quaternion.copy(q);
      saved.clear();
    },
  };
}

// 每格保留额外透明边，避免正式版的第 44 行裁切把头深差异抹掉。
const width = 64,
  height = 80,
  headWidth = 40,
  samples = 3;
export function studyAtlas(draw, item) {
  const atlas = document.createElement("canvas");
  const w = width * samples,
    h = height * samples;
  atlas.width = w * passengerAtlasSpec.count;
  atlas.height = h;
  const g = atlas.getContext("2d");
  for (let frame = 0; frame < passengerAtlasSpec.count; frame++) {
    draw(
      {
        study: item,
        studyCamera: true,
        studyTile: true,
        pose: frame ? "run" : "stand",
        frame,
        zoom: 1,
        surface: "clay",
        light: 1.75,
        yaw: 0,
        showHead: 1,
      },
      w,
      h,
    );
    g.drawImage(draw.canvas, frame * w, 0);
  }
  return atlas;
}

export const tileSpan = height / headWidth;
export function drawStudy(g, atlas, frame, x, y, cell, scale) {
  const w = atlas.width / passengerAtlasSpec.count;
  drawProjection(g, atlas, frame * w, w, tileSpan, x, y, cell, scale);
}

// 实时俯视和预生成图集共用原头宽对应的格距，改宽时不自动把头缩回一格。
export function drawProjection(g, image, left, w, span, x, y, cell, scale) {
  const size = passengerSize(cell, headWidth);
  const sx = size.width / passengerAtlasSpec.width;
  const gameY = size.height / passengerAtlasSpec.height;
  const sy = scale === "native" ? sx : gameY;
  const h = span * headWidth;
  const projectedWidth = (h * w) / image.height;
  // 缩放围绕头部中心，保持格距不动。
  const centerY = y + (cell * 1.25) / 9 + (sy - gameY) * 5.6;
  g.drawImage(
    image,
    left,
    0,
    w,
    image.height,
    x - (projectedWidth * sx) / 2,
    centerY - (h * sy) / 2,
    projectedWidth * sx,
    h * sy,
  );
}
