// 素材包的交付映射（ADR-0044 §7）：把件的内部属性名映射成素材包的标准块，产品改属性名只改这里。纯函数、不碰数据库：
// - `skin_image`：图片、帧网格（横条 = N 列 × 1 行）、分层（件里自上而下 shade、detail、highlight；合成顺序 shade → highlight → detail，
//   shade 乘颜色并先上色、highlight 滤色、detail 原色）、锚点；状态通道与状态名进扩展 `pixel-bus`。
// - `ui_image`：图片、帧网格、九宫格边距；状态通道与状态名进扩展 `pixel-bus`。
// - `audio`：只收规范件（48 kHz 16 位 PCM WAV）；循环来自件的 `loopable`（整段循环）。
// 缺属性或文件读不出一律报问题，不猜。
import {
  type DeliveryExtensions,
  type DeliveryItem,
  type DeliveryMapping,
  type DeliveryOutput,
  type DeliveryProblem,
  type DeliverySlot,
  parseAnchor,
} from "@erp4/sdk";
import { SHADE_LAYERS } from "@erp4/sdk/png";
import { PALETTE_FACE_FORMAT } from "../../shared/formats.ts";
import { GAME_ID } from "../../shared/game.ts";
import { formalContentProblems } from "../content-usage.ts";
import { hasPaletteFace } from "../skin/content.ts";
import { ModelImage } from "../skin/slot-spec.ts";

/** 扩展的命名空间：游戏的 id（ADR-0044 §2）。 */
/** 资源包扩展的命名空间是包的 game_id（ADR-0044）。 */
const EXTENSION = GAME_ID;

/** 分层的合成约定：合成顺序（自下而上）、混合方式与是否先乘运行时颜色。 */
const COMPOSITE = {
  shade: { rank: 0, blend: "multiply", tint: true },
  highlight: { rank: 1, blend: "screen", tint: false },
  detail: { rank: 2, blend: "normal", tint: false },
} as const;

const problem = (code: string, message: string): { problems: DeliveryProblem[] } => ({
  problems: [{ code, message }],
});

type Attributes = DeliveryItem["attributes"];

/** 缺的必需属性列成问题，齐全则返回取到的整数。 */
function integers<K extends string>(
  attributes: Attributes,
  names: readonly K[],
): { values: Record<K, number> } | { problems: DeliveryProblem[] } {
  const values = {} as Record<K, number>;
  const problems: DeliveryProblem[] = [];
  for (const name of names) {
    const value = attributes[name];
    if (typeof value === "number" && Number.isInteger(value)) values[name] = value;
    else problems.push({ code: "ATTRIBUTE_MISSING", message: `件缺少整数属性 ${name}` });
  }
  return problems.length > 0 ? { problems } : { values };
}

const stringList = (value: unknown): string[] | null =>
  Array.isArray(value) && value.every((v) => typeof v === "string") ? (value as string[]) : null;

/** 状态通道与状态名进扩展（件有的才带）。 */
export function modelOutput(item: DeliveryItem) {
  return item.bake_output && { ...item.bake_output, product: item.product, slot: item.attributes.target_slot };
}
function extensionOf(item: DeliveryItem, face = false): DeliveryExtensions {
  const attributes = item.attributes;
  const body: Record<string, unknown> = {};
  if (item.bake_output) body.model_image = modelOutput(item);
  if (face) body.palette_face = PALETTE_FACE_FORMAT;
  if (typeof attributes.channel === "string") body.channel = attributes.channel;
  const states = stringList(attributes.states);
  if (states !== null) body.states = states;
  return Object.keys(body).length === 0 ? {} : { [EXTENSION]: body };
}

function matchesBakePurpose(slot: DeliverySlot, purpose: string) {
  // 储备位置默认没有用途限制。清单显式指定了目标时，仍须与生产用途一致。
  if (slot.reserve) return slot.target === slot.name || slot.target === purpose;
  return (
    slot.target === slot.name &&
    (purpose === slot.target || (purpose === "art.border" && /^frame\.[a-z0-9-]+\.border$/.test(slot.name)))
  );
}

function pngOnly(item: DeliveryItem, slot: DeliverySlot): { problems: DeliveryProblem[] }["problems"] {
  const usage = formalContentProblems(item.attributes);
  if (usage.length) return [{ code: "CONTENT_USAGE_NOT_PRODUCTION", message: usage[0] as string }];
  if (item.bake_output) {
    const result = ModelImage.safeParse(modelOutput(item));
    if (
      !result.success ||
      result.data.item !== item.item_id ||
      result.data.product !== item.product ||
      !matchesBakePurpose(slot, result.data.slot) ||
      item.attributes.target_slot !== result.data.slot ||
      item.attributes.frames !== 1
    )
      return [{ code: "MODEL_IMAGE_MISMATCH", message: "模型交付凭据与原图件、产品或槽位不一致" }];
  }
  return item.media_type === "image/png"
    ? []
    : [{ code: "NOT_PNG", message: `件的媒体类型是 ${item.media_type}，图片交付只收 image/png` }];
}

function imageBlock(item: DeliveryItem, width: number, height: number) {
  return {
    width,
    height,
    scale: 1 as const,
    color_space: "srgb" as const,
    alpha: item.attributes.alpha === true ? ("straight" as const) : ("none" as const),
    trimmed: false as const,
  };
}

