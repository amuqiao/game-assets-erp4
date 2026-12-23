import { drawPassenger, pitch, tintAtlas } from "./atlas.js";
import { mountFinish } from "./finish.js";

const colors = ["#fb292f", "#171521", "#54b884", "#eee8d8"];
const patterns = {
  sprout: [
    ".............",
    "....GG.GG....",
    "...GGGGGGG...",
    "....GGGGG....",
    "......G......",
    "..RR..G..RR..",
    ".RRRR.G.RRRR.",
    "..RRR.G.RRR..",
    "...RRRRRRR...",
    "....RRRRR....",
    ".....RRR.....",
    ".............",
  ],
  cutout: [
    "...RRRRRRR...",
    "..RRRRRRRRR..",
    ".RRRKKKKKRRR.",
    ".RRRKKKKKRRR.",
    ".RRRKKKKKRRR.",
    ".RR.......RR.",
    ".....KKK.....",
    ".....KKK.....",
    "......K......",
    ".............",
  ],
};
const palette = { R: colors[0], K: colors[1], G: colors[2], W: colors[3] };
const font = '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
const journey = { distance: 220, normal: 72, boost: 108, stride: 10 };

function number(params, key, initial, min, max) {
  if (!params.has(key)) return initial;
  const value = Number(params.get(key));
  if (!Number.isFinite(value) || value < min || value > max) throw Error("Invalid " + key);
  return value;
}
function choice(params, key, initial, values) {
  const value = params.get(key) ?? initial;
  if (!values.includes(value)) throw Error("Invalid " + key);
  return value;
}
function surface(canvas, width, height, smooth = true) {
  const scale = Math.min(devicePixelRatio || 1, 2);
  if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
  }
  const context = canvas.getContext("2d");
  if (!context) throw Error("Canvas 2D unavailable");
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.clearRect(0, 0, width, height);
  context.imageSmoothingEnabled = smooth;
  return context;
}
function canvas(label, className) {
  const element = document.createElement("canvas");
  element.className = className;
  element.setAttribute("role", "img");
  element.setAttribute("aria-label", label);
  return element;
}

