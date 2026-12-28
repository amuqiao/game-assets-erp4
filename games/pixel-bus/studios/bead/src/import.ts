import { FILE_BYTES, WORK_BYTES } from "../../../src/shared/artwork/limits.ts";
import { trim } from "./trim.ts";
import { LIMIT_NOTE, workImage } from "./work-image.ts";

// 普通图只归一成可交给 Job 的工作 PNG。预览和生产共用取景算法。
export async function picture(file: File, photo: boolean, select: boolean) {
  if (file.size > FILE_BYTES) throw Error("原文件最大 20 MiB");
  if (!/\.(jpe?g|png|webp)$/i.test(file.name)) throw Error("请选择 JPG、PNG 或 WebP 图片");
  if (/\.png$/i.test(file.name) && new TextDecoder("latin1").decode(await file.arrayBuffer()).includes("BeadTrace\0"))
    throw Error("带来源记录的成品请走「导入关卡画作」核对记录");
  if (!photo && !/\.png$/i.test(file.name)) throw Error("像素画只支持 PNG");
  const bitmap = await createImageBitmap(file);
  try {
    if (select) {
      const prepared = await trim(bitmap, file, photo);
      if (!prepared) return null;
      return { image: "", work: prepared.blob, photo: prepared.photo, file, area: prepared.area };
    }
    const image = await workImage(file, bitmap, { x: 0, y: 0, w: bitmap.width, h: bitmap.height }, photo);
    if (image.size > WORK_BYTES) throw Error(LIMIT_NOTE);
    return { image: "", work: image, photo, file };
  } catch (error) {
    throw Error(
      `${file.name} · ${error instanceof Error ? error.message : String(error)}${select ? "" : "。请单独打开该图片裁剪或缩小。"}`,
    );
  } finally {
    bitmap.close();
  }
}
