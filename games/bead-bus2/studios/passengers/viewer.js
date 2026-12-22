import { drawPassenger, pitch, tintAtlas } from "./atlas.js";
import { sceneFor } from "./scene.js";

const presets = [85, 68, 60, 52];
function group(g, title) {
  const el = document.createElement("section");
  el.className = "control";
  el.innerHTML = "<h3>" + title + "</h3>";
  g.append(el);
  return el;
}
function grid(canvas, paint) {
  const g = canvas.getContext("2d");
  g.clearRect(0, 0, canvas.width, canvas.height);
  for (let j = 0; j < 4; j++)
    for (let i = 0; i < 10; i++) {
      if (j >= 2 && i >= 3 && i <= 5) continue;
      paint(g, 24 + 28 * i, 27 + 28 * pitch * j);
    }
}

export async function viewer(root, { page, params, set, assets }) {
  const camera = page === "camera",
    material = page === "material",
    motion = page === "motion";
  const s = {},
    refresh = [];
  function change(values) {
    Object.assign(s, values);
    set(values);
    for (const f of refresh) f();
    schedule();
  }
  root.innerHTML = `<div class="workspace">
    <div class="work"><div class="columns"></div>
    <div class="caption muted">${camera ? "俯角从水平起算。90° 为正上方，角度越小，露出的身体越多。" : "在模型上拖动旋转，切换视角可快速对齐。"}</div></div>
    <aside class="panel"></aside></div>`;
  const panel = root.querySelector("aside");
  function choice(g, key, options, initial) {
    const val = params.get(key) ?? initial;
    if (!Object.hasOwn(options, val)) throw Error("无效参数 " + key);
    s[key] = val;
    const row = document.createElement("div");
    row.className = "row";
    g.append(row);
    for (const [id, title] of Object.entries(options).sort(([a], [b]) =>
      key === "speed" ? Number(a) - Number(b) : 0,
    )) {
      const btn = document.createElement("button");
      btn.textContent = title;
      btn.onclick = () =>
        change(key === "pose" && id === "sprint" ? { pose: id, head: 0, yaw: -65, zoom: 1, play: 0 } : { [key]: id });
      row.append(btn);
      refresh.push(() => {
        btn.classList.toggle("active", s[key] === id);
        btn.setAttribute("aria-pressed", String(s[key] === id));
      });
    }
  }
  function range(g, key, title, initial, min, max, step = 1, unit = "") {
    const el = document.createElement("label");
    el.className = "slider";
    el.innerHTML =
      title +
      '<output></output><input type="range" name="' +
      key +
      '" min="' +
      min +
      '" max="' +
      max +
      '" step="' +
      step +
      '">';
    const input = el.querySelector("input");
    const val = Number(params.get(key) ?? initial);
    if (!Number.isFinite(val) || val < min || val > max) throw Error("参数超出范围 " + key);
    input.value = String(val);
    s[key] = input.valueAsNumber;
    input.oninput = () => change({ [key]: input.valueAsNumber });
    refresh.push(() => {
      input.value = String(s[key]);
      el.querySelector("output").textContent = s[key] + unit;
    });
    g.append(el);
    return el;
  }
  if (camera) {
    const g = group(panel, "投影方式");
    choice(g, "projection", { ortho: "正交", perspective: "透视" }, "ortho");
    choice(g, "mode", { whole: "整身取景", split: "头身分层" }, params.has("body") ? "split" : "whole");
    const visibility = document.createElement("label");
    visibility.innerHTML = '<input type="checkbox" name="showHead"> 显示头部';
    const input = visibility.firstChild;
    const value = params.get("showHead") ?? "1";
    if (!["0", "1"].includes(value)) throw Error("无效头部显隐参数");
    s.showHead = Number(value);
    input.checked = Boolean(s.showHead);
    input.onchange = () => change({ showHead: Number(input.checked) });
    g.append(visibility);
  }
  const view = group(panel, camera ? "镜头角度" : "观察视角");
  if (!camera) {
    const row = document.createElement("div");
    row.className = "row";
    view.append(row);
    for (const [label, yaw, head] of [
      ["正面", 0, 0],
      ["侧面", 90, 0],
      ["背面", 180, 0],
      ["俯视", 0, 85],
    ]) {
      const b = document.createElement("button");
      b.textContent = label;
      row.append(b);
      b.onclick = () => change({ yaw, head });
    }
  }
  range(view, "head", camera ? "整身 / 头部俯角" : "俯角", camera ? 70 : 14, camera ? 0 : -60, 90, 1, "°");
  if (camera) {
    const body = range(view, "body", "身体俯角", 52, 0, 90, 1, "°");
    const offset = range(view, "offset", "头身中心间距", 0.4, 0.1, 0.85, 0.01);
    refresh.push(() => {
      body.hidden = offset.hidden = s.mode !== "split";
    });
  }
  range(view, "yaw", "水平旋转", camera ? 0 : -32, -180, 180, 1, "°");
  range(view, "zoom", "缩放", 1, 0.6, 1.8, 0.05, "×");
  const pose = group(panel, "姿态");
  const poses = { stand: "站立", run: "跑步" };
  if (!camera && assets.every((asset) => asset.sprint)) poses.sprint = "腾空冲刺";
  choice(pose, "pose", poses, motion ? "run" : "stand");
  s.frame = Number(params.get("frame") ?? 1);
  if (!Number.isInteger(s.frame) || s.frame < 1 || s.frame > 8) throw Error("无效跑姿帧");
  const player = document.createElement("div");
  player.innerHTML =
    '<div class="row playback"><button>上一帧</button><button></button><button>下一帧</button><output></output></div>';
  pose.append(player);
  const [prev, play, next] = player.querySelectorAll("button");
  choice(player, "speed", { 0.5: "0.5×", 1: "1×", 1.5: "1.5×", 2: "2×" }, "1");
  s.play = params.get("play") === "1" || (!params.has("play") && motion && !params.has("frame")) ? 1 : 0;
  prev.onclick = () => change({ frame: ((s.frame + 6) % 8) + 1, play: 0 });
  next.onclick = () => change({ frame: (s.frame % 8) + 1, play: 0 });
  play.onclick = () => change({ play: 1 - s.play, frame: s.frame });
  refresh.push(() => {
    player.hidden = s.pose !== "run";
    play.textContent = s.play ? "暂停" : "播放";
    player.querySelector("output").textContent = s.frame + " / 8";
  });
  if (motion) {
    const bones = document.createElement("label");
    bones.innerHTML = '<input type="checkbox" name="bones"> 显示骨骼';
    const input = bones.firstChild;
    input.checked = params.get("bones") === "1";
    s.bones = Number(input.checked);
    input.onchange = () => change({ bones: Number(input.checked) });
    pose.append(bones);
  }
  const surfaces = group(panel, "表面");
  choice(
    surfaces,
    "surface",
    { clay: "白模", color: "着色", silhouette: "剪影" },
    camera || material ? "color" : "clay",
  );
  const color = document.createElement("input");
  color.type = "color";
  color.setAttribute("aria-label", "主色");
  s.color = params.get("color") ?? "#f63636";
  if (!/^#[a-f0-9]{6}$/i.test(s.color)) throw Error("无效主色");
  color.value = s.color;
  color.oninput = () => change({ color: color.value });
  surfaces.querySelector(".row").append(color);
  refresh.push(() => (color.hidden = s.surface !== "color"));
  s.roughness = 0.32;
  s.light = 2;
  if (material) {
    const gloss = range(surfaces, "roughness", "粗糙度", 0.32, 0.05, 1, 0.01);
    refresh.push(() => (gloss.hidden = s.surface !== "color"));
    range(surfaces, "light", "主光强度", 2, 0, 5, 0.1);
  }
  panel.insertAdjacentHTML(
    "beforeend",
    '<p class="muted">Three.js 实时试算，只影响当前预览。所选版本的烘焙效果见「关卡」和「验收」。</p>',
  );
  const stages = await Promise.all(
    assets.map(async (asset) => {
      const stage = document.createElement("div");
      stage.className = "stage";
      stage.innerHTML = '<strong></strong><canvas aria-label="三维乘客"></canvas><span></span>';
      stage.querySelector("strong").textContent = asset.label;
      root.querySelector(".columns").append(stage);
      const canvas = stage.querySelector("canvas");
      if (!camera) {
        let drag;
        canvas.onpointerdown = (e) => {
          canvas.setPointerCapture(e.pointerId);
          drag = { x: e.clientX, y: e.clientY, head: s.head, yaw: s.yaw };
        };
        canvas.onlostpointercapture = () => (drag = null);
        canvas.onpointermove = (e) => {
          if (!drag) return;
          change({
            head: Math.max(-60, Math.min(90, Math.round(drag.head + (e.clientY - drag.y) * 0.45))),
            yaw: (((Math.round(drag.yaw - (e.clientX - drag.x) * 0.55) % 360) + 540) % 360) - 180,
          });
        };
      }
      return { stage, canvas, draw: await sceneFor(asset, canvas) };
    }),
  );
  const thumbs = [];
  let grids, atlases;
  if (camera) {
    const work = root.querySelector(".work");
    work.insertAdjacentHTML(
      "beforeend",
      '<p class="muted preset-note">整身站姿对照 · 所选各版使用同一镜头。点击角度切换为正交整身站姿。</p><div class="presets"></div><section class="panel proof"><h2>队列对照</h2><div class="columns"></div><p class="muted">每版先显示烘焙图集，再显示实时取景。实时区按相同行距放大展示，隐藏头部仅影响试算。</p></section>',
    );
    for (const angle of presets) {
      const b = document.createElement("button");
      b.textContent = angle + "°";
      b.setAttribute("aria-label", angle + "°");
      b.onclick = () => change({ head: angle, mode: "whole", projection: "ortho", pose: "stand", play: 0 });
      for (const [index, asset] of assets.entries()) {
        const figure = document.createElement("span");
        figure.className = "preset-version";
        const thumb = document.createElement("canvas");
        thumb.width = thumb.height = 150;
        thumb.setAttribute("aria-label", asset.label + "整身站姿 " + angle + "°");
        const label = document.createElement("small");
        label.textContent = asset.label;
        figure.append(thumb, label);
        b.append(figure);
        thumbs.push({ angle, thumb, index });
      }
      work.querySelector(".presets").append(b);
    }
    grids = assets
      .flatMap((asset) => [asset.label + " · 烘焙图集", asset.label + " · 实时试算"])
      .map((title) => {
        const box = document.createElement("div");
        const grid = document.createElement("canvas");
        grid.width = 300;
        grid.height = 128;
        grid.setAttribute("aria-label", title);
        box.append(grid, document.createTextNode(title));
        work.querySelector(".proof .columns").append(box);
        return grid;
      });
    atlases = await Promise.all(assets.map((asset) => tintAtlas(asset, s.color)));
  }
  for (const f of refresh) f();
  let pending = false,
    previous = 0,
    lastColor = s.color;
  function schedule() {
    if (!pending) requestAnimationFrame(render);
    pending = true;
  }
  function render(now) {
    pending = false;
    const playing = s.pose === "run" && s.play;
    if (playing) {
      if (previous && now - previous >= 1000 / (12 * Number(s.speed))) {
        s.frame = (s.frame % 8) + 1;
        player.querySelector("output").textContent = s.frame + " / 8";
        previous = now;
      } else if (!previous) previous = now;
      else {
        schedule();
        return;
      }
      schedule();
    } else previous = 0;
    if (camera) {
      if (lastColor !== s.color) {
        lastColor = s.color;
        const requested = lastColor;
        Promise.all(assets.map((asset) => tintAtlas(asset, requested))).then((next) => {
          if (requested !== s.color) return;
          atlases = next;
          schedule();
        });
      }
      atlases.forEach(
        (atlas, i) =>
          void grid(grids[i * 2], (g, x, y) => drawPassenger(g, atlas, s.pose === "stand" ? 0 : s.frame, x, y, 28)),
      );
      // 所选版本的每个预设都用同一组站姿参数，避免把正式版缩略图误当成候选。
      const thumbKey = JSON.stringify([s.surface, s.color, s.yaw, s.showHead]);
      for (const { angle, thumb, index } of thumbs) {
        const selected = s.mode === "whole" && s.projection === "ortho" && s.head === angle && s.pose === "stand";
        thumb.parentElement.parentElement.classList.toggle("selected", selected);
        thumb.parentElement.parentElement.setAttribute("aria-pressed", String(selected));
        if (thumb.dataset.key === thumbKey) continue;
        thumb.dataset.key = thumbKey;
        const ref = stages[index];
        ref.draw({ ...s, head: angle, mode: "whole", projection: "ortho", pose: "stand", zoom: 1 }, 150, 150);
        const g = thumb.getContext("2d");
        g.clearRect(0, 0, 150, 150);
        g.drawImage(ref.canvas, 0, 0);
      }
    }
    stages.forEach(({ stage, canvas, draw }, i) => {
      const dpr = Math.min(devicePixelRatio, 2);
      const w = Math.round(canvas.clientWidth * dpr),
        h = Math.round(canvas.clientHeight * dpr);
      if (!w || !h) return;
      const size = draw(s, w, h);
      stage.querySelector("span").textContent =
        (s.mode === "split" ? "头 " + s.head + "°　身 " + s.body + "°" : "俯角 " + s.head + "°") +
        "　/　" +
        s.yaw +
        "°";
      if (camera)
        grid(grids[i * 2 + 1], (g, x, y) => {
          const scale = (28 * 1.05 * size) / h;
          g.drawImage(
            canvas,
            x - (w * scale) / 2,
            y - (h * scale) / 2 + (s.mode === "split" ? 2.8 : 0),
            w * scale,
            h * scale,
          );
        });
    });
  }
  new ResizeObserver(schedule).observe(root.querySelector(".columns"));
  render(performance.now());
}
