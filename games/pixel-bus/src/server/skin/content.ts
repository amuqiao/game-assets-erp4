// 皮肤图与界面图的原件（ADR-0042 §1、§4）：一张 PNG 横条，等宽的 `frames` 帧自左向右（单图即 1 帧）。帧数、帧宽、状态
// 通道与状态名取自槽的规格（`GIVEN`）；宽、高、透明由服务端从 PNG 量出（`MEASURED`）。`measure_content` 只拿到字节、
// 量不出帧数，所以「宽 = 帧宽 × 帧数」由 `validate_content` 按解码后的宽核对。皮肤图可以分层：各层同尺寸、同帧布局，
// 按 `layers` 的顺序自上而下叠放（高 = 帧高 × 层数，M11 阶段 2a+）。

import type { ContentValidator, DeliverySlot } from "@erp4/sdk";
import { type AttributeValues, parseAnchor } from "@erp4/sdk";
import { decodePng, PNG_LIMITS, PngError, type RgbaImage, tintRegionIssue } from "@erp4/sdk/png";

/** 一帧的边长与整条的宽都不超过 PNG 的解码上限（2048）；帧数最多 16（一张图 4 × 4 网格）。 */
export const FRAME_SIDE_MAX = 2048;
export const HOME_CORNERS = ["focus_min", "focus_max"] as const;
/**
 * 声明放大的皮肤图（不透明背景放大到 @3x，ADR-0042 §6）可到的边长；只有带产件属性 `upscaled_from` 的件、槽规格写了
 * `upscale` 的槽才用得到，其余仍是 `FRAME_SIDE_MAX`。
 */
export const UPSCALE_SIDE_MAX = PNG_LIMITS.largeDimension;
export const FRAMES_MAX = 16;
/** 槽名、通道名与状态名：单段、无路径分隔与控制字符（与导出文件名规则对齐，ADR-0042 §10）。 */
export const SLOT_NAME = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,79}$/;
export const STATE_NAME = /^[A-Za-z0-9_-]{1,32}$/;

/** 有一个像素不完全不透明即算「透明」。 */
export function hasAlpha(image: RgbaImage): boolean {
  for (let p = 3; p < image.data.length; p += 4) if ((image.data[p] as number) < 255) return true;
  return false;
}

function decoded(bytes: Uint8Array): RgbaImage | string {
  try {
    return decodePng(bytes, { max_dimension: UPSCALE_SIDE_MAX });
  } catch (error) {
    if (error instanceof PngError) return `不是可用的 PNG：${error.message}`;
    throw error;
  }
}

/** 横条的公共核对：能解码；宽 = 帧宽 × 帧数；状态名（有的话）一帧一个、不重名。 */
function stripProblems(
  bytes: Uint8Array,
  attributes: AttributeValues,
): { image: RgbaImage | null; problems: string[] } {
  const image = decoded(bytes);
  if (typeof image === "string") return { image: null, problems: [image] };
  const problems: string[] = [];
  const [frames, frameWidth] = [attributes.frames, attributes.frame_width];
  if (typeof frames === "number" && typeof frameWidth === "number" && image.width !== frames * frameWidth)
    problems.push(`宽 ${image.width} 不等于帧宽 ${frameWidth} × 帧数 ${frames}`);
  if (typeof attributes.upscaled_from !== "string" && (image.width > FRAME_SIDE_MAX || image.height > FRAME_SIDE_MAX))
    problems.push(`宽高 ${image.width} × ${image.height} 超过 ${FRAME_SIDE_MAX}（只有声明放大的件可以更大）`);
  const states = attributes.states;
  if (Array.isArray(states)) {
    if (states.length !== frames) problems.push(`状态名 ${states.length} 个，帧数是 ${String(frames)}`);
    if (new Set(states).size !== states.length) problems.push("状态名有重复");
  }
  return { image, problems };
}

export const PALETTE_FACE = "pixel-bus.palette-face@1";
export const hasPaletteFace = (target: string) => ["art.cell", "bead.body", "car.body"].includes(target);
export const paletteDeliveryCheck = (slot: DeliverySlot): ContentValidator | undefined =>
  slot.part === null && hasPaletteFace(slot.target)
    ? (bytes, attributes) => validateSkinImage(bytes, { ...attributes, target_slot: slot.target })
    : undefined;

