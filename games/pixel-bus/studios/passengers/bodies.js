import { drawPassenger, image, tintAtlas } from "./atlas.js";
import { sceneFor } from "./scene.js";

const views = {
  arm: { label: "手臂近景", pose: "sprint", focus: "arm", pitch: 0, yaw: -65, zoom: 3.2, head: 0 },
  rest: { label: "原始网格", pose: "rest", pitch: 5, yaw: 0, zoom: 2, head: 0 },
  stand: { label: "站姿", pose: "stand", pitch: 7, yaw: -25, zoom: 1.15, head: 1 },
  sprint: { label: "冲刺", pose: "sprint", pitch: 0, yaw: -65, zoom: 1, head: 1 },
  run: { label: "跑步", pose: "run", pitch: 68, yaw: 0, zoom: 1.55, head: 0 },
};
const notes = {
  arm: "对齐近侧肩、肘和腕，观察商店冲刺时手臂到拳套的弧线。",
  rest: "只看身体原始顶点，关闭骨骼变形。先看手臂表面的起伏，再切到站姿和冲刺看变形。",
  stand: "自然站姿 · 三款使用同一站立帧、镜头与比例，比较肩部、腋下和腿部连接。",
  sprint: "商店冲刺展姿 · 三款使用同一骨骼相位，比较完整轮廓与肢体衔接。",
  run: "上方默认隐藏头部，便于看清摆臂和迈步。下方同步播放染色图集（头部 85°、身体 68°）。",
};
const methods = ["原版", "Skin 细分", "环形布线"];
const surfaces = { clay: "白模", silhouette: "剪影", wire: "真实网格线" };
const number = (params, key, initial, min, max, integer = false) => {
  const value = Number(params.get(key) ?? initial);
  if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value)))
    throw Error("无效造型对照参数 " + key);
  return value;
};

