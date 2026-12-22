import { drawPassenger, pitch, tintAtlas } from "./atlas.js";
import { headShape } from "./head-shape.js";
import { sceneFor } from "./scene.js";
import { drawStudy, studyAtlas, studyCases } from "./study.js";

const views = {
  front: ["正面", 7, 0],
  side: ["侧面", 7, 90],
  shop: ["45° 商店", 12, -45],
  overhead: ["俯视站姿", 68, 0],
  run: ["俯视跑姿", 68, 0],
};
const groups = {
  shape: ["头型调节", "原头宽为 1。改高固定头底，改深固定中心。前后位置为正时向前移。"],
  stance: ["站姿", "同一模型，比较原始站姿、收回脚尖和展开手臂。"],
  balance: ["手脚微调", "头深 0.84，分层取景。先屈膝收脚，再微调肩肘。三列共用原跑姿。"],
  depth: ["头部深度", "同一站姿，比较头部前后深度对轮廓和遮挡的影响。"],
  camera: ["镜头", "同一造型，比较整身俯角与头身分层。"],
  body: ["旧版比例", "保留上一轮 A、B、C 的模型和烘焙图，供回看。"],
};
const pattern = ["#######", "#######", "##...##", "##...##"];

// 同组共用视角、帧和显示比例。新试算按组缓存，播放只取帧。
export async function mount(root, { assets, baseline, params, set }) {
  if (!Array.isArray(assets) || ![1, 3].includes(assets.length)) throw Error("比例页需要当前模型或三款历史模型");
  const hasHistory = assets.length === 3;
  const state = {
    group: params.get("compareGroup") ?? "stance",
    scale: params.get("compareScale") ?? "game",
    depth: Number(params.get("compareDepth") ?? 84),
    view: params.get("compareView") ?? "front",
    frame: Number(params.get("compareFrame") ?? 1),
    play: Number(params.get("comparePlay") ?? 0),
    head: Number(params.get("compareHead") ?? 1),
  };
  if (
    !Object.hasOwn(groups, state.group) ||
    (state.group === "body" && !hasHistory) ||
    !["game", "native"].includes(state.scale) ||
    ![84, 92, 100].includes(state.depth) ||
    !Object.hasOwn(views, state.view) ||
    !Number.isInteger(state.frame) ||
    state.frame < 1 ||
    state.frame > 8 ||
    ![0, 1].includes(state.play) ||
    ![0, 1].includes(state.head)
  )
    throw Error("无效的比例对照参数");
  if (state.play && (state.view !== "run" || state.group === "shape")) throw Error("播放需要使用俯视跑姿");
  root.classList.add("proportion-page");
  root.innerHTML = `
    <section class="panel compare-controls" aria-label="比例对照控制">
      <div class="compare-heading"><div><h2>一次比较一个影响因素</h2><p class="muted compare-group-note"></p></div><label><input type="checkbox" id="compare-head"> 显示头部</label></div>
      <div class="row compare-groups" role="group" aria-label="对照组"></div>
      <div class="shape-controls" hidden>
        <div class="shape-fields"></div>
        <div class="row"><button class="original">原头型</button><button class="suggested">建议比例</button>
          <label><input type="checkbox" name="oblique"> 45° 斜面</label>
          <label><input type="checkbox" name="adjusted"> 微调站姿</label>
        </div>
      </div>
      <div class="row compare-depth" role="group" aria-label="镜头组头部深度"><span class="muted">头部深度</span></div>
      <div class="row compare-views" role="group" aria-label="统一视角"></div>
      <div class="row compare-playback" role="group" aria-label="同步跑步控制"><button id="compare-prev">上一帧</button><button id="compare-play">播放</button><button id="compare-next">下一帧</button><output aria-label="跑步帧"></output><span class="muted">三列同步 · 八帧</span></div>
    </section>
    <section class="compare-models" aria-label="三列实时模型"></section>
    <section class="panel shape-grid" hidden>
      <div><h2>密排与缺口</h2><p class="muted">左侧放大，右侧按每格 9 像素显示。格距固定，观察头顶间隙和前排手脚。仅作试算，未裁切或烘焙。</p></div>
      <canvas width="800" height="300" role="img" aria-label="当前头型的密排试算"></canvas>
    </section>
    <section class="panel compare-atlases">
      <div class="compare-heading"><div><h2 class="compare-proof-title">关卡投影试算</h2><p class="muted compare-proof-note"></p></div><div class="row compare-scales" role="group" aria-label="下方显示比例"></div></div>
      <p class="muted compare-scale-note"></p><div class="compare-trio"></div>
    </section>`;
  const one = (selector) => root.querySelector(selector);
  const origin = document.getElementById("origin");
  const historicalOrigin = origin.textContent;
  const stageSlots = [],
    proofs = [];
  const buttons = { group: new Map(), view: new Map(), depth: new Map(), scale: new Map() };
  function choices(field, parent, values, attribute) {
    for (const [value, title] of Object.entries(values)) {
      const button = document.createElement("button");
      button.textContent = title;
      if (attribute) button.dataset[attribute] = value;
      button.onclick = () =>
        change({
          [field]: field === "depth" ? Number(value) : value,
          ...(field === "view" || field === "group" ? { play: 0 } : {}),
        });
      one(parent).append(button);
      buttons[field].set(value, button);
    }
  }
  choices(
    "group",
    ".compare-groups",
    Object.fromEntries(
      Object.entries(groups)
        .filter(([key]) => key !== "body" || hasHistory)
        .map(([key, [label]]) => [key, label]),
    ),
    "group",
  );
  choices("view", ".compare-views", Object.fromEntries(Object.entries(views).map(([key, [label]]) => [key, label])));
  choices("depth", ".compare-depth", { 84: "84%", 92: "92%", 100: "100%" }, "depth");
  choices("scale", ".compare-scales", { game: "关卡比例", native: "等比显示" }, "scale");
  for (let i = 0; i < 3; i++) {
    const card = document.createElement("section");
    card.className = "panel compare-model";
    const title = document.createElement("h2");
    const canvas = document.createElement("canvas");
    canvas.setAttribute("role", "img");
    const caption = document.createElement("p");
    caption.className = "muted compare-camera";
    card.append(title, canvas, caption);
    one(".compare-models").append(card);
    stageSlots.push({ card, title, canvas, caption });
    const proof = document.createElement("section");
    proof.className = "compare-proof";
    const name = document.createElement("h3");
    proof.append(name);
    function area(key, label) {
      const figure = document.createElement("figure");
      const c = document.createElement("canvas");
      c.width = 336;
      c.height = key === "grid" ? 192 : 170;
      c.setAttribute("role", "img");
      const text = document.createElement("figcaption");
      text.textContent = label;
      figure.append(c, text);
      proof.append(figure);
      return { canvas: c, label };
    }
    proofs.push({
      name,
      detail: area("detail", "站姿下沿 · 放大"),
      grid: area("grid", "密排与缺口 · 放大"),
      single: area("single", "站姿 / 跑姿 · 放大"),
      actual: area("actual", "实际格距 · 9 设计单位"),
    });
    one(".compare-trio").append(proof);
  }
  const studyStages = await Promise.all(
    stageSlots.map(async ({ canvas }) => ({ canvas, draw: await sceneFor(baseline, canvas) })),
  );
  let historyStages, historyLoad;
  const cache = new Map();
  let active,
    revision = 0,
    dirty = false,
    previous = null,
    elapsed = 0;
  const renderShape = headShape(root, params, (values) => {
    set({ compareGroup: "shape", ...values });
    dirty = true;
  });
  async function loadHistory() {
    if (!historyLoad)
      historyLoad = Promise.all(
        assets.map(async (asset) => {
          const canvas = document.createElement("canvas");
          canvas.setAttribute("role", "img");
          const [draw, atlas] = await Promise.all([sceneFor(asset, canvas), tintAtlas(asset, "#ffffff")]);
          return { canvas, draw, atlas, item: asset };
        }),
      );
    historyStages = await historyLoad;
    return historyStages;
  }
  async function selectGroup() {
    const current = ++revision;
    root.setAttribute("aria-busy", "true");
    const group = state.group;
    let next;
    try {
      if (group === "shape") next = studyStages;
      else if (group === "body") next = await loadHistory();
      else {
        const depth = group === "camera" ? state.depth : 84;
        const key = group + ":" + depth;
        if (!cache.has(key)) {
          const cases = studyCases(group, depth);
          if (!Array.isArray(cases) || cases.length !== 3) throw Error("试算组需要三种方案");
          cache.set(
            key,
            cases.map((item, i) => ({ ...studyStages[i], item, atlas: studyAtlas(studyStages[i].draw, item) })),
          );
        }
        next = cache.get(key);
      }
    } catch (error) {
      // 已切走的异步历史加载不覆盖当前选择，返回历史时仍会暴露加载错误。
      if (current === revision) throw error;
      return;
    }
    if (current !== revision) return;
    active = next;
    origin.textContent = group === "body" ? historicalOrigin : baseline.album + " · " + baseline.hash.slice(0, 10);
    active.forEach(({ canvas, item }, i) => {
      const slot = stageSlots[i];
      if (canvas !== slot.canvas) {
        slot.canvas.replaceWith(canvas);
        slot.canvas = canvas;
      }
      if (group === "shape") return;
      slot.title.textContent = item.label;
      canvas.setAttribute("aria-label", item.label + "实时模型");
      proofs[i].name.textContent = item.label;
      for (const key of ["detail", "grid", "single", "actual"])
        proofs[i][key].canvas.setAttribute("aria-label", item.label + proofs[i][key].label);
    });
    root.setAttribute("aria-busy", "false");
    previous = null;
    elapsed = 0;
    dirty = true;
    render();
    dirty = false;
  }
  function report(error) {
    console.error(error);
    root.setAttribute("aria-busy", "false");
    root.setAttribute("role", "alert");
    root.textContent = "比例试算失败 · " + error.message;
    active = null;
  }
  function change(values) {
    const reload =
      ("group" in values && state.group !== values.group) ||
      ("depth" in values && state.depth !== values.depth && state.group === "camera");
    Object.assign(state, values);
    previous = null;
    elapsed = 0;
    dirty = true;
    set({
      compareGroup: state.group,
      compareScale: state.scale,
      compareDepth: state.depth,
      compareView: state.view,
      compareFrame: state.frame,
      comparePlay: state.play,
      compareHead: state.head,
    });
    controls();
    if (reload) {
      active = null;
      selectGroup().catch(report);
    }
  }
  function controls() {
    const shape = state.group === "shape";
    one(".compare-heading h2").textContent = shape ? "同一头型，三个视角" : "一次比较一个影响因素";
    one(".shape-controls").hidden = one(".shape-grid").hidden = !shape;
    one("#compare-head").parentElement.hidden =
      one(".compare-views").hidden =
      one(".compare-playback").hidden =
      one(".compare-atlases").hidden =
        shape;
    for (const [field, entries] of Object.entries(buttons))
      for (const [key, button] of entries) {
        const selected = key === String(state[field]);
        button.classList.toggle("active", selected);
        button.setAttribute("aria-pressed", String(selected));
      }
    one(".compare-depth").hidden = state.group !== "camera";
    one(".compare-scales").hidden = state.group === "body";
    for (const button of buttons.scale.values()) button.disabled = state.group === "body";
    one(".compare-group-note").textContent = groups[state.group][1];
    one(".compare-proof-title").textContent = state.group === "body" ? "历史烘焙对照" : "关卡投影试算";
    one(".compare-proof-note").textContent =
      state.group === "body"
        ? "使用旧版图集。上方头部开关只影响模型。"
        : "基于当前模型的实时投影，尚未烘焙交付。上方俯视与这里使用相同镜头。";
    one(".compare-scale-note").textContent =
      state.group === "body"
        ? "按原关卡比例显示。"
        : "关卡比例用于查看拼画，等比显示用于检查投影形状。头部开关只影响上方模型。";
    one("#compare-head").checked = Boolean(state.head);
    one("#compare-play").textContent = state.play ? "暂停" : "播放";
    one("#compare-play").setAttribute("aria-pressed", String(Boolean(state.play)));
    one(".compare-playback output").textContent = state.frame + " / 8";
  }
  one("#compare-head").onchange = (e) => change({ head: Number(e.target.checked) });
  one("#compare-prev").onclick = () => change({ view: "run", play: 0, frame: ((state.frame + 6) % 8) + 1 });
  one("#compare-next").onclick = () => change({ view: "run", play: 0, frame: (state.frame % 8) + 1 });
  one("#compare-play").onclick = () => change({ view: "run", play: 1 - state.play });
  function clear(canvas) {
    const g = canvas.getContext("2d");
    g.fillStyle = "#586d79";
    g.fillRect(0, 0, canvas.width, canvas.height);
    return g;
  }
  function draw(g, atlas, frame, x, y, cell) {
    if (state.group === "body") drawPassenger(g, atlas, frame, x, y, cell);
    else drawStudy(g, atlas, frame, x, y, cell, state.scale);
  }
  function drawGrid(g, atlas, cell, startX, startY) {
    for (let row = 0; row < pattern.length; row++)
      for (let col = 0; col < pattern[row].length; col++) {
        if (pattern[row][col] === "#") draw(g, atlas, 0, startX + col * cell, startY + row * cell * pitch, cell);
      }
  }
  function render() {
    if (!active) return;
    const [label, head, yaw] = views[state.view];
    const study = state.group !== "body";
    const overhead = state.view === "overhead" || state.view === "run";
    // 等宽网格的余数会分配到个别列。三列共用取景和分辨率，避免亚像素差异干扰对照。
    const rect = active[0].canvas.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio, 2);
    const width = Math.max(1, Math.round(rect.width * ratio));
    const height = Math.max(1, Math.round(rect.height * ratio));
    if (state.group === "shape") return renderShape(active, stageSlots, width, height);
    const zoom = Math.min(1.69, 1.08 * Math.max(1, rect.height / rect.width));
    active.forEach(({ draw: modelDraw, atlas, item }, i) => {
      modelDraw(
        {
          projection: "ortho",
          mode: "whole",
          head,
          yaw,
          zoom,
          pose: state.view === "run" ? "run" : "stand",
          frame: state.frame,
          surface: "clay",
          roughness: 0.68,
          light: 1.75,
          showHead: state.head,
          bones: 0,
          ...(study ? { study: item, studyCamera: overhead } : {}),
        },
        width,
        height,
      );
      stageSlots[i].caption.textContent = study && overhead ? item.cameraLabel : label + " · 俯角 " + head + "°";
      const { detail, grid, single, actual } = proofs[i];
      draw(clear(detail.canvas), atlas, 0, 168, study ? -44 : -12, study ? 220 : 240);
      drawGrid(clear(grid.canvas), atlas, 38, 54, 35);
      const g = clear(single.canvas);
      draw(g, atlas, 0, 86, study ? 72 : 76, study ? 92 : 106);
      draw(g, atlas, state.frame, 248, study ? 72 : 76, study ? 92 : 106);
      const c = actual.canvas;
      c.width = Math.max(1, Math.round(c.parentElement.getBoundingClientRect().width * 2));
      c.height = 172;
      drawGrid(clear(c), atlas, 18, c.width / 2 - 54, 30);
      draw(c.getContext("2d"), atlas, state.frame, c.width / 2, 130, 18);
    });
    controls();
  }
  new ResizeObserver(() => {
    dirty = true;
  }).observe(root);
  document.addEventListener("visibilitychange", () => {
    previous = null;
    elapsed = 0;
  });
  function tick(now) {
    if (!document.hidden) {
      if (state.play && active) {
        if (previous !== null) elapsed += Math.min(now - previous, 250);
        if (elapsed >= 125) {
          state.frame = ((state.frame - 1 + Math.floor(elapsed / 125)) % 8) + 1;
          elapsed %= 125;
          dirty = true;
        }
      }
      if (dirty) {
        render();
        dirty = false;
      }
      previous = now;
    }
    requestAnimationFrame(tick);
  }
  controls();
  await selectGroup();
  requestAnimationFrame(tick);
}
