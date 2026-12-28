import { WORK_BYTES, WORK_SIDE } from "../../../src/shared/artwork/limits.ts";

export type Rect = { x: number; y: number; w: number; h: number };
export const MAX_SIDE = WORK_SIDE;
export const LIMIT_NOTE = `工作图单边最多 ${MAX_SIDE} px，PNG 最多 ${WORK_BYTES / 1024 / 1024} MiB`;

export function workSize({ w, h }: Rect, limit?: number) {
  const scale = limit === undefined ? 1 : Math.min(1, limit / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)), scale };
}

// 只从原始位图采样一次。像素画缩小时使用最近邻，普通图片采用平滑缩放。
export async function workImage(file: File, bitmap: ImageBitmap, crop: Rect, photo: boolean, limit?: number) {
  const size = workSize(crop, limit);
  if (Math.max(size.w, size.h) > MAX_SIDE) throw Error(LIMIT_NOTE);
  if (!photo && /\.png$/i.test(file.name) && size.w === bitmap.width && size.h === bitmap.height) return file;
  const canvas = document.createElement("canvas");
  canvas.width = size.w;
  canvas.height = size.h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw Error("无法初始化图片预处理");
  ctx.imageSmoothingQuality = "high";
  ctx.imageSmoothingEnabled = photo;
  ctx.drawImage(bitmap, crop.x, crop.y, crop.w, crop.h, 0, 0, size.w, size.h);
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(Error("转换 PNG 失败")))),
  );
}