export async function mount(root, { assets, params, set, baseline }) {
  root.classList.add("bodies-page");
  if (!assets.length) {
    root.innerHTML =
      '<section class="panel bodies-empty"><h2>尚未生成 ABC 白模</h2><p>在项目根目录运行 <code>pnpm --filter @erp4/game-pixel-bus studio:passengers --bodies</code>，然后刷新本页。</p><a href="model.html?skin=default">返回白模造型 →</a></section>';
    return;
  }
  if (assets.length !== 3 || assets.some((asset) => asset.sprint !== 26))
    throw Error("造型对照需要 A、B、C 三款，且包含同一冲刺展姿");
  const initialView = params.get("bodyView") ?? "arm";
  if (!Object.hasOwn(views, initialView)) throw Error("无效造型对照视角");
  const preset = views[initialView];
  const state = {
    bodyView: initialView,
    bodyYaw: number(params, "bodyYaw", preset.yaw, -180, 180),
    bodyPitch: number(params, "bodyPitch", preset.pitch, -60, 90),
    bodyZoom: number(params, "bodyZoom", preset.zoom, 0.6, 5),
    bodyHead: number(params, "bodyHead", preset.head, 0, 1, true),
    bodySurface: params.get("bodySurface") ?? "clay",
    bodyFrame: number(params, "bodyFrame", 1, 1, 8, true),
    bodyPlay: number(params, "bodyPlay", 0, 0, 1, true),
    bodySpeed: number(params, "bodySpeed", 0.5, 0.25, 1),
  };
  if (
    !Object.hasOwn(surfaces, state.bodySurface) ||
    ![0.25, 0.5, 1].includes(state.bodySpeed) ||
    (state.bodyPlay && state.bodyView !== "run")
  )
    throw Error("无效造型对照播放或表面参数");
  root.innerHTML = `
    <section class="panel bodies-controls" aria-label="ABC 同步对照控制">
      <div class="bodies-heading"><h2>同姿势、同镜头比较三种身体</h2><span class="muted">A 原版 / B Skin 细分 / C 环形布线</span></div>
      <div class="row bodies-views" role="group" aria-label="比较姿态"></div>
      <p class="muted bodies-note"></p>
      <div class="row bodies-surfaces" role="group" aria-label="模型表面"></div>
      <div class="bodies-camera">
        <label class="slider">水平旋转 <output></output><input type="range" name="bodyYaw" min="-180" max="180" step="1"></label>
        <label class="slider">俯角 <output></output><input type="range" name="bodyPitch" min="-60" max="90" step="1"></label>
        <label class="slider">缩放 <output></output><input type="range" name="bodyZoom" min="0.6" max="5" step="0.05"></label>
      </div>
      <div class="row"><label><input type="checkbox" name="bodyHead"> 显示头部</label><button id="bodies-camera-reset">恢复当前姿态镜头</button><span class="muted" id="bodies-help">拖动任意模型同步旋转；聚焦模型后可用方向键旋转。</span></div>
      <div class="row bodies-playback" role="group" aria-label="八帧同步播放" hidden>
        <button id="bodies-prev">上一帧</button><button id="bodies-play">慢放</button><button id="bodies-next">下一帧</button>
        <output id="bodies-frame" aria-label="同步跑步帧"></output><label>速度 <select name="bodySpeed" aria-label="跑步播放速度"><option value="0.25">0.25×</option><option value="0.5">0.5×</option><option value="1">1×</option></select></label>
      </div>
      <p class="muted bodies-wire-note" hidden>网格线来自 GLB 的实际三角面，随同一骨骼变形。此处显示导出拓扑；原始建模布线可下载 Blender 源文件查看。</p>
    </section>
    <div class="bodies-models" aria-label="三款同步三维模型"></div>
    <p class="muted bodies-runtime-note">上方为 Three.js 实时白模试算。下方为各款实际烘焙图片，保留原有材质与取景，预览开关不会改动成品。</p>
    <section class="panel bodies-bakes"><h2>实际商店成品与俯视九帧图集</h2><p class="muted">九帧依次为站立、跑步 1–8。点击图片可查看原图。</p><div class="bodies-deliveries"></div></section>`;
  const $ = (selector) => root.querySelector(selector);
  const refresh = [];
  let pending = false,
    previous = 0,
    dirty = true;
  let stages = [];
  function schedule() {
    if (!pending) requestAnimationFrame(render);
    pending = true;
  }
  function change(values) {
    Object.assign(state, values);
    previous = 0;
    dirty = true;
    set(state);
    for (const f of refresh) f();
    schedule();
  }
  function camera(view) {
    const preset = views[view];
    return { bodyYaw: preset.yaw, bodyPitch: preset.pitch, bodyZoom: preset.zoom, bodyHead: preset.head };
  }
  for (const [id, { label }] of Object.entries(views)) {
    const button = document.createElement("button");
    button.dataset.bodyView = id;
    button.textContent = label;
    button.onclick = () => change({ bodyView: id, ...camera(id), bodyPlay: 0 });
    $(".bodies-views").append(button);
    refresh.push(() => {
      button.classList.toggle("active", state.bodyView === id);
      button.setAttribute("aria-pressed", String(state.bodyView === id));
    });
  }
  for (const [id, label] of Object.entries(surfaces)) {
    const button = document.createElement("button");
    button.dataset.bodySurface = id;
    button.textContent = label;
    button.onclick = () => change({ bodySurface: id });
    $(".bodies-surfaces").append(button);
    refresh.push(() => {
      button.classList.toggle("active", state.bodySurface === id);
      button.setAttribute("aria-pressed", String(state.bodySurface === id));
    });
  }
  for (const key of ["bodyYaw", "bodyPitch", "bodyZoom"]) {
    const input = $(`[name=${key}]`);
    input.oninput = () => change({ [key]: input.valueAsNumber });
    refresh.push(() => {
      input.value = String(state[key]);
      input.parentElement.querySelector("output").textContent = state[key] + (key === "bodyZoom" ? "×" : "°");
    });
  }
  $("[name=bodyHead]").onchange = (e) => change({ bodyHead: Number(e.target.checked) });
  $("[name=bodySpeed]").onchange = (e) => change({ bodySpeed: Number(e.target.value) });
  $("#bodies-camera-reset").onclick = () => change(camera(state.bodyView));
  $("#bodies-prev").onclick = () => change({ bodyFrame: ((state.bodyFrame + 6) % 8) + 1, bodyPlay: 0 });
  $("#bodies-next").onclick = () => change({ bodyFrame: (state.bodyFrame % 8) + 1, bodyPlay: 0 });
  $("#bodies-play").onclick = () => change({ bodyPlay: 1 - state.bodyPlay });
  refresh.push(() => {
    $("[name=bodyHead]").disabled = state.bodyView === "rest";
    $("[name=bodyHead]").checked = state.bodyView !== "rest" && Boolean(state.bodyHead);
    $("[name=bodySpeed]").value = String(state.bodySpeed);
    $(".bodies-playback").hidden = state.bodyView !== "run";
    $(".bodies-note").textContent = notes[state.bodyView];
    $(".bodies-wire-note").hidden = state.bodySurface !== "wire";
    $("#bodies-play").textContent = state.bodyPlay ? "暂停" : "慢放";
    $("#bodies-play").setAttribute("aria-pressed", String(Boolean(state.bodyPlay)));
    $("#bodies-frame").textContent = state.bodyFrame + " / 8";
  });
  stages = await Promise.all(
    assets.map(async (asset, index) => {
      const id = "ABC"[index];
      const card = document.createElement("section");
      card.className = "bodies-model";
      card.dataset.bodyId = id;
      card.innerHTML =
        '<h2></h2><p class="muted"></p><div class="stage"><canvas role="img" tabindex="0" aria-describedby="bodies-help"></canvas></div><p class="muted bodies-position"></p>';
      card.querySelector("h2").textContent = id + " · " + methods[index];
      const status = asset.hash === baseline.hash ? "游戏内默认款" : index === 0 ? "历史款" : "候选";
      card.querySelector("p").textContent = ["短段融合", "中心线自动成面", "沿手臂逐圈布线"][index] + " · " + status;
      const canvas = card.querySelector("canvas");
      canvas.setAttribute("aria-label", id + " · " + methods[index] + "三维模型");
      $(".bodies-models").append(card);
      let drag;
      const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
      canvas.onpointerdown = (e) => {
        if (e.button !== 0) return;
        canvas.setPointerCapture(e.pointerId);
        drag = { id: e.pointerId, x: e.clientX, y: e.clientY, yaw: state.bodyYaw, pitch: state.bodyPitch };
      };
      canvas.onlostpointercapture = () => (drag = null);
      canvas.onpointermove = (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        change({
          bodyYaw: (((Math.round(drag.yaw - (e.clientX - drag.x) * 0.55) % 360) + 540) % 360) - 180,
          bodyPitch: clamp(Math.round(drag.pitch + (e.clientY - drag.y) * 0.45), -60, 90),
        });
      };
      canvas.onkeydown = (e) => {
        const values = {
          ArrowLeft: { bodyYaw: clamp(state.bodyYaw - 5, -180, 180) },
          ArrowRight: { bodyYaw: clamp(state.bodyYaw + 5, -180, 180) },
          ArrowUp: { bodyPitch: clamp(state.bodyPitch + 5, -60, 90) },
          ArrowDown: { bodyPitch: clamp(state.bodyPitch - 5, -60, 90) },
        };
        if (!Object.hasOwn(values, e.key)) return;
        e.preventDefault();
        change(values[e.key]);
      };
      const tile = document.createElement("canvas");
      tile.className = "bodies-tile";
      tile.width = tile.height = 144;
      tile.setAttribute("aria-label", id + " · 实际俯视图集染色");
      tile.hidden = true;
      card.append(tile);
      const [draw, atlas] = await Promise.all([sceneFor(asset, canvas), tintAtlas(asset, "#ed273c")]);
      return { card, canvas, draw, atlas, tile };
    }),
  );
  // 烘焙图只加载一次；切换实时表面与帧不会异步替换成品图。
  await Promise.all(
    assets.map(async (asset, index) => {
      const card = document.createElement("section");
      card.className = "bodies-delivery";
      card.dataset.bodyId = "ABC"[index];
      const title = document.createElement("h3");
      title.textContent = "ABC"[index] + " · " + methods[index];
      card.append(title);
      $(".bodies-deliveries").append(card);
      for (const [key, label] of [
        ["portrait", "商店成品"],
        ["drive", "俯视九帧图集"],
        ["run", "跑步八帧审图"],
      ]) {
        const img = (await image(asset[key])).cloneNode();
        img.alt = "ABC"[index] + " · " + label;
        const link = document.createElement("a");
        link.href = asset[key];
        link.target = "_blank";
        link.rel = "noopener";
        link.className = "bodies-bake-" + key;
        link.append(img, document.createTextNode(label));
        card.append(link);
      }
      const hash = document.createElement("p");
      hash.className = "muted";
      hash.textContent = "GLB " + asset.hash.slice(0, 12);
      card.append(hash);
      if (asset.source) {
        const source = document.createElement("a");
        source.href = asset.source;
        source.download = "passenger-" + "ABC"[index] + ".blend";
        source.textContent = "下载 Blender 源文件 ↓";
        source.className = "bodies-source";
        card.append(source);
      }
    }),
  );
  function render(now) {
    pending = false;
    const playing = state.bodyView === "run" && state.bodyPlay && !document.hidden;
    if (playing) {
      const interval = 1000 / (12 * state.bodySpeed);
      if (previous && now - previous >= interval) {
        state.bodyFrame = (state.bodyFrame % 8) + 1;
        // 复制链接读取实时帧，连续播放不触发 History API 的频率限制。
        params.set("bodyFrame", String(state.bodyFrame));
        $("#bodies-frame").textContent = state.bodyFrame + " / 8";
        previous = now;
        dirty = true;
      } else if (!previous) previous = now;
      schedule();
    } else previous = 0;
    if (!dirty) return;
    dirty = false;
    const s = {
      pose: views[state.bodyView].pose,
      focus: views[state.bodyView].focus ?? (state.bodyHead ? undefined : "body"),
      head: state.bodyPitch,
      yaw: state.bodyYaw,
      zoom: state.bodyZoom,
      showHead: state.bodyHead,
      frame: state.bodyFrame,
      surface: state.bodySurface,
      color: "#326b65",
      roughness: 0.68,
      light: 2,
    };
    for (const { card, canvas, draw, tile, atlas } of stages) {
      const dpr = Math.min(devicePixelRatio, 2);
      const w = Math.round(canvas.clientWidth * dpr),
        h = Math.round(canvas.clientHeight * dpr);
      if (!w || !h) continue;
      draw(s, w, h);
      tile.hidden = !["stand", "run"].includes(state.bodyView);
      if (!tile.hidden) {
        const g = tile.getContext("2d");
        g.clearRect(0, 0, tile.width, tile.height);
        drawPassenger(g, atlas, state.bodyView === "run" ? state.bodyFrame : 0, 72, 65, 80);
      }
      canvas.dataset.frame = String(state.bodyFrame);
      card.querySelector(".bodies-position").textContent =
        state.bodyYaw +
        "° / 俯角 " +
        state.bodyPitch +
        "°" +
        (state.bodyView === "run" ? " / 第 " + state.bodyFrame + " 帧" : "");
    }
  }
  for (const f of refresh) f();
  dirty = true;
  new ResizeObserver(() => {
    dirty = true;
    schedule();
  }).observe($(".bodies-models"));
  document.addEventListener("visibilitychange", () => {
    previous = 0;
    schedule();
  });
  render(performance.now());
}
