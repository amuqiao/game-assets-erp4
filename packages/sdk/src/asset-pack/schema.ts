// `erp4.asset-pack` 1.x 的 schema（ADR-0044 §2–§5）：这里的 zod 定义是格式唯一的出处，JSON Schema（给 Unity 等非 TS 读者）
// 由它生成并提交，类型由它推出。各块的对象都保持开放（`looseObject`），旧读者才能忽略新成员；认识的字段取到不认识的枚举值
// 时整条目校验失败，由读取器拒收该条目。本文件跨运行时：只依赖 zod，不用 `node:*`。
import { z } from "zod";

export const ASSET_PACK_FORMAT = "erp4.asset-pack";
/** 本实现写出的版本；读者认得 major 1 的全部 minor。 */
export const ASSET_PACK_VERSION = "1.0";
export const ASSET_PACK_MAJOR = 1;
export const ASSET_PACK_FILE_NAME = "asset-pack.json";

/** 交付键：小写字母、数字与 . _ -，以字母或数字开头（ADR-0044 §4）；与槽名上限同为 80。 */
export const ENTRY_KEY = /^[a-z0-9][a-z0-9._-]*$/;
export const ENTRY_KEY_MAX = 80;

/** 已知的条目种类；别的种类读取时跳过并告警。 */
export const ENTRY_KINDS = ["image", "audio", "json"] as const;
export const BLEND_MODES = ["normal", "multiply", "screen"] as const;
export const ALPHA_MODES = ["straight", "none"] as const;
export const AUDIO_TYPES = ["SFX", "MUSIC", "VOICE"] as const;
export const AUDIO_CODECS = ["wav_pcm16", "mp3"] as const;

const int = (min: number) => z.int().min(min);
const unit = z.number().min(0).max(1);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);

// ---- 标准块 -------------------------------------------------------------------------------------------------------

/** 图片：整图像素尺寸；1.0 不交付 @2x、预乘 alpha，也不裁透明边。 */
export const ImageBlock = z.looseObject({
  width: int(1),
  height: int(1),
  scale: z.literal(1),
  color_space: z.literal("srgb"),
  alpha: z.enum(ALPHA_MODES),
  trimmed: z.literal(false),
});

/** 帧网格：帧按行优先排布；`margin`、`spacing` 在 1.0 固定为 0。 */
export const GridBlock = z.looseObject({
  frame_width: int(1),
  frame_height: int(1),
  columns: int(1),
  rows: int(1),
  frames: int(1),
  margin: z.literal(0),
  spacing: z.literal(0),
});

/** 分层：`row` 是该层的起始帧行；数组顺序就是自下而上的合成顺序，与行序无关。 */
export const LayerBlock = z.looseObject({
  name: z.string().min(1),
  row: int(0),
  blend: z.enum(BLEND_MODES),
  tint: z.boolean(),
});

/** 帧内归一化坐标（0..1，原点左上）。 */
export const PivotBlock = z.looseObject({ x: unit, y: unit });
export const AnchorBlock = z.looseObject({ name: z.string().min(1), x: unit, y: unit });

/** 九宫格边距，帧内像素。 */
export const NineSliceBlock = z.looseObject({ left: int(0), top: int(0), right: int(0), bottom: int(0) });

/** 循环区间（样本，终点不含）；整段循环写 0 到 `sample_frames`。 */
export const LoopBlock = z.looseObject({ start_sample: int(0), end_sample: int(1) });

export const LoudnessBlock = z.looseObject({
  integrated_lufs: z.number().nullable(),
  true_peak_dbtp: z.number().nullable(),
  sample_peak_dbfs: z.number().nullable(),
});

export const AudioBlock = z.looseObject({
  type: z.enum(AUDIO_TYPES),
  codec: z.enum(AUDIO_CODECS),
  sample_rate: int(1),
  channels: int(1),
  sample_frames: int(0),
  duration_ms: int(0),
  loop: LoopBlock.nullable(),
  loudness: LoudnessBlock,
});

// ---- 条目 ---------------------------------------------------------------------------------------------------------

/** 扩展：`{ "<命名空间>": { … } }`，命名空间是包的 `game_id` 或 `erp4`（ADR-0044 §2）。 */
export const ExtensionsMap = z.record(z.string().min(1), z.looseObject({}));

const entryFields = {
  key: z.string().min(1).max(ENTRY_KEY_MAX).regex(ENTRY_KEY),
  slot_id: z.string().min(1),
  product_id: z.string().min(1).optional(),
  /** 缺省等于 `key`。 */
  target: z.string().min(1).optional(),
  /** 缺省为 null。 */
  part: z.string().min(1).nullable().optional(),
  /** 缺省为 1。 */
  variant: int(1).optional(),
  /** 缺省为 null。 */
  group: z.string().min(1).nullable().optional(),
  path: z.string().min(1),
  media_type: z.string().min(1),
  size_bytes: int(0),
  sha256,
  item_id: z.string().min(1),
  extensions: ExtensionsMap.optional(),
};

