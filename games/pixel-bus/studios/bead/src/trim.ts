import { SIZE_PRESETS } from "../../../src/shared/sizes.ts";

type Rect = { x: number; y: number; w: number; h: number };
const element = (id: string) => document.getElementById(id) as HTMLElement;
const field = (id: string) => element(id) as HTMLInputElement;
const ratio = element("ratio") as HTMLSelectElement;
for (const p of SIZE_PRESETS) ratio.append(new Option(`关卡比例 ${p.width}:${p.height}`, p.width + ":" + p.height));
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(n)));

export function workSize({ w, h }: Pick<Rect, "w" | "h">, photo: boolean) {
  const scale = photo ? Math.min(1, 320 / Math.max(w, h)) : 1;
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
}

// 在原文件坐标中选区。只用缩略画布显示，输出直接从原始位图截取一次。
export function trim(bitmap: ImageBitmap, file: File, photo: boolean): Promise<(Rect & { photo: boolean }) | null> {
  const { width: W, height: H } = bitmap;
  const dialog = element("cropDialog") as HTMLDialogElement,
    area = element("trimArea"),
    box = element("trimBox");
  const image = element("trimImage") as HTMLCanvasElement;
  const zoom = Math.min(718 / W, Math.max(160, window.innerHeight * 0.88 - 300) / H);
  image.width = Math.max(1, Math.round(W * zoom));
  image.height = Math.max(1, Math.round(H * zoom));
  area.style.width = image.width + "px";
  area.style.height = image.height + "px";
  const ctx = image.getContext("2d");
  if (!ctx) throw Error("无法预览原图");
  ctx.imageSmoothingEnabled = zoom < 1;
  ctx.drawImage(bitmap, 0, 0, image.width, image.height);
  element("rawSize").textContent = `${W} × ${H} px`;
  const X = field("trimX"),
    Y = field("trimY"),
    width = field("trimW"),
    height = field("trimH");
  const kind = field("inputKind"),
    whole = field("whole"),
    accept = field("acceptTrim");
  kind.value = photo ? "photo" : "pixel";
  kind.disabled = !/\.png$/i.test(file.name);
  const full = { x: 0, y: 0, w: W, h: H };
  let rect = full;
  kind.onchange = () => show(rect);
  let aspect = 0;
  function show(r: Rect) {
    const w = clamp(r.w, 1, W),
      h = clamp(r.h, 1, H);
    const x = clamp(r.x, 0, W - w),
      y = clamp(r.y, 0, H - h);
    rect = { x, y, w, h };
    const complete = w === W && h === H;
    const pixel = kind.value === "pixel";
    box.classList.toggle("full", complete);
    const size = workSize(rect, !pixel);
    const fits = SIZE_PRESETS.some((s) => s.width <= size.w && s.height <= size.h);
    const oversize = pixel && Math.max(w, h) > 2048;
    whole.disabled = pixel && (Math.max(W, H) > 2048 || file.size > 512 * 1024);
    accept.disabled = complete || oversize;
    whole.classList.toggle("primary", complete);
    accept.classList.toggle("primary", !complete);
    const info = element("trimInfo");
    info.textContent =
      complete && whole.disabled
        ? "原格超限，请裁剪或选普通图片"
        : oversize
          ? "原格边长最多 2048 px"
          : `工作图 ${size.w} × ${size.h} px` + (fits ? "" : " · 小于最小画幅");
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
    const [rw, rh] = ratio.value.split(":").map(Number);
    aspect = rw && rh ? rw / rh : 0;
    const { w, h } = fitRatio(W, H);
    show({ x: (W - w) / 2, y: (H - h) / 2, w, h });
  }
  element("trimReset").onclick = () => {
    ratio.value = "free";
    reset();
  };
  ratio.onchange = () => {
    if (ratio.value === "free") aspect = 0;
    else reset();
  };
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
  return new Promise((resolve) => {
    function finish(selected: Rect | null) {
      dialog.close();
      resolve(selected ? { ...selected, photo: kind.value === "photo" } : null);
    }
    element("closeTrim").onclick = element("cancelTrim").onclick = () => finish(null);
    dialog.oncancel = (e) => {
      e.preventDefault();
      finish(null);
    };
    whole.onclick = () => finish(full);
    accept.onclick = () => finish(rect);
    dialog.showModal();
  });
}
