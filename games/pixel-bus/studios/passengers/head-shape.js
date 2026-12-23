// 头型试算只使用站立帧。尺寸和位移均以原头宽为单位。

import { pitch } from "./atlas.js";
import { adjustedStance, drawProjection, originalHead } from "./study.js";

const fields = {
  headWidth: ["头宽", 0.8, 1.15, 0.01],
  headHeight: ["头高", 0.7, 1.08, 0.01],
  headDepth: ["前后深度", 0.65, 1, 0.01],
  headForward: ["前后位置", -0.08, 0.12, 0.001],
};
const suggested = { headWidth: 1, headHeight: 0.85, headDepth: 0.77, headForward: 0.01 };

export function headShape(root, params, update) {
  const panel = root.querySelector(".shape-controls");
  const shape = { ...originalHead };
  const sliders = [];
  for (const [key, [title, min, max, step]] of Object.entries(fields)) {
    const raw = params.get(key);
    const value = raw === null ? originalHead[key] : Number(raw);
    if (
      raw?.trim() === "" ||
      !Number.isFinite(value) ||
      value < min ||
      value > max ||
      Math.abs(value / step - Math.round(value / step)) > 1e-6
    )
      throw Error("无效的头型参数 " + key);
    shape[key] = value;
    const label = document.createElement("label");
    label.className = "slider";
    label.innerHTML = `<span>${title}</span><output></output>
      <input type="range" name="${key}" aria-label="${title}" min="${min}" max="${max}" step="${step}">`;
    const input = label.querySelector("input");
    input.oninput = () => {
      shape[key] = input.valueAsNumber;
      sync(true);
    };
    sliders.push(() => {
      input.value = shape[key];
      label.querySelector("output").value = shape[key].toFixed(step === 0.001 ? 3 : 2);
    });
    panel.querySelector(".shape-fields").append(label);
  }
  const oblique = panel.querySelector("[name=oblique]");
  const adjusted = panel.querySelector("[name=adjusted]");
  for (const field of [oblique, adjusted]) {
    const value = params.get(field.name) ?? "0";
    if (!["0", "1"].includes(value)) throw Error("无效的头型视图 " + field.name);
    field.checked = value === "1";
    field.onchange = () => sync(true);
  }
  const presets = [
    [panel.querySelector(".original"), originalHead],
    [panel.querySelector(".suggested"), suggested],
  ];
  for (const [button, values] of presets)
    button.onclick = () => {
      Object.assign(shape, values);
      sync(true);
    };
  function sync(save) {
    for (const refresh of sliders) refresh();
    for (const [button, values] of presets) {
      const active = Object.keys(fields).every((key) => shape[key] === values[key]);
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    }
    if (save) update({ ...shape, oblique: Number(oblique.checked), adjusted: Number(adjusted.checked) });
  }
  sync(false);

  const grid = root.querySelector(".shape-grid canvas");
  return (stages, slots, width, height) => {
    const views = [oblique.checked ? ["斜面", 12, -45] : ["正面", 0, 0], ["侧面", 0, 90], ["关卡俯视", 85, 0]];
    // 保持同一站姿。每次重绘只取三个视角，不为连续滑动生成或缓存跑步图集。
    const stance = adjusted.checked ? adjustedStance : { stance: "original" };
    const study = { ...stance, shape };
    stages.forEach(({ draw, canvas }, i) => {
      const [name, head, yaw] = views[i];
      const overhead = i === 2;
      slots[i].title.textContent = name;
      canvas.setAttribute("aria-label", name + "实时模型");
      slots[i].caption.textContent = overhead ? "头 85° · 身体 68°" : "水平 " + Math.abs(yaw) + "°";
      // 斜面要为最大头型的对角线留边，不能随滑杆自动缩放。
      const zoom =
        yaw === -45
          ? Math.min(1.32, (0.99 * height) / width)
          : Math.min(1.66, ((overhead ? 1.34 : 1.12) * height) / width);
      const span = draw(
        {
          study,
          studyCamera: overhead,
          projection: "ortho",
          mode: "whole",
          head,
          yaw,
          zoom,
          pose: "stand",
          surface: "clay",
          light: 1.75,
          showHead: 1,
          bones: 0,
        },
        width,
        height,
      );
      if (!overhead) return;
      const gridWidth = grid.clientWidth * 2;
      if (grid.width !== gridWidth) grid.width = gridWidth;
      const g = grid.getContext("2d");
      g.clearRect(0, 0, grid.width, grid.height);
      // 右侧固定每格 9 CSS 像素，窄屏只缩小左侧的放大图。
      const available = grid.width - 180;
      for (const [cell, cx] of [
        [Math.min(70, available / 8), available / 2],
        [18, grid.width - 90],
      ]) {
        for (let row = 0; row < 4; row++)
          for (let col = -3; col <= 3; col++) {
            if (row > 1 && Math.abs(col) < 2) continue;
            drawProjection(g, canvas, 0, width, span, cx + col * cell, 140 + (row - 1.5) * cell * pitch, cell, "game");
          }
      }
    });
  };
}
