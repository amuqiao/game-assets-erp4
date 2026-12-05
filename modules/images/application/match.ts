// 图文匹配 `images.match`（ADR-0019 §16）：一张小图对一组文字标签给出概率。免费、本机模型，不碰台账、证据、熔断与设置。
// 这里只做输入校验与预处理（纯函数）：解码 PNG、透明处按灰底合成、最近邻整数倍放大、灰底补成正方形；推理交给注入的
// 匹配器（`ImageMatcher`：worker 用本机 CLIP，测试用假匹配器）。
import { AppError } from "@erp4/platform";
import { decodePng, PngError, type RgbaImage } from "@erp4/sdk/png";

/** 解码前的 PNG 字节上限与宽高上限（ADR-0019 §16）。 */
export const MATCH_IMAGE_BYTES_MAX = 64 * 1024;
export const MATCH_IMAGE_SIDE_MAX = 512;
/** 放大后的最长边上限：最近邻整数倍放大到不超过它，再交给模型处理器缩到 224（ADR-0019 §16）。 */
export const MATCH_SIDE = 448;
/** 透明处与补边用的灰（`#808080`）。 */
export const MATCH_BACKGROUND = 128;

/** 交给匹配器的图：RGB8，行优先，`data.length === width * height * 3`。 */
export interface RgbImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/** 推理端口：概率与 `labels` 同序、和为 1；输入不合法（如标签超过模型的 token 上限）抛 `IMAGE_MATCH_INPUT_INVALID`。 */
export interface ImageMatcher {
  /** 结果里的模型标识（含修订号与精度）。 */
  readonly model: string;
  match(image: RgbImage, labels: readonly string[]): Promise<number[]>;
}

export interface MatchRequest {
  /** PNG 的 base64。 */
  readonly image: string;
  readonly labels: readonly string[];
}

export interface MatchResult {
  readonly model: string;
  readonly probabilities: number[];
}

const invalid = (detail: string) => new AppError("IMAGE_MATCH_INPUT_INVALID", { detail });

/**
 * 预处理：透明处按灰底合成 → 最近邻放大 k = max(1, ⌊448 / 最长边⌋) 倍 → 灰底补成正方形（居中，多出的一行或一列放在
 * 下边或右边）。像素画不被平滑，竖图也不会被模型的中心裁剪切掉上下。
 */
export function squareForMatch(image: RgbaImage): RgbImage {
  const k = Math.max(1, Math.floor(MATCH_SIDE / Math.max(image.width, image.height)));
  const width = image.width * k;
  const height = image.height * k;
  const side = Math.max(width, height);
  const left = Math.floor((side - width) / 2);
  const top = Math.floor((side - height) / 2);
  const data = new Uint8Array(side * side * 3).fill(MATCH_BACKGROUND);
  for (let y = 0; y < height; y += 1) {
    const sy = Math.floor(y / k);
    for (let x = 0; x < width; x += 1) {
      const sx = Math.floor(x / k);
      const from = (sy * image.width + sx) * 4;
      const alpha = image.data[from + 3] as number;
      const to = ((top + y) * side + left + x) * 3;
      for (let c = 0; c < 3; c += 1) {
        const value = image.data[from + c] as number;
        data[to + c] = Math.round((value * alpha + MATCH_BACKGROUND * (255 - alpha)) / 255);
      }
    }
  }
  return { width: side, height: side, data };
}

/** 解码并校验输入，交给匹配器；匹配器的输出形状不对是它的缺陷，直接抛错。 */
export async function matchImage(matcher: ImageMatcher, request: MatchRequest): Promise<MatchResult> {
  const bytes = new Uint8Array(Buffer.from(request.image, "base64"));
  if (bytes.length > MATCH_IMAGE_BYTES_MAX) throw invalid(`图 ${bytes.length} 字节，超过 ${MATCH_IMAGE_BYTES_MAX}`);
  let decoded: RgbaImage;
  try {
    decoded = decodePng(bytes);
  } catch (error) {
    if (error instanceof PngError) throw invalid(`不是合法的 PNG：${error.code}`);
    throw error;
  }
  if (decoded.width > MATCH_IMAGE_SIDE_MAX || decoded.height > MATCH_IMAGE_SIDE_MAX)
    throw invalid(`图 ${decoded.width}×${decoded.height}，宽高上限 ${MATCH_IMAGE_SIDE_MAX}`);
  const probabilities = await matcher.match(squareForMatch(decoded), request.labels);
  if (
    probabilities.length !== request.labels.length ||
    probabilities.some((p) => !Number.isFinite(p) || p < 0 || p > 1)
  )
    throw new Error(
      `matcher ${matcher.model} returned ${probabilities.length} probabilities for ${request.labels.length} labels`,
    );
  return { model: matcher.model, probabilities };
}
