// 使用验收时冻结的样图与着色片段。在目标像素密度下先采样、再染色和混合。
import * as T from "three";
import { image, pitch } from "./atlas.js";
import { passengerAtlasSpec, passengerCoverage, passengerSize } from "./preview.js";
import samples from "./samples.json";

const { scenes, board: area, effect } = samples;
const EMPTY = ".";
const labels = ["A　原版", "B　修正暗边", "C　圆角与柔光", "D　反光与覆盖"];
const colors = ["#ffffff", "#fb292f", "#32b3ff", "#171521"];
const coverages = [1.05, 1.08, 1.1];
const width = 360;
const height = 408;

async function sampler(url) {
  const texture = new T.Texture(await image(url));
  texture.flipY = false;
  texture.generateMipmaps = false;
  texture.minFilter = T.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

async function painter(asset) {
  const [drive, shine] = await Promise.all([sampler(asset.drive), sampler(asset.shine)]);
  const dome = asset.dome ? await sampler(asset.dome) : null;
  const renderer = new T.WebGLRenderer();
  renderer.setPixelRatio(2);
  renderer.setClearColor(0xabb4bf);
  const camera = new T.Camera();
  const material = new T.ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      drive: { value: drive },
      shine: { value: shine },
      stepId: { value: 0 },
      viewSize: { value: new T.Vector2() },
      columns: { value: passengerAtlasSpec.count },
    },
    vertexShader: `
      attribute vec3 paint;
      varying vec3 tint;
      varying vec2 at;
      uniform vec2 viewSize;
      void main(){
        at=uv;
        tint=paint;
        gl_Position=vec4((position.xy/viewSize*2.-1.)*vec2(1.,-1.),0.,1.);
      }`,
    fragmentShader: `
      uniform sampler2D drive, shine;
      uniform int stepId;
      uniform float columns;
      varying vec2 at;
      varying vec3 tint;
      ${effect}
      void main(){
        vec2 localUV=vec2(fract(at.x*columns),at.y);
        vec2 p=localUV*vec2(48.,60.);
        vec4 ink=texture2D(drive,at);
        float glint=texture2D(shine,localUV).a;
        if(stepId>=1) ink=capEdge(ink,p);
        if(stepId>=2) ink=capShape(ink,p);
        if(stepId>=3) glint=capGloss(glint,p);
        gl_FragColor=vec4(mix(ink.rgb*tint,vec3(1.),glint),ink.a);
      }`,
  });
  return {
    draw(canvas, id, h, coverage, trial, populate) {
      material.uniforms.drive.value = trial && id >= 2 ? dome : drive;
      const positions = [],
        uvs = [],
        paints = [];
      function sprite(x, y, cell, color, frame = 0) {
        const size = passengerSize(cell, asset.headWidth, id === 3 ? coverage : 1.05);
        const rgb = new T.Color().setHex(parseInt(color.slice(1), 16), T.LinearSRGBColorSpace);
        for (const [u, v] of [
          [0, 0],
          [0, 1],
          [1, 0],
          [1, 0],
          [0, 1],
          [1, 1],
        ]) {
          positions.push(x + (u - 0.5) * size.width, y + (v - 0.5) * size.height + (cell * 1.25) / 9, 0);
          uvs.push((frame + u) / passengerAtlasSpec.count, v);
          paints.push(rgb.r, rgb.g, rgb.b);
        }
      }
      populate(sprite);
      const geometry = new T.BufferGeometry();
      geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
      geometry.setAttribute("uv", new T.Float32BufferAttribute(uvs, 2));
      geometry.setAttribute("paint", new T.Float32BufferAttribute(paints, 3));
      const mesh = new T.Mesh(geometry, material);
      mesh.frustumCulled = false;
      material.uniforms.stepId.value = id;
      material.uniforms.viewSize.value.set(width, h);
      renderer.setSize(width, h, false);
      renderer.render(mesh, camera);
      canvas.width = width * 2;
      canvas.height = h * 2;
      canvas.getContext("2d").drawImage(renderer.domElement, 0, 0);
      geometry.dispose();
    },
    dispose() {
      drive.dispose();
      dome?.dispose();
      shine.dispose();
      material.dispose();
      renderer.dispose();
    },
  };
}