/** 皮肤图：横条（帧数 × 1 行）、各层按行叠放。 */
export const skinDelivery: DeliveryMapping = (item, slot) => {
  const wrong = pngOnly(item, slot);
  if (wrong.length > 0) return { problems: wrong };
  const read = integers(item.attributes, ["frames", "frame_width", "width", "height"]);
  if ("problems" in read) return read;
  const { frames, frame_width, width, height } = read.values;
  const layerNames = item.attributes.layers === undefined ? null : stringList(item.attributes.layers);
  if (item.attributes.layers !== undefined && layerNames === null)
    return problem("ATTRIBUTE_INVALID", "属性 layers 不是名字列表");
  const layerCount = layerNames?.length ?? 1;
  if (height % layerCount !== 0) return problem("GRID_INDIVISIBLE", `高 ${height} 不能被 ${layerCount} 层整除`);
  const known = new Set<string>(SHADE_LAYERS);
  const unknown = (layerNames ?? []).filter((name) => !known.has(name));
  if (unknown.length > 0)
    return problem("LAYER_UNKNOWN", `层名 ${unknown.join("、")} 没有合成约定（只有 ${SHADE_LAYERS.join("、")}）`);
  const anchorTexts = item.attributes.anchors === undefined ? [] : stringList(item.attributes.anchors);
  if (anchorTexts === null) return problem("ATTRIBUTE_INVALID", "属性 anchors 不是锚点列表");
  const anchors = anchorTexts.map((text) => parseAnchor(text));
  const bad = anchorTexts.filter((_, i) => anchors[i] === null);
  if (bad.length > 0) return problem("ANCHOR_INVALID", `锚点 ${bad.join("、")} 不是 name@x,y`);
  const layers =
    layerNames === null
      ? undefined
      : layerNames
          .map((name) => ({ name, row: layerNames.indexOf(name), ...COMPOSITE[name as keyof typeof COMPOSITE] }))
          .sort((a, b) => a.rank - b.rank)
          .map(({ name, row, blend, tint }) => ({ name, row, blend, tint }));
  const assembly = item.attributes.assembly;
  const out: DeliveryOutput = {
    kind: "image",
    group: typeof assembly === "string" ? assembly : null,
    blocks: {
      image: imageBlock(item, width, height),
      grid: { frame_width, frame_height: height / layerCount, columns: frames, rows: 1, frames, margin: 0, spacing: 0 },
      ...(layers === undefined ? {} : { layers }),
      ...(anchors.length === 0
        ? {}
        : { anchors: anchors.map((a) => ({ name: a?.name as string, x: a?.x as number, y: a?.y as number })) }),
    },
    extensions: extensionOf(item, slot.part === null && hasPaletteFace(slot.target)),
  };
  return out;
};

/** 界面图：横条、九宫格边距（帧内像素）。 */
export const uiDelivery: DeliveryMapping = (item, slot) => {
  const wrong = pngOnly(item, slot);
  if (wrong.length > 0) return { problems: wrong };
  const read = integers(item.attributes, [
    "frames",
    "frame_width",
    "width",
    "height",
    "slice_top",
    "slice_right",
    "slice_bottom",
    "slice_left",
  ]);
  if ("problems" in read) return read;
  const v = read.values;
  return {
    kind: "image",
    group: null,
    blocks: {
      image: imageBlock(item, v.width, v.height),
      grid: {
        frame_width: v.frame_width,
        frame_height: v.height,
        columns: v.frames,
        rows: 1,
        frames: v.frames,
        margin: 0,
        spacing: 0,
      },
      nine_slice: {
        left: v.slice_left,
        top: v.slice_top,
        right: v.slice_right,
        bottom: v.slice_bottom,
      },
    },
    extensions: extensionOf(item),
  };
};

const AUDIO_TYPES = new Set(["SFX", "MUSIC", "VOICE"]);

/** 音频：只收规范件；循环来自件的 `loopable`，整段循环写 0 到 `sample_frames`。 */
export const audioDelivery: DeliveryMapping = (item) => {
  const usage = formalContentProblems(item.attributes);
  if (usage.length) return problem("CONTENT_USAGE_NOT_PRODUCTION", usage[0] as string);
  if (item.attributes.canonical !== true || item.media_type !== "audio/wav")
    return problem("NOT_CANONICAL", "不是规范件（48 kHz 16 位 PCM WAV），先规整");
  const read = integers(item.attributes, ["sample_rate", "channels", "duration_ms"]);
  if ("problems" in read) return read;
  const { sample_rate, channels, duration_ms } = read.values;
  const type = item.attributes.type;
  if (typeof type !== "string" || !AUDIO_TYPES.has(type)) return problem("ATTRIBUTE_MISSING", "件缺少音频类型 type");
  const frames = item.media.sample_frames;
  if (frames === null) return problem("MEDIA_UNREADABLE", "读不出 WAV 头里的样本数");
  const number = (name: string): number | null =>
    typeof item.attributes[name] === "number" ? (item.attributes[name] as number) : null;
  return {
    kind: "audio",
    group: null,
    blocks: {
      audio: {
        type: type as "SFX" | "MUSIC" | "VOICE",
        codec: "wav_pcm16",
        sample_rate,
        channels,
        sample_frames: frames,
        duration_ms,
        loop: item.attributes.loopable === true ? { start_sample: 0, end_sample: frames } : null,
        // 积分响度与真峰值取自件的听感读数（只有规范件才有）；ERP4 不量采样峰值。
        loudness: {
          integrated_lufs: number("loudness_lufs"),
          true_peak_dbtp: number("true_peak_db"),
          sample_peak_dbfs: null,
        },
      },
    },
  };
};