export async function mount(root, ctx) {
  if (!ctx.assets.length || ctx.assets.length > 2) throw Error("Expected one or two passenger assets");
  if (ctx.params.get("finish") === "1") return mountFinish(root, ctx);
  const state = {
    pattern: choice(ctx.params, "levelPattern", "cutout", Object.keys(patterns)),
    cell: number(ctx.params, "levelCell", 9, 6, 18),
    frame: number(ctx.params, "levelFrame", 0, 0, 8),
    color: choice(ctx.params, "levelColor", colors[0], colors),
    time: number(ctx.params, "levelTime", 0, 0, 4),
    speed: choice(ctx.params, "levelSpeed", "1", ["0.25", "0.5", "1"]),
    playing:
      choice(ctx.params, "levelPlay", matchMedia("(prefers-reduced-motion: reduce)").matches ? "0" : "1", [
        "0",
        "1",
      ]) === "1",
  };
  if (!Number.isInteger(state.frame)) throw Error("Invalid levelFrame");
  root.innerHTML = `
    <section class="panel level-controls">
      <div class="level-heading"><div><h2>关卡中的小人</h2><p class="muted">使用原始九帧图集，未叠加关卡曲面材质。先看前排、缺口和独立轮廓，再看跑步。</p></div><a class="level-tag" href="?finish=1&version=baseline&skin=${ctx.params.get("skin") || "default"}">密排材质 A–D →</a></div>
      <div class="level-options">
        <fieldset><legend>密排图案</legend><div class="row"><button type="button" data-level-pattern="cutout">缺口与前排</button><button type="button" data-level-pattern="sprout">小芽</button></div></fieldset>
        <label class="level-range">格宽 <output id="level-cell-value"></output><input id="level-cell" type="range" min="6" max="18" step="0.5" value="${state.cell}"></label>
        <fieldset><legend>单人颜色</legend><div class="row">${colors.map((color, i) => `<button type="button" class="level-swatch" data-level-color="${color}" aria-label="${["红色", "近黑色", "绿色", "米白色"][i]}" style="--swatch:${color}"></button>`).join("")}</div></fieldset>
      </div>
      <p class="muted level-small">实际尺寸以 390 宽设计画面为基准，小屏会等比适配。放大区用于检查轮廓和遮挡，最终以 Cocos 实机为准。</p>
    </section>
    <section class="level-versions" aria-label="乘客图集版本对照"></section>
    <section class="panel level-controls">
      <div class="level-heading"><div><h2>站姿与八帧步态</h2><p class="muted">手动选帧，检查双脚交替和手臂轮廓。</p></div><output id="level-frame-value"></output></div>
      <div class="row level-frame-controls"><button type="button" id="level-stand">站立</button><button type="button" id="level-previous" aria-label="上一张步态帧">上一帧</button><input id="level-frame" aria-label="选择站立或跑步帧" type="range" min="0" max="8" step="1" value="${state.frame}"><button type="button" id="level-next" aria-label="下一张步态帧">下一帧</button></div>
      <div class="level-versions level-singles" aria-label="独立乘客帧对照"></div>
    </section>
    <section class="panel level-controls">
      <div class="level-heading"><div><h2>同距离，常速与加速</h2><p class="muted">常速 72、加速 108 设计单位／秒。走过相同距离时使用相同步态。</p></div><output id="level-elapsed"></output></div>
      <div class="row level-play-controls"><button type="button" id="level-play"></button><button type="button" id="level-step">步进一步</button><button type="button" id="level-replay">重新开始</button><label>审阅速度 <select id="level-speed"><option value="1">1×</option><option value="0.5">0.5×</option><option value="0.25">0.25×</option></select></label></div>
      <div class="level-versions level-lanes" aria-label="常速与加速对照"></div>
      <p class="muted level-small">直线路径只用于比较动作节奏，角色已放大。循环终点为 220 个设计单位，两者到达后短暂停留并一起重新出发。</p>
    </section>`;
  const models = await Promise.all(
    ctx.assets.map(async (asset) => ({
      asset,
      atlases: new Map(await Promise.all(colors.map(async (color) => [color, await tintAtlas(asset, color)]))),
    })),
  );
  let disposed = false;
  let animation = 0;
  let previous = 0;
  const views = models.map(({ asset, atlases }) => {
    const figure = document.createElement("article");
    figure.className = "panel level-figure";
    const label = document.createElement("h3");
    label.textContent = asset.label;
    const actual = canvas(asset.label + "，实际尺寸静止密排", "level-actual");
    const enlarged = canvas(asset.label + "，三倍放大静止密排", "level-enlarged");
    const detail = document.createElement("div");
    detail.className = "level-detail";
    detail.tabIndex = 0;
    detail.setAttribute("aria-label", asset.label + "，放大密排，可横向滚动");
    detail.append(enlarged);
    figure.append(label, caption("实际尺寸"), actual, caption("三倍放大 · 横向滚动检查边缘"), detail);
    root.querySelector(".level-versions").append(figure);
    const single = canvas(asset.label + "，独立乘客步态", "level-single");
    const singleWrap = document.createElement("div");
    singleWrap.className = "level-single-wrap";
    const singleLabel = caption(asset.label);
    singleWrap.append(singleLabel, single);
    root.querySelector(".level-singles").append(singleWrap);
    const lanes = canvas(asset.label + "，常速与加速直线对比", "level-lane");
    const laneWrap = document.createElement("div");
    laneWrap.className = "level-lane-wrap";
    laneWrap.append(caption(asset.label), lanes);
    root.querySelector(".level-lanes").append(laneWrap);
    return { atlases, actual, enlarged, single, lanes };
  });
  function caption(text) {
    const p = document.createElement("p");
    p.className = "level-caption";
    p.textContent = text;
    return p;
  }
  function save(values) {
    ctx.set(values);
  }
  function pattern(context, view, cell, width, height) {
    const rows = patterns[state.pattern];
    const startX = (width - rows[0].length * cell) / 2;
    const startY = (height - ((rows.length - 1) * pitch + 1.8) * cell) / 2 + cell / 2;
    for (let y = 0; y < rows.length; y++)
      for (let x = 0; x < rows[y].length; x++) {
        const color = palette[rows[y][x]];
        if (color)
          drawPassenger(
            context,
            view.atlases.get(color),
            0,
            startX + (x + 0.5) * cell,
            startY + y * cell * pitch,
            cell,
          );
      }
  }
  function drawStatic() {
    for (const view of views) {
      pattern(surface(view.actual, 390, 216), view, state.cell, 390, 216);
      const cell = state.cell * 3;
      const width = Math.max(390, patterns[state.pattern][0].length * cell + cell * 2);
      const height = Math.max(200, patterns[state.pattern].length * cell * pitch + cell * 2.5);
      view.enlarged.style.width = width + "px";
      view.enlarged.style.height = height + "px";
      pattern(surface(view.enlarged, width, height), view, cell, width, height);
      const context = surface(view.single, 390, 170);
      const atlas = view.atlases.get(state.color);
      drawPassenger(context, atlas, state.frame, 87, 82, state.cell);
      drawPassenger(context, atlas, state.frame, 258, 72, 65);
      context.font = "12px " + font;
      context.fillStyle = "#546e69";
      context.textAlign = "center";
      context.fillText("实际尺寸", 87, 150);
      context.fillText("放大轮廓", 258, 150);
    }
    root.querySelector("#level-cell-value").textContent = state.cell + " 设计单位";
    root.querySelector("#level-frame-value").textContent = state.frame ? "跑步 " + state.frame + " / 8" : "站立";
    root.querySelector("#level-frame").value = state.frame;
    root.querySelector("#level-stand").setAttribute("aria-pressed", String(state.frame === 0));
    root.querySelectorAll("[data-level-pattern]").forEach((button) => {
      const selected = button.dataset.levelPattern === state.pattern;
      button.classList.toggle("active", selected);
      button.setAttribute("aria-pressed", String(selected));
    });
    root.querySelectorAll("[data-level-color]").forEach((button) => {
      const selected = button.dataset.levelColor === state.color;
      button.classList.toggle("active", selected);
      button.setAttribute("aria-pressed", String(selected));
    });
  }
  function drawLanes() {
    for (const view of views) {
      const context = surface(view.lanes, 390, 230);
      context.font = "12px " + font;
      const atlas = view.atlases.get(state.color);
      for (const [index, rate] of [journey.normal, journey.boost].entries()) {
        const y = 66 + index * 110;
        const distance = Math.min(journey.distance, state.time * rate);
        const arrived = distance >= journey.distance;
        const frame = arrived || state.time === 0 ? 0 : (Math.floor((distance / journey.stride) * 8) % 8) + 1;
        context.fillStyle = "#3d6158";
        context.textAlign = "left";
        context.fillText(index ? "限时加速 · 1.5×" : "常速 · 1×", 22, y - 43);
        context.textAlign = "right";
        context.fillText(arrived ? "已到达" : Math.floor(distance) + " / 220", 368, y - 43);
        context.strokeStyle = "#c5d3cc";
        context.lineWidth = 1;
        context.beginPath();
        context.moveTo(31, y + 23);
        context.lineTo(359, y + 23);
        context.stroke();
        for (let mark = 0; mark <= 11; mark++) {
          const x = 31 + (mark * 328) / 11;
          context.beginPath();
          context.moveTo(x, y + 20);
          context.lineTo(x, y + 26);
          context.stroke();
        }
        drawPassenger(context, atlas, frame, 31 + (distance / journey.distance) * 328, y, 28);
      }
    }
    root.querySelector("#level-elapsed").textContent = state.time.toFixed(2) + " s";
    const play = root.querySelector("#level-play");
    play.textContent = state.playing ? "暂停" : "播放";
    play.setAttribute("aria-pressed", String(state.playing));
  }
  function setFrame(frame) {
    state.frame = (frame + 9) % 9;
    save({ levelFrame: state.frame });
    drawStatic();
  }
  root.querySelectorAll("[data-level-pattern]").forEach((button) => {
    button.onclick = () => {
      state.pattern = button.dataset.levelPattern;
      save({ levelPattern: state.pattern });
      drawStatic();
    };
  });
  root.querySelectorAll("[data-level-color]").forEach((button) => {
    button.onclick = () => {
      state.color = button.dataset.levelColor;
      save({ levelColor: state.color });
      drawStatic();
      drawLanes();
    };
  });
  root.querySelector("#level-cell").oninput = (event) => {
    state.cell = Number(event.target.value);
    save({ levelCell: state.cell });
    drawStatic();
  };
  root.querySelector("#level-frame").oninput = (event) => setFrame(Number(event.target.value));
  root.querySelector("#level-stand").onclick = () => setFrame(0);
  root.querySelector("#level-previous").onclick = () => setFrame(state.frame - 1);
  root.querySelector("#level-next").onclick = () => setFrame(state.frame + 1);
  root.querySelector("#level-speed").value = state.speed;
  root.querySelector("#level-speed").onchange = (event) => {
    state.speed = event.target.value;
    save({ levelSpeed: state.speed });
  };
  root.querySelector("#level-play").onclick = () => {
    state.playing = !state.playing;
    save({ levelPlay: state.playing ? 1 : 0, levelTime: state.time.toFixed(4) });
    previous = 0;
    drawLanes();
  };
  root.querySelector("#level-step").onclick = () => {
    state.playing = false;
    state.time = Math.min(4, state.time + journey.stride / journey.normal / 8);
    save({ levelPlay: 0, levelTime: state.time.toFixed(4) });
    drawLanes();
  };
  root.querySelector("#level-replay").onclick = () => {
    state.time = 0;
    save({ levelTime: 0 });
    drawLanes();
  };
  const resize = new ResizeObserver(() => {
    if (!disposed) {
      drawStatic();
      drawLanes();
    }
  });
  resize.observe(root);
  const visible = () => {
    previous = 0;
  };
  document.addEventListener("visibilitychange", visible);
  function animate(now) {
    if (disposed) return;
    animation = requestAnimationFrame(animate);
    const delta = previous ? Math.min(0.1, (now - previous) / 1000) : 0;
    previous = now;
    if (!state.playing || document.hidden) return;
    state.time += delta * Number(state.speed);
    if (state.time > 4) state.time = 0;
    drawLanes();
  }
  drawStatic();
  drawLanes();
  animation = requestAnimationFrame(animate);
  root.dataset.levelReady = "true";
  return () => {
    disposed = true;
    cancelAnimationFrame(animation);
    resize.disconnect();
    document.removeEventListener("visibilitychange", visible);
  };
}