export async function mountFinish(root, ctx) {
  const head = ctx.params.get("headModel") ?? "game";
  if (head !== "game" && !(head === "dome" && ctx.baseline.dome)) throw Error("Missing dome trial");
  const art = Number(ctx.params.get("art") ?? 2);
  const cover = Number(ctx.params.get("cover") ?? passengerCoverage);
  if (!Number.isInteger(art) || !scenes[art - 1] || !coverages.includes(cover)) throw Error("Invalid finish sample");
  root.innerHTML = `
    <section class="panel level-controls">
      <div class="level-heading"><h2>同一幅画，四种材质</h2><span class="level-tag">WebGL · 2×</span></div>
      <p class="muted">前三组固定覆盖 105%。D 组可调头宽，格距和人数始终不变。上方看单人和同色接缝，下方看完整画作。</p>
      <div class="row finish-options">
        <label>画作 <select id="finish-art">${scenes.map((_, i) => `<option value="${i + 1}">样图 ${i + 1}</option>`).join("")}</select></label>
        <label>D 组覆盖 <select id="finish-cover">${coverages.map((value) => `<option value="${value}">${Math.round(value * 100)}%${value === passengerCoverage ? " · 游戏" : ""}</option>`).join("")}</select></label>
        <label>C、D 头型 <select id="finish-head">
          <option value="game">游戏图集</option>
          ${ctx.baseline.dome ? '<option value="dome">鼓面重烘 · 试样</option>' : ""}
        </select></label>
        <button id="finish-play">看起跑</button>
        <button id="finish-stand">回到站姿</button>
      </div>
    </section>
    <details class="panel finish-geometry">
      <summary>画作比例对照 · <span id="finish-size"></span></summary>
      <div class="finish-grid">
        <article><h3>原稿 · 方格</h3><canvas aria-label="方格原稿"></canvas></article>
        <article><h3>局内 · 行列距投影</h3><canvas aria-label="行列距投影"></canvas></article>
        <article><h3>局内 · D 组小人</h3><canvas aria-label="小人画作"></canvas></article>
      </div>
    </details>
    <section class="finish-grid">${labels
      .map(
        (name, i) => `<article class="panel level-figure">
      <h3>${name}</h3><canvas aria-label="${name} · 单人和密排"></canvas><canvas aria-label="${name} · 完整画作" data-board="${i}"></canvas>
    </article>`,
      )
      .join("")}</section>`;
  const gpu = await painter(ctx.baseline);
  const select = root.querySelector("#finish-art");
  const coverage = root.querySelector("#finish-cover");
  const model = root.querySelector("#finish-head");
  model.value = head;
  select.value = art;
  coverage.value = cover;
  const views = [...root.querySelectorAll("section.finish-grid article")].map((card) =>
    card.querySelectorAll("canvas"),
  );
  function draw(samplesOnly = false) {
    const { rows, palette, width: cols, height: lines, grid } = scenes[Number(select.value) - 1];

    const left = (width - area.width) / 2 + grid.x - area.x;
    const top = (height - area.height) / 2 + grid.y - area.y;
    function occupied(drawCell) {
      rows.forEach(
        (row, y) =>
          void [...row].forEach((key, x) => {
            if (key !== EMPTY) drawCell(x, y, palette[key]);
          }),
      );
    }
    views.forEach(([sample, board], i) => {
      const trial = model.value === "dome";
      if (!samplesOnly)
        gpu.draw(board, i, height, Number(coverage.value), trial, (sprite) => {
          occupied((x, y, color) =>
            sprite(left + (x + 0.5) * grid.cell, top + (y + 0.5) * grid.pitch, grid.cell, color),
          );
        });
      gpu.draw(sample, i, 99, Number(coverage.value), trial, (sprite) => {
        for (let y = 0; y < 5; y++)
          for (let x = 0; x < 12; x++) {
            if (y > 2 && (x === 4 || x === 5)) continue;
            if (frame && x === 4 && y === 2) continue;
            sprite(112 + x * 20, 13 + y * 20 * pitch, 20, colors[Math.floor(x / 3)]);
          }
        if (frame) sprite(192, 46 + frame * 4, 20, colors[1], frame);
        sprite(45, 38, 58, colors[1], frame);
      });
    });
    if (samplesOnly) return;
    root.querySelector("#finish-size").textContent =
      `${cols} × ${lines} 格 · 列距 ${grid.cell.toFixed(2)} · 行距 ${grid.pitch.toFixed(2)}`;
    const [raw, projected, final] = root.querySelectorAll(".finish-geometry canvas");
    for (const canvas of [raw, projected, final]) {
      canvas.width = width * 2;
      canvas.height = height * 2;
      const c = canvas.getContext("2d");
      if (canvas === final) {
        c.drawImage(views[3][1], 0, 0);
        continue;
      }
      c.fillStyle = "#abb4bf";
      c.fillRect(0, 0, canvas.width, canvas.height);
      const square = Math.min(grid.cell, area.height / lines);
      const dx = canvas === raw ? square : grid.cell;
      const dy = canvas === raw ? square : grid.pitch;
      const column = (x) => Math.round(width + (2 * x - cols) * dx);
      const row = (y) => Math.round(height + (2 * y - lines) * dy);
      occupied((x, y, color) => {
        c.fillStyle = color;
        c.fillRect(column(x), row(y), column(x + 1) - column(x), row(y + 1) - row(y));
      });
    }
  }
  let frame = 0,
    timer;
  const play = root.querySelector("#finish-play");
  function stop() {
    clearInterval(timer);
    timer = undefined;
    play.textContent = "看起跑";
  }
  play.onclick = () => {
    if (timer) return stop();
    play.textContent = "暂停";
    timer = setInterval(() => {
      frame = (frame + 1) % passengerAtlasSpec.count;
      draw(true);
    }, 110);
  };
  root.querySelector("#finish-stand").onclick = () => {
    stop();
    frame = 0;
    draw(true);
  };
  select.onchange =
    coverage.onchange =
    model.onchange =
      () => {
        ctx.set({ art: select.value, cover: coverage.value, headModel: model.value });
        draw();
      };
  draw();
  window.addEventListener("pagehide", (event) => {
    stop();
    if (!event.persisted) gpu.dispose();
  });
}
