import { encoded, MAX_WORK_BYTES } from "./api.ts";
import { trim } from "./trim.ts";
import { LIMIT_NOTE, workImage } from "./work-image.ts";

// 普通图只归一成可交给 Job 的工作 PNG。映射和准入始终由服务端完成。
export async function picture(file: File, photo: boolean, select: boolean) {
  if (file.size > 10 * 1024 * 1024) throw Error("原文件最大 10 MiB");
  if (!/\.(jpe?g|png|webp)$/i.test(file.name)) throw Error("请选择 JPG、PNG 或 WebP 图片");
  if (/\.png$/i.test(file.name) && new TextDecoder("latin1").decode(await file.arrayBuffer()).includes("BeadTrace\0"))
    throw Error("带来源记录的成品请走「导入关卡画作」核对记录");
  if (!photo && !/\.png$/i.test(file.name)) throw Error("像素画只支持 PNG");
  const bitmap = await createImageBitmap(file);
  try {
    if (select) {
      const prepared = await trim(bitmap, file, photo);
      if (!prepared) return null;
      return { image: await encoded(prepared.blob), photo: prepared.photo };
    }
    const image = await workImage(file, bitmap, { x: 0, y: 0, w: bitmap.width, h: bitmap.height }, photo);
    if (image.size > MAX_WORK_BYTES) throw Error(LIMIT_NOTE);
    return { image: await encoded(image), photo };
  } catch (error) {
    throw Error(
      `${file.name} · ${error instanceof Error ? error.message : String(error)}${select ? "" : "。请单独打开该图片裁剪或缩小。"}`,
    );
  } finally {
    bitmap.close();
  }
}
