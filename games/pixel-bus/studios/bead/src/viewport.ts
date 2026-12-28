import { paletteColor } from "../../../src/shared/core/palette.ts";
import { type Cell, editor } from "./editor.ts";
import { el, input } from "./library.ts";
import { highlight } from "./readings.ts";

export function viewport(update: (edit: boolean) => void, mayMove: () => boolean, fork: () => void) {
  const board = el("board"),
    stage = el("stage"),
    box = el("frame"),
    photo = el("photo") as HTMLImageElement;
  const pixels = el("pixels") as HTMLCanvasElement,
    guides = el("guides") as HTMLCanvasElement;
  const context = guides.getContext("2d"),
    paint = pixels.getContext("2d");
  if (!context || !paint) throw Error("无法初始化编辑画布");
  const ctx = context,
    brush = paint;
  let width = 0,
    height = 0,
    w = 0,
    h = 0,
    scale = 1,
    x = 0,
    y = 0,
    zoom = 1,
    factor = 1,
    panX = 0,
    panY = 0,
    left = 0,
    top = 0;
  let isolated: number[] = [];
  let hot: string | undefined, markedRow: number | undefined;
  let hover: Cell | undefined,
    space = false;
  let drag: { id: number; mode: string; x: number; y: number } | undefined;
  const edit = editor(layout, () => update(true));
  const inset = () => (input("ruler").checked ? 28 : 0);
  function draw() {
    const cells = edit.cells();
    pixels.hidden = !cells.length;
    if (!cells.length) return;
    const cols = w / scale;
    pixels.width = cols;
    pixels.height = h / scale;
    cells.forEach((key, i) => {
      if (key === ".") return;
      brush.fillStyle = paletteColor(key).hex;
      brush.fillRect(i % cols, Math.floor(i / cols), 1, 1);
    });
  }
  function overlay() {
    const W = stage.clientWidth,
      H = stage.clientHeight,
      pad = inset(),
      ratio = window.devicePixelRatio;
    if (guides.width !== Math.round(W * ratio) || guides.height !== Math.round(H * ratio)) {
      guides.width = Math.round(W * ratio);
      guides.height = Math.round(H * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (!width) return;
    const a = left + x * factor,
      b = top + y * factor,
      d = scale * factor;
    const cols = w / scale,
      cells = edit.cells();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if (input("codes").checked && cells.length) {
      ctx.font = "bold 11px monospace";
      cells.forEach((key, i) => {
        if (key === ".") return;
        const [r, g, blue] = paletteColor(key).rgb;
        ctx.fillStyle = r * 3 + g * 6 + blue > 1370 ? "#101827" : "white";
        ctx.fillText(key, a + ((i % cols) + 0.5) * d, b + (Math.floor(i / cols) + 0.5) * d);
      });
    }
    if (hot) {
      ctx.fillStyle = "#091022b5";
      cells.forEach((key, i) => {
        if (!hot?.includes(key)) ctx.fillRect(a + (i % cols) * d, b + Math.floor(i / cols) * d, d, d);
      });
    }
    if (markedRow !== undefined) {
      ctx.fillStyle = "#091022aa";
      ctx.fillRect(a, b, w * factor, markedRow * d);
      ctx.fillRect(a, b + (markedRow + 1) * d, w * factor, h * factor - (markedRow + 1) * d);
      ctx.strokeStyle = "#62ffdf";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(a, b + markedRow * d, w * factor, d);
    }
    if (input("locateSingles").checked && isolated.length) {
      ctx.fillStyle = "#10172d99";
      ctx.fillRect(a, b, w * factor, h * factor);
      for (const i of isolated) {
        const u = a + (i % cols) * d,
          v = b + Math.floor(i / cols) * d;
        ctx.clearRect(u, v, d, d);
        ctx.strokeStyle = "#ffdf40";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(u, v, d, d);
      }
    }
    const region = edit.selection();
    if (region) {
      const { from: p, to: q } = region;
      const rx = a + Math.min(p.x, q.x) * d,
        ry = b + Math.min(p.y, q.y) * d,
        rw = (Math.abs(p.x - q.x) + 1) * d,
        rh = (Math.abs(p.y - q.y) + 1) * d;
      ctx.strokeStyle = "#162337";
      ctx.lineWidth = 2;
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.strokeStyle = "#fff";
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.setLineDash([]);
    }
    let note =
      edit.mode() !== "frame"
        ? "滚轮缩放 · 空格拖动"
        : width === w && height === h
          ? "已覆盖整图 · 无移动余量"
          : "拖框取景 · 方向键微调";
    if (hover) {
      const p = local(hover);
      const color = p && cells[p.y * cols + p.x];
      highlight(color, p?.y);
      note =
        `原图 ${hover.x}, ${hover.y}` +
        (p ? `　格 ${p.x}, ${p.y}` : "") +
        (color ? `　${color === "." ? "空格" : color + " " + paletteColor(color).title}` : "");
      if (p) {
        const px = a + p.x * d,
          py = b + p.y * d;
        ctx.fillStyle = "#ffffff2b";
        ctx.fillRect(px, b, d, h * factor);
        ctx.fillRect(a, py, w * factor, d);
        ctx.lineWidth = 3;
        ctx.strokeStyle = "#132131";
        ctx.strokeRect(px, py, d, d);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = "#fff";
        ctx.strokeRect(px, py, d, d);
      }
    }
    if (!hover) highlight();
    el("cursor").textContent = note;
    if (!pad) return;
    ctx.font = "11px ui-monospace,monospace";
    ctx.fillStyle = "#182131";
    ctx.fillRect(0, 0, W, pad);
    ctx.fillRect(0, 0, pad, H);
    const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find((n) => factor * n >= 32) ?? 1000;
    function axis(
      horizontal: boolean,
      origin: number,
      n: number,
      start: number,
      span: number,
      mark: number | undefined,
    ) {
      const len = horizontal ? W : H;
      ctx.fillStyle = "#28504f";
      const lo = Math.max(pad, origin + start * factor),
        hi = Math.min(len, origin + (start + span) * factor);
      if (hi > lo) {
        if (horizontal) ctx.fillRect(lo, 0, hi - lo, pad);
        else ctx.fillRect(0, lo, pad, hi - lo);
      }
      const tick = factor >= 4 ? 1 : Math.max(1, Math.floor(step / 5));
      for (let i = 0; i < n; i += tick) {
        const z = origin + (i + 0.5) * factor;
        if (z < pad || z > len) continue;
        const major = i % step === 0,
          k = major ? 7 : 3;
        ctx.fillStyle = major ? "#cee3f6" : "#78909f";
        if (horizontal) ctx.fillRect(z, pad - k, 1, k);
        else ctx.fillRect(pad - k, z, k, 1);
        if (major && z >= pad + 4 && (mark === undefined || Math.abs(mark - i) * factor > (horizontal ? 28 : 18)))
          ctx.fillText(String(i), horizontal ? z : 11, horizontal ? 11 : z);
      }
      if (mark !== undefined) {
        const z = origin + (mark + 0.5) * factor;
        ctx.fillStyle = "#58f1ce";
        if (horizontal) ctx.fillRect(z - 15, 0, 30, pad);
        else ctx.fillRect(0, z - 10, pad, 20);
        ctx.fillStyle = "#102a34";
        ctx.fillText(String(mark), horizontal ? z : 14, horizontal ? 14 : z);
      }
    }
    axis(true, left, width, x, w, hover?.x);
    axis(false, top, height, y, h, hover?.y);
  }
  function layout() {
    if (!width) return;
    const W = stage.clientWidth - inset(),
      H = stage.clientHeight - inset();
    const fit = Math.min((W - 32) / width, (H - 32) / height);
    factor = Math.max(0.01, (fit >= 1 ? Math.floor(fit) : fit) * zoom);
    const limit = (v: number, span: number) => Math.max(24 - span / 2, Math.min(span / 2 - 24, v));
    panX = limit(panX, W + width * factor);
    panY = limit(panY, H + height * factor);
    left = Math.round(inset() + (W - width * factor) / 2 + panX);
    top = Math.round(inset() + (H - height * factor) / 2 + panY);
    board.style.cssText = `left:${left}px;top:${top}px;width:${width * factor}px;height:${height * factor}px`;
    box.style.cssText = `left:${x * factor}px;top:${y * factor}px;width:${w * factor}px;height:${h * factor}px;--cell:${scale * factor}px`;
    board.classList.toggle("lines", input("grid").checked && scale * factor >= 5);
    el("fit").textContent = zoom === 1 ? "适应" : `${Math.round(zoom * 100)}%`;
    if (scale * factor < 12) input("codes").checked = false;
    draw();
    overlay();
  }
  function place(u: number, v: number, force = false) {
    const nx = Math.max(0, Math.min(width - w, Math.round(u))),
      ny = Math.max(0, Math.min(height - h, Math.round(v)));
    if (!force && nx === x && ny === y) {
      input("x").value = String(x);
      input("y").value = String(y);
      return;
    }
    if (!mayMove()) {
      input("x").value = String(x);
      input("y").value = String(y);
      return;
    }
    if (edit.dirty()) fork();
    hot = undefined;
    markedRow = undefined;
    x = nx;
    y = ny;
    input("x").value = String(x);
    input("y").value = String(y);
    edit.reset([]);
    update(false);
  }
  const center = () => place((width - w) / 2, (height - h) / 2);
  function setFrame(a: number, b: number, s: number, reset = false) {
    const cx = reset ? width / 2 : x + w / 2,
      cy = reset ? height / 2 : y + h / 2;
    w = a * s;
    h = b * s;
    scale = s;
    input("x").max = String(width - w);
    input("y").max = String(height - h);
    box.hidden = w > width || h > height;
    el("windowSize").textContent = `${w} × ${h} px`;
    place(cx - w / 2, cy - h / 2, true);
  }
  function source(url: string, iw: number, ih: number) {
    edit.reset([]);
    width = iw;
    height = ih;
    zoom = 1;
    panX = panY = 0;
    drag = hover = undefined;
    photo.src = url;
    board.hidden = false;
    el("empty").hidden = true;
    el("dimensions").textContent = `${width} × ${height} px`;
  }
  function local(p: Cell) {
    if (box.hidden || p.x < x || p.x >= x + w || p.y < y || p.y >= y + h) return;
    return { x: Math.floor((p.x - x) / scale), y: Math.floor((p.y - y) / scale) };
  }
  function point(e: PointerEvent) {
    const r = stage.getBoundingClientRect();
    return { x: (e.clientX - r.left - left) / factor, y: (e.clientY - r.top - top) / factor };
  }
  el("center").onclick = center;
  input("x").onchange = input("y").onchange = () => place(Number(input("x").value), Number(input("y").value));
  stage.onpointerdown = (e) => {
    if (!width || drag || e.button > 1) return;
    const bounds = stage.getBoundingClientRect();
    if (e.clientX - bounds.left < inset() || e.clientY - bounds.top < inset()) return;
    e.preventDefault();
    if (!box.hidden) box.focus({ preventScroll: true });
    const mode = space || e.button === 1 ? "pan" : edit.mode();
    const p = point(e),
      cell = local(p);
    if (mode === "pan") drag = { id: e.pointerId, mode, x: e.clientX - panX, y: e.clientY - panY };
    else if (mode === "frame") {
      if (box.hidden || p.x < 0 || p.y < 0 || p.x >= width || p.y >= height) return;
      drag = { id: e.pointerId, mode, x: cell ? p.x - x : w / 2, y: cell ? p.y - y : h / 2 };
      if (!cell) place(p.x - w / 2, p.y - h / 2);
    } else if (cell) {
      drag = { id: e.pointerId, mode, x: 0, y: 0 };
      edit.down(cell);
    }
    if (drag) stage.setPointerCapture(e.pointerId);
  };
  stage.onpointermove = (e) => {
    const p = point(e);
    hover =
      p.x >= 0 && p.x < width && p.y >= 0 && p.y < height ? { x: Math.floor(p.x), y: Math.floor(p.y) } : undefined;
    if (!drag || drag.id !== e.pointerId) {
      overlay();
      return;
    }
    if (drag.mode === "pan") {
      panX = e.clientX - drag.x;
      panY = e.clientY - drag.y;
      hover = undefined;
      layout();
    } else if (drag.mode === "frame") {
      const a = Math.max(0, Math.min(width - w, Math.round(p.x - drag.x)));
      const b = Math.max(0, Math.min(height - h, Math.round(p.y - drag.y)));
      if (a !== x || b !== y) place(a, b);
      else overlay();
    } else if (drag.mode !== "pick") {
      const cell = local(p);
      if (cell) edit.move(cell);
    }
  };
  stage.onpointerleave = () => {
    hover = undefined;
    overlay();
  };
  stage.onlostpointercapture = () => {
    drag = undefined;
    edit.end();
  };
  box.onkeydown = (e) => {
    if (edit.mode() !== "frame") return;
    if (e.key === "Enter") center();
    if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    place(
      x + Number(e.key === "ArrowRight") - Number(e.key === "ArrowLeft"),
      y + Number(e.key === "ArrowDown") - Number(e.key === "ArrowUp"),
    );
  };
  function magnify(next: number, u = stage.clientWidth / 2, v = stage.clientHeight / 2) {
    if (!width) return;
    const z = Math.min(Math.max(8, (zoom * 24) / (scale * factor)), Math.max(0.5, next));
    panX += (u - left - (width * factor) / 2) * (1 - z / zoom);
    panY += (v - top - (height * factor) / 2) * (1 - z / zoom);
    zoom = z;
    layout();
  }
  stage.addEventListener(
    "wheel",
    (e) => {
      if (!width) return;
      e.preventDefault();
      if (drag) return;
      const r = stage.getBoundingClientRect();
      magnify(zoom * (e.deltaY > 0 ? 0.8 : 1.25), e.clientX - r.left, e.clientY - r.top);
    },
    { passive: false },
  );
  const resetZoom = () => {
    zoom = 1;
    panX = panY = 0;
    hover = undefined;
    layout();
  };
  stage.ondblclick = () => {
    if (edit.mode() === "pan" || edit.mode() === "frame") resetZoom();
  };
  el("plus").onclick = () => magnify(zoom * 1.25);
  el("minus").onclick = () => magnify(zoom / 1.25);
  el("fit").onclick = resetZoom;
  input("grid").onchange = input("ruler").onchange = layout;
  input("codes").onchange = () => {
    if (input("codes").checked && scale * factor < 12) magnify((zoom * 14) / (scale * factor));
    else layout();
  };
  window.addEventListener("keydown", (e) => {
    if (
      e.code === "Space" &&
      !document.querySelector("dialog[open]") &&
      !(e.target as HTMLElement).closest("input,select,textarea") &&
      (stage.matches(":hover") || e.target === box)
    ) {
      e.preventDefault();
      space = true;
      stage.classList.add("hand");
    }
  });
  const release = () => {
    space = false;
    stage.classList.remove("hand");
  };
  window.addEventListener("keyup", (e) => {
    if (e.code === "Space") release();
  });
  window.addEventListener("blur", release);
  new ResizeObserver(layout).observe(stage);
  function focus(key?: string, row?: number) {
    hot = key;
    markedRow = row;
    overlay();
  }
  input("locateSingles").onchange = overlay;
  function markSingles(indices: number[]) {
    isolated = indices;
    overlay();
  }
  return { place, setFrame, source, edit, focus, markSingles, coords: () => ({ x, y }) };
}
