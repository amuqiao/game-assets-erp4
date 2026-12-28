import { WORK_BYTES } from "../../../src/shared/artwork/limits.ts";
import { SIZE_PRESETS } from "../../../src/shared/sizes.ts";
import { LIMIT_NOTE, MAX_SIDE, type Rect, workImage, workSize } from "./work-image.ts";

export type Prepared = { blob: Blob; photo: boolean; area: Rect };

export function resolution(
  file: File,
  bitmap: ImageBitmap,
  photo: boolean,
  finish: (value: Prepared) => void,
  registered: boolean,
  previousLimit?: number,
) {
  const control = (id: string) => document.getElementById(id) as HTMLInputElement;
  const keep = control("keepSize"),
    shrink = control("shrink"),
    kind = control("inputKind"),
    cap = control("longSide"),
    custom = control("customSide"),
    info = control("trimInfo"),
    notice = control("sizeNotice"),
    suggest = control("suggestSize"),
    accept = control("acceptTrim"),
    whole = control("whole");
  let token = 0,
    timer = 0;
  keep.checked = true;
  control("resChoices").hidden = registered;
  control("inputKindRow").hidden = registered;
  control("lockInfo").hidden = !registered;
  kind.value = photo ? "photo" : "pixel";
  cap.value = "320";
  custom.value = "512";
  custom.max = String(MAX_SIDE);
  if (previousLimit && !registered) {
    shrink.checked = true;
    cap.value = String(previousLimit);
    if (!cap.value) {
      cap.value = "custom";
      custom.value = String(previousLimit);
    }
  }
  function stop() {
    token++;
    clearTimeout(timer);
    whole.onclick = accept.onclick = null;
  }
  function update(rect: Rect, problem = "") {
    stop();
    const request = token;
    const isPhoto = kind.value === "photo";
    const complete = rect.w === bitmap.width && rect.h === bitmap.height;
    const limit = keep.checked ? undefined : Number(cap.value === "custom" ? custom.value : cap.value);
    control("kindHelp").hidden = registered;
    control("kindHelp").textContent = isPhoto
      ? "缩小时平滑采样。取景时默认映射色卡、合色。"
      : "缩小时取最近像素。取景时默认保留原色。";
    control("resizeFields").hidden = keep.checked;
    custom.hidden = cap.value !== "custom";
    whole.hidden = !complete;
    accept.hidden = complete;
    whole.disabled = accept.disabled = true;
    suggest.hidden = true;
    notice.classList.remove("warn");
    function warn(text: string, recommended?: number) {
      notice.classList.add("warn");
      notice.textContent = text;
      if (!recommended) return;
      suggest.textContent = `改为最长边 ${recommended} px`;
      suggest.hidden = false;
      suggest.onclick = () => {
        shrink.checked = true;
        cap.value = String(recommended);
        if (!cap.value) {
          cap.value = "custom";
          custom.value = String(recommended);
        }
        update(rect);
      };
    }
    if (problem || (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > MAX_SIDE))) {
      info.textContent = "请检查参数";
      warn(problem || `最长边应为 1 至 ${MAX_SIDE} 之间的整数`);
      return;
    }
    const size = workSize(rect, limit);
    const longest = Math.max(size.w, size.h);
    info.textContent = `工作图 ${size.w} × ${size.h} px · ${Number((size.scale * 100).toFixed(2))}%`;
    if (longest > MAX_SIDE) {
      warn(LIMIT_NOTE, MAX_SIDE);
      return;
    }
    notice.textContent = "计算 PNG 大小…";
    // 拖拽时只更新尺寸。停下后校验最终要交付的同一份 PNG，过时结果不能解锁提交。
    timer = window.setTimeout(async () => {
      try {
        const blob = await workImage(file, bitmap, rect, isPhoto, limit);
        if (request !== token) return;
        const bytes =
          blob.size >= 1024 * 1024
            ? `PNG ${(blob.size / 1024 / 1024).toFixed(2)} MiB`
            : `PNG ${(blob.size / 1024).toFixed(1)} KiB`;
        if (!registered && blob.size > WORK_BYTES) {
          const target = Math.min(longest - 1, Math.floor(longest * Math.sqrt(WORK_BYTES / blob.size) * 0.94));
          warn(`${bytes}，超过 16 MiB，请缩小选区。`, Math.max(1, target));
          return;
        }
        const fits = SIZE_PRESETS.some((s) => s.width <= size.w && s.height <= size.h);
        notice.textContent =
          bytes + (!fits ? " · 小于最小画幅" : limit && size.scale === 1 ? " · 未超过上限，保持原尺寸" : "");
        const active = complete ? whole : accept;
        active.disabled = false;
        active.onclick = () => finish({ blob, photo: isPhoto, area: rect });
      } catch (error) {
        if (request === token) warn(error instanceof Error ? error.message : String(error));
      }
    }, 100);
  }
  return { update, stop, controls: [keep, shrink, kind, cap, custom] };
}
