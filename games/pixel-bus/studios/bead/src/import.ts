import { encoded } from "./api.ts";

// 普通图只归一成可交给 Job 的工作 PNG。映射和准入始终由服务端完成。
export async function picture(file: File) {
  if (file.size > 10 * 1024 * 1024) throw Error("普通图片最大 10 MiB");
  if (!/\.(jpe?g|png|webp)$/i.test(file.name)) throw Error("请选择 JPG、PNG 或 WebP 图片");
  if (/\.png$/i.test(file.name) && new TextDecoder("latin1").decode(await file.arrayBuffer()).includes("BeadTrace\0"))
    throw Error("带来源记录的成品请走「导入关卡画作」核对记录");
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  try {
    const ratio = Math.min(1, 320 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("无法初始化图片预处理");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(Error("转换 PNG 失败")))),
  );
  return encoded(blob);
}
