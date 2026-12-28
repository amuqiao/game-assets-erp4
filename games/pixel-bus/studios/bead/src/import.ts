import { encoded } from "./api.ts";
import { trim, workSize } from "./trim.ts";

// 普通图只归一成可交给 Job 的工作 PNG。映射和准入始终由服务端完成。
export async function picture(file: File, photo: boolean, select: boolean) {
  if (file.size > 10 * 1024 * 1024) throw Error("普通图片最大 10 MiB");
  if (!/\.(jpe?g|png|webp)$/i.test(file.name)) throw Error("请选择 JPG、PNG 或 WebP 图片");
  if (/\.png$/i.test(file.name) && new TextDecoder("latin1").decode(await file.arrayBuffer()).includes("BeadTrace\0"))
    throw Error("带来源记录的成品请走「导入关卡画作」核对记录");
  if (!photo && !/\.png$/i.test(file.name)) throw Error("像素画只支持 PNG");
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  try {
    const crop = select ? await trim(bitmap, file, photo) : { x: 0, y: 0, w: bitmap.width, h: bitmap.height, photo };
    if (!crop) return null;
    photo = crop.photo;
    if (!photo && Math.max(crop.w, crop.h) > 2048) throw Error("像素画裁剪后单边上限 2048 px");
    if (!photo && crop.w === bitmap.width && crop.h === bitmap.height) return { image: await encoded(file), photo };
    const size = workSize(crop, photo);
    canvas.width = size.w;
    canvas.height = size.h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("无法初始化图片预处理");
    ctx.imageSmoothingQuality = "high";
    ctx.imageSmoothingEnabled = photo;
    ctx.drawImage(bitmap, crop.x, crop.y, crop.w, crop.h, 0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(Error("转换 PNG 失败")))),
  );
  return { image: await encoded(blob), photo };
}