export const ImageEntry = z.looseObject({
  ...entryFields,
  kind: z.literal("image"),
  image: ImageBlock,
  grid: GridBlock,
  layers: z.array(LayerBlock).min(1).optional(),
  pivot: PivotBlock.optional(),
  anchors: z.array(AnchorBlock).optional(),
  nine_slice: NineSliceBlock.optional(),
});

export const JsonEntry = z.looseObject({
  ...entryFields,
  kind: z.literal("json"),
  media_type: z.literal("application/json"),
});
export type AssetPackJsonEntry = z.output<typeof JsonEntry>;
export const AudioEntry = z.looseObject({
  ...entryFields,
  kind: z.literal("audio"),
  audio: AudioBlock,
});

/** 不认识的种类：读者跳过并告警；JSON Schema 里用 `not` 把已知种类排除，免得残缺的已知条目被它放过。 */
export const OtherEntry = z.looseObject({
  ...entryFields,
  kind: z
    .string()
    .min(1)
    .meta({ not: { enum: [...ENTRY_KINDS] } }),
});

export const AssetPackEntry = z.union([ImageEntry, AudioEntry, JsonEntry, OtherEntry]);

// ---- 包头 ---------------------------------------------------------------------------------------------------------

export const AlbumBlock = z.looseObject({
  id: z.string().min(1),
  name: z.string(),
  revision: int(0),
  published_at: z.string().min(1),
});

export const GeneratorBlock = z.looseObject({ name: z.string().min(1), contract: z.string().min(1) });

const SelectedPosition = z.strictObject({
  position: z.string().min(1),
  product_id: z.string().min(1),
  item_id: z.string().min(1),
  outputs: z
    .array(z.strictObject({ role: z.string().min(1), key: z.string().min(1), item_id: z.string().min(1) }))
    .min(1),
});
export const SelectionBlock = z.union([
  SelectedPosition,
  SelectedPosition.extend({
    item_id: z.null(),
    outputs: SelectedPosition.shape.outputs.element.array().length(0),
  }),
]);
export type AssetPackSelection = z.output<typeof SelectionBlock>;

const headerFields = {
  format: z.literal(ASSET_PACK_FORMAT),
  version: z.string().regex(new RegExp(`^${ASSET_PACK_MAJOR}\\.(0|[1-9][0-9]*)$`)),
  generator: GeneratorBlock,
  selections: z.array(SelectionBlock).min(1).optional(),
  asset_contract: z.object({ id: z.string().min(1), version: int(1), digest: sha256 }).optional(),
  game_id: z.string().min(1),
  pack: z.string().min(1).nullable(),
  album: AlbumBlock,
  manifest_digest: sha256.nullable(),
  delivery: z.boolean(),
  projection: z.boolean(),
  extensions_used: z.array(z.string().min(1)),
  extensions_required: z.array(z.string().min(1)),
};

/** 读取器先按它读包头：条目留给逐条校验。 */
export const AssetPackHeader = z.looseObject({ ...headerFields, entries: z.array(z.unknown()) });

/** 整个 `asset-pack.json`（1.x）：JSON Schema 由它生成。 */
export const AssetPackSchema = z
  .looseObject({ ...headerFields, entries: z.array(AssetPackEntry) })
  .meta({ title: "erp4.asset-pack 1.x 索引（asset-pack.json）" });

export type AssetPackImageEntry = z.output<typeof ImageEntry>;
export type AssetPackAudioEntry = z.output<typeof AudioEntry>;
export type AssetPackOtherEntry = z.output<typeof OtherEntry>;
export type AssetPackEntryValue = z.output<typeof AssetPackEntry>;
export type AssetPackDocument = z.output<typeof AssetPackSchema>;
export type AssetPackLayer = z.output<typeof LayerBlock>;

/** 条目补全缺省值之后的样子：读取器与导出器内部都用它（写出时也显式写全）。 */
export type ResolvedKnownEntry<E extends AssetPackImageEntry | AssetPackAudioEntry | AssetPackJsonEntry> = E & {
  readonly target: string;
  readonly part: string | null;
  readonly variant: number;
  readonly group: string | null;
  readonly extensions: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
};
export type ResolvedEntry =
  | ResolvedKnownEntry<AssetPackImageEntry>
  | ResolvedKnownEntry<AssetPackAudioEntry>
  | ResolvedKnownEntry<AssetPackJsonEntry>;

/** 补全缺省值：`target` = `key`、`part` = null、`variant` = 1、`group` = null、`extensions` = {}。 */
export function resolveEntry<E extends AssetPackImageEntry | AssetPackAudioEntry | AssetPackJsonEntry>(
  entry: E,
): ResolvedKnownEntry<E> {
  return {
    ...entry,
    target: entry.target ?? entry.key,
    part: entry.part ?? null,
    variant: entry.variant ?? 1,
    group: entry.group ?? null,
    extensions: entry.extensions ?? {},
  };
}
