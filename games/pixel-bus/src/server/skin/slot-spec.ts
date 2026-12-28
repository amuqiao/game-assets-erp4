// 皮肤图与界面图的槽规格（ADR-0042 §9、§10）：游戏仓库的槽表导出的 `spec` 按这里的 schema 校验，再由 `conditions` 推出
// 件要满足的条件（放件、候选、分配、发布按它把关）。条件是规格的纯函数，现算、不存。
import { type Condition, defineSlotSpec, z } from "@erp4/sdk";
import { formalContentConditions } from "../content-usage.ts";
import { FRAME_SIDE_MAX, FRAMES_MAX, STATE_NAME, UPSCALE_SIDE_MAX } from "./content.ts";
import { ANCHORS_MAX } from "./layered.ts";

const side = z.int().min(1).max(FRAME_SIDE_MAX);
const names = (max: number) => z.array(z.string().regex(STATE_NAME)).min(1).max(max);
const unique = (list: readonly string[] | undefined) => list === undefined || new Set(list).size === list.length;

/** 有序列表属性按顺序相等（EQ 在 LIST 上是有序相等）。 */
const sameList = (attribute: string, value: readonly string[] | undefined): Condition[] =>
  value === undefined ? [] : [{ attribute, op: "EQ", value: [...value] }];

/** 内容在帧里的锚点（工序见 `FitAnchor`）；不写按产品取默认：皮肤图 `bottom`（脚底基线），界面图 `center`。 */
const fitAnchor = z.enum(["bottom", "center"]).optional();

const largeSide = z.int().min(1).max(UPSCALE_SIDE_MAX);

// 单图交付携带既有制作凭据。只给绑定的件使用，不影响普通图片册。
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const ModelImage = z.strictObject({
  model: z.uuid(),
  bake: z.uuid(),
  item: z.uuid(),
  source: digest,
  sha256: digest,
  product: z.enum(["skin_image", "ui_image"]),
  slot: z.string().min(1).max(80),
  details: z.record(z.string(), z.json()),
});
const SkinSpec = z
  .strictObject({
    frame_width: largeSide,
    frame_height: largeSide,
    /** 声明放大（不透明背景 @3x）：边长可到 `UPSCALE_SIDE_MAX`，件须带产件属性 `upscaled_from`；否则不超过 `FRAME_SIDE_MAX`。 */
    upscale: z.literal(true).optional(),
    frames: z.int().min(1).max(FRAMES_MAX),
    alpha: z.boolean(),
    fit_anchor: fitAnchor,
    model_image: ModelImage.optional(),
    layers: names(4).optional(),
    channel: z.string().regex(STATE_NAME).optional(),
    states: names(FRAMES_MAX).optional(),
    /** 只写锚点名，按顺序；坐标由件自己带。 */
    anchors: names(ANCHORS_MAX).optional(),
  })
  .superRefine((spec, issue) => {
    const limit = spec.upscale === true ? UPSCALE_SIDE_MAX : FRAME_SIDE_MAX;
    if (spec.frame_width * spec.frames > limit)
      issue.addIssue({ code: "custom", path: ["frames"], message: `横条宽超过 ${limit}` });
    if (spec.frame_height * (spec.layers?.length ?? 1) > limit)
      issue.addIssue({
        code: "custom",
        path: ["frame_height"],
        message: `高超过 ${limit}（没写 upscale 时上限是 ${FRAME_SIDE_MAX}）`,
      });
    if (spec.states !== undefined && spec.states.length !== spec.frames)
      issue.addIssue({
        code: "custom",
        path: ["states"],
        message: `状态名 ${spec.states.length} 个，帧数是 ${spec.frames}`,
      });
    for (const key of ["layers", "states", "anchors"] as const)
      if (!unique(spec[key])) issue.addIssue({ code: "custom", path: [key], message: "名字有重复" });
  });

/** 帧宽、帧数、高（= 帧高 × 层数）、透明、状态通道各自相等；层名、状态名、锚点名按有序列表相等。 */
export const skinShapeConditions = (value: unknown): Condition[] => {
  const spec = SkinSpec.parse(value);
  return [
    { attribute: "frame_width", op: "EQ", value: spec.frame_width },
    { attribute: "frames", op: "EQ", value: spec.frames },
    { attribute: "height", op: "EQ", value: spec.frame_height * (spec.layers?.length ?? 1) },
    { attribute: "alpha", op: "EQ", value: spec.alpha },
    ...(spec.channel === undefined ? [] : [{ attribute: "channel", op: "EQ" as const, value: spec.channel }]),
    ...sameList("layers", spec.layers),
    ...sameList("states", spec.states),
    ...sameList("anchor_names", spec.anchors),
    ...(spec.upscale === true ? [{ attribute: "upscaled_from", op: "EXISTS" as const }] : []),
  ];
};

export const SKIN_SLOT_SPEC = defineSlotSpec({
  schema: SkinSpec,
  conditions: (spec) => [...formalContentConditions, ...skinShapeConditions(spec)],
});

const UiSpec = z
  .strictObject({
    /** 一帧的宽（整条横条宽 = 宽 × 帧数）。 */
    width: side,
    height: side,
    alpha: z.boolean(),
    fit_anchor: fitAnchor,
    model_image: ModelImage.optional(),
    slice: z.strictObject({
      top: z.int().min(0),
      right: z.int().min(0),
      bottom: z.int().min(0),
      left: z.int().min(0),
    }),
    frames: z.int().min(1).max(FRAMES_MAX).default(1),
    channel: z.string().regex(STATE_NAME).optional(),
    states: names(FRAMES_MAX).optional(),
  })
  .superRefine((spec, issue) => {
    if (spec.width * spec.frames > FRAME_SIDE_MAX)
      issue.addIssue({ code: "custom", path: ["frames"], message: `横条宽超过 ${FRAME_SIDE_MAX}` });
    if (spec.slice.left + spec.slice.right >= spec.width)
      issue.addIssue({ code: "custom", path: ["slice"], message: "左右边距放不进一帧的宽" });
    if (spec.slice.top + spec.slice.bottom >= spec.height)
      issue.addIssue({ code: "custom", path: ["slice"], message: "上下边距放不进高" });
    if (spec.states !== undefined && spec.states.length !== spec.frames)
      issue.addIssue({
        code: "custom",
        path: ["states"],
        message: `状态名 ${spec.states.length} 个，帧数是 ${spec.frames}`,
      });
    if (!unique(spec.states)) issue.addIssue({ code: "custom", path: ["states"], message: "名字有重复" });
  });

/** 帧宽（= 宽）、高、四条边距、透明、帧数、状态通道相等；状态名按有序列表相等。 */
export const UI_SLOT_SPEC = defineSlotSpec({
  schema: UiSpec,
  conditions: (spec) => [
    ...formalContentConditions,
    { attribute: "frame_width", op: "EQ", value: spec.width },
    { attribute: "height", op: "EQ", value: spec.height },
    { attribute: "alpha", op: "EQ", value: spec.alpha },
    { attribute: "slice_top", op: "EQ", value: spec.slice.top },
    { attribute: "slice_right", op: "EQ", value: spec.slice.right },
    { attribute: "slice_bottom", op: "EQ", value: spec.slice.bottom },
    { attribute: "slice_left", op: "EQ", value: spec.slice.left },
    { attribute: "frames", op: "EQ", value: spec.frames },
    ...(spec.channel === undefined ? [] : [{ attribute: "channel", op: "EQ" as const, value: spec.channel }]),
    ...sameList("states", spec.states),
  ],
});
