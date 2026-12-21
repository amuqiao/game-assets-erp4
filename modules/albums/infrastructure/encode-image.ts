import { decodePng, PNG_LIMITS } from "@erp4/sdk/png";
import sharp from "sharp";
import type { ImageEncoder } from "../application/asset-pack.ts";

/** 用 SDK 有界解码，再将 RGBA 像素交给 Sharp 编码。保留画幅和帧坐标。 */
export const encodeImage: ImageEncoder = async (bytes, size, { format, quality }) => {
  const image = decodePng(bytes, { max_dimension: PNG_LIMITS.largeDimension });
  if (image.width !== size.width || image.height !== size.height) throw new Error("原图尺寸与交付索引不符");
  if (format === "JPEG") {
    for (let i = 3; i < image.data.length; i += 4) {
      if (image.data[i] !== 255) throw new Error("有透明像素的图片不能导出为 JPEG");
    }
  }
  const input = sharp(image.data, { raw: { width: image.width, height: image.height, channels: 4 } });
  return format === "JPEG"
    ? input.removeAlpha().jpeg({ quality, chromaSubsampling: "4:2:0" }).toBuffer()
    : input.webp({ quality, alphaQuality: 100 }).toBuffer();
};