/**
 * 皮肤图另核对：层名（有的话）不重名、高能按层数等分（层按行叠放）；锚点（有的话）是 `名字@x,y`（帧的归一化坐标）且
 * 不重名。
 */
export function validateSkinImage(bytes: Uint8Array, attributes: AttributeValues): string[] {
  const { image, problems } = stripProblems(bytes, attributes);
  const layers = attributes.layers;
  if (Array.isArray(layers)) {
    if (new Set(layers).size !== layers.length) problems.push("层名有重复");
    if (image !== null && image.height % layers.length !== 0)
      problems.push(`高 ${image.height} 不能按 ${layers.length} 层等分`);
  }
  if (
    image &&
    !problems.length &&
    typeof attributes.target_slot === "string" &&
    hasPaletteFace(attributes.target_slot)
  ) {
    const frames = attributes.frames;
    if (typeof frames !== "number" || !Number.isSafeInteger(frames) || frames < 1 || image.width % frames !== 0)
      return ["识色面缺少有效的帧网格"];
    const rows = Array.isArray(layers) ? layers.map(String) : ["shade"];
    if (!rows.includes("shade")) return ["识色面缺少 shade 层"];
    const covered = attributes.target_slot === "car.body" && Array.isArray(layers);
    const bad = tintRegionIssue(
      image,
      frames,
      rows,
      [0.4, 0.35, 0.6, 0.45],
      covered ? { minShade: 0, maxHighlight: 32 } : { minShade: 255, maxHighlight: 0 },
    );
    if (bad) problems.push(`第 ${bad.frame} 帧识色面 ${bad.layer} 层像素 (${bad.x},${bad.y}) 不符合染色要求`);
  }
  const anchors = attributes.anchors;
  if (Array.isArray(anchors)) {
    const parsed = anchors.map((a) => parseAnchor(String(a)));
    const bad = anchors.filter((_, i) => parsed[i] === null);
    if (bad.length > 0) problems.push(`锚点格式不对（名字@x,y，0–1）：${bad.join("、")}`);
    const names = parsed.flatMap((a) => (a === null ? [] : [a.name]));
    if (new Set(names).size !== names.length) problems.push("锚点名字有重复");
    if (image && attributes.usage === "首页插画" && HOME_CORNERS.some((name) => names.includes(name))) {
      const [a, b] = parsed;
      if (
        parsed.length !== 2 ||
        a?.name !== HOME_CORNERS[0] ||
        b?.name !== HOME_CORNERS[1] ||
        Math.round(a.x * image.width) >= Math.round(b.x * image.width) ||
        Math.round(a.y * image.height) >= Math.round(b.y * image.height)
      )
        problems.push("首页主体框必须按左上、右下顺序提供两个锚点，且至少有一个像素");
    }
  }
  return problems;
}

/** 界面图另核对九宫格边距放得进一帧（左 + 右 < 帧宽、上 + 下 < 高）。 */
export function validateUiImage(bytes: Uint8Array, attributes: AttributeValues): string[] {
  const { image, problems } = stripProblems(bytes, attributes);
  if (image === null) return problems;
  const { slice_top: top, slice_right: right, slice_bottom: bottom, slice_left: left } = attributes;
  const frameWidth = attributes.frame_width;
  if (
    typeof left === "number" &&
    typeof right === "number" &&
    typeof frameWidth === "number" &&
    left + right >= frameWidth
  )
    problems.push(`左右边距 ${left} + ${right} 不小于帧宽 ${frameWidth}`);
  if (typeof top === "number" && typeof bottom === "number" && top + bottom >= image.height)
    problems.push(`上下边距 ${top} + ${bottom} 不小于高 ${image.height}`);
  return problems;
}

/** 宽、高与透明：平台先校验再量，这里照样解码一次（截断的输入抛 `PngError`，是内容错误）。 */
export function measureStrip(bytes: Uint8Array): AttributeValues {
  const image = decodePng(bytes, { max_dimension: UPSCALE_SIDE_MAX });
  return { width: image.width, height: image.height, alpha: hasAlpha(image) };
}

/** 导入时由 `anchors` 推出 `anchor_names`（与产件 Job 同一写法；`validate_content` 已核对锚点格式）。 */
export function deriveAnchorNames(attributes: AttributeValues): AttributeValues {
  const anchors = attributes.anchors;
  if (!Array.isArray(anchors)) return {};
  return { anchor_names: anchors.map((text) => (parseAnchor(String(text)) as { name: string }).name) };
}
