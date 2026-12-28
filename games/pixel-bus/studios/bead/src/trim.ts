import { SIZE_PRESETS } from "../../../src/shared/sizes.ts";

import { type Prepared, resolution } from "./trim-output.ts";
import type { Rect } from "./work-image.ts";

const element = (id: string) => document.getElementById(id) as HTMLElement;
const field = (id: string) => element(id) as HTMLInputElement;
const ratio = element("ratio") as HTMLSelectElement;
for (const value of ["1:1", "4:3", "3:4", "3:2", "2:3", "16:9", "9:16", "5:4", "4:5"]) {
  element("commonRatios").append(new Option(value, value));
}
for (const p of SIZE_PRESETS)
  element("gameRatios").append(new Option(`关卡比例 ${p.width}:${p.height}`, `${p.width}:${p.height}`));
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(n)));

// 在原文件坐标中选区。只用缩略画布显示，输出直接从原始位图截取一次。
export function trim(
  bitmap: ImageBitmap,
  file: File,
  photo: boolean,
  previous?: Rect,
  registered = false,
  previousLimit?: number,
): Promise<Prepared | null> {
  const { width: W, height: H } = bitmap;
  const dialog = element("cropDialog") as HTMLDialogElement,
    area = element("trimArea"),
    box = element("trimBox");
  const image = element("trimImage") as HTMLCanvasElement;
  const ctx = image.getContext("2d");
  if (!ctx) throw Error("无法预览原图");
  const stage = element("trimStage");
  const fitPreview = () => {
    const zoom = Math.min(stage.clientWidth / W, stage.clientHeight / H);
    image.width = Math.max(1, Math.round(W * zoom));
    image.height = Math.max(1, Math.round(H * zoom));
    area.style.width = image.width + "px";
    area.style.height = image.height + "px";
    ctx.imageSmoothingEnabled = zoom < 1;
    ctx.drawImage(bitmap, 0, 0, image.width, image.height);
  };
  const observer = new ResizeObserver(fitPreview);
  element("rawSize").textContent = `${W} × ${H} px`;
  const X = field("trimX"),
    Y = field("trimY"),
    width = field("trimW"),
    height = field("trimH");
  const rw = field("ratioW"),
    rh = field("ratioH");
  rw.value = "3";
  rh.value = "2";
  let rect = { x: 0, y: 0, w: W, h: H };
  let aspect = 0;
  let resolve: (value: Prepared | null) => void;
  const result = new Promise<Prepared | null>((done) => {
    resolve = done;
  });
  const output = resolution(file, bitmap, photo, (value) => finish(value), registered, previousLimit);
  function finish(value: Prepared | null) {
    observer.disconnect();
    output.stop();
    dialog.close();
    resolve(value);
  }
  const ratioIssue = () =>
    ratio.value === "custom" && ![rw, rh].every((i) => Number.isSafeInteger(i.valueAsNumber) && i.valueAsNumber > 0)
      ? "比例的宽和高需填写正整数"
      : "";
  const refresh = () => output.update(rect, ratioIssue());
  for (const item of output.controls) item.oninput = refresh;
  function show(r: Rect) {
    const w = clamp(r.w, 1, W),
      h = clamp(r.h, 1, H);
    const x = clamp(r.x, 0, W - w),
      y = clamp(r.y, 0, H - h);
    rect = { x, y, w, h };
    box.classList.toggle("full", w === W && h === H);
    refresh();
    X.value = String(x);
    Y.value = String(y);
    width.value = String(w);
    height.value = String(h);
    box.style.cssText = `left:${(100 * x) / W}%;top:${(100 * y) / H}%;width:${(100 * w) / W}%;height:${(100 * h) / H}%`;
  }
  function fitRatio(w: number, h: number) {
    if (!aspect) return { w, h };
    const span = Math.min(w, h * aspect);
    return { w: span, h: span / aspect };
  }
  function reset() {
    element("customRatio").hidden = ratio.value !== "custom";
    if (ratioIssue()) {
      refresh();
      return;
    }
    const [u, v] = ratio.value.split(":").map(Number);
    if (ratio.value === "original") aspect = W / H;
    else if (ratio.value === "custom") aspect = rw.valueAsNumber / rh.valueAsNumber;
    else aspect = u && v ? u / v : 0;
    const { w, h } = fitRatio(W, H);
    show({ x: (W - w) / 2, y: (H - h) / 2, w, h });
  }
  element("trimReset").onclick = () => {
    ratio.value = "free";
    reset();
  };
  ratio.onchange = () => {
    if (ratio.value === "free") {
      aspect = 0;
      element("customRatio").hidden = true;
      refresh();
    } else reset();
  };
  rw.oninput = rh.oninput = reset;
  X.onchange = Y.onchange = () => show({ ...rect, x: Number(X.value), y: Number(Y.value) });
  width.onchange = height.onchange = (e) => {
    const w = clamp(Number(width.value), 1, W),
      h = clamp(Number(height.value), 1, H);
    show({ ...rect, ...(aspect ? fitRatio(e.target === width ? w : W, e.target === height ? h : H) : { w, h }) });
  };
  let drag: { kind: string; x: number; y: number; start: Rect } | undefined;
  function at(e: PointerEvent) {
    const r = area.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * W) / r.width, y: ((e.clientY - r.top) * H) / r.height };
  }
  area.onpointerdown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    area.setPointerCapture(e.pointerId);
    drag = {
      kind:
        e.target === box.firstElementChild
          ? "size"
          : e.target === box && !box.classList.contains("full")
            ? "move"
            : "new",
      ...at(e),
      start: rect,
    };
  };
  area.onpointermove = (e) => {
    if (!drag || !area.hasPointerCapture(e.pointerId)) return;
    const p = at(e),
      { start: s, kind } = drag;
    if (kind === "move") {
      show({ ...s, x: s.x + p.x - drag.x, y: s.y + p.y - drag.y });
      return;
    }
    const x = kind === "size" ? s.x : drag.x,
      y = kind === "size" ? s.y : drag.y;
    const dx = clamp(p.x, kind === "size" ? x : 0, W) - x,
      dy = clamp(p.y, kind === "size" ? y : 0, H) - y;
    const { w, h } = fitRatio(Math.abs(dx), Math.abs(dy));
    show({ x: dx < 0 ? x - w : x, y: dy < 0 ? y - h : y, w, h });
  };
  area.onlostpointercapture = () => {
    drag = undefined;
  };
  ratio.value = "free";
  reset();
  if (previous) show(previous);
  element("closeTrim").onclick = element("cancelTrim").onclick = () => finish(null);
  dialog.oncancel = (e) => {
    e.preventDefault();
    finish(null);
  };
  dialog.showModal();
  // 连续打开不同尺寸的原图时，首帧就以新图计算命中范围。
  fitPreview();
  observer.observe(stage);
  return result;
}
