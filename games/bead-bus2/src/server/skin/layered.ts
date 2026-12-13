// 着色分层与锚点（ADR-0042 §6、§12，M11 阶段 2a+）：运行时按珠子颜色上色的皮肤图。出图时让模型把「要上色的部分」画成
// 键色（默认纯品红），再由 SDK 工序 `splitKeyLayers` 拆成 shade / detail / highlight 三层，按行叠放成一件；锚点参数按
// **内容框**的相对位置给（模型把东西画在帧里的哪儿事先不知道），这里换算成帧的归一化坐标写进件的属性。
import { ANCHOR_PATTERN, type Anchor, choice, formatAnchor, parseAnchor, type ReportBlock, z } from "@erp4/sdk";
import {
  contentBox,
  DEFAULT_KEY_COLOR,
  type KEY_COLORS,
  KEY_SPLIT_PROCESS,
  type KeySplitReadings,
  type RgbaImage,
  SHADE_LAYERS,
  splitKeyLayers,
  stackRows,
} from "@erp4/sdk/png";
import { step } from "../art/report-parts.ts";

/** 每件最多几个锚点。 */
export const ANCHORS_MAX = 8;

const KEY_NAMES: Record<(typeof KEY_COLORS)[number], string> = {
  "#FF00FF": "magenta",
  "#00FF00": "green",
  "#0000FF": "blue",
  "#00FFFF": "cyan",
  "#FF0000": "red",
  "#FFFF00": "yellow",
};

export const KeyParam = z
  .strictObject({
    color: choice({
      "#FF00FF": "品红",
      "#00FF00": "绿",
      "#0000FF": "蓝",
      "#00FFFF": "青",
      "#FF0000": "红",
      "#FFFF00": "黄",
    })
      .default(DEFAULT_KEY_COLOR)
      .meta({ title: "键色", description: "要上色的部分画成这个纯色；画面里别处不要用相近的色相" }),
    regions: z
      .string()
      .min(1)
      .max(200)
      .meta({ title: "上色部分", description: "画成键色的部分（英文更稳），如 the car body paint" }),
  })
  .meta({ title: "键色模式", description: "运行时按颜色上色：出图后拆成明暗、细节、高光三层，按行叠放" });
export type KeyParams = z.output<typeof KeyParam>;

export const AnchorsParam = z.array(z.string().regex(ANCHOR_PATTERN)).min(1).max(ANCHORS_MAX).meta({
  title: "锚点",
  description: "名字@x,y，相对内容框的归一化坐标（0–1，原点左上），如 hinge@0.05,0.5；入库时换算成帧坐标",
});

/**
 * 锚点名，按锚点的顺序（件的 `anchor_names`，由产件 Job 与 `anchors` 一起写；槽规格的锚点名按有序列表比对，
 * ADR-0042 §10）。
 */
export function anchorNames(anchors: readonly string[]): string[] {
  return anchors.map((text) => {
    const parsed = parseAnchor(text);
    if (parsed === null) throw new Error(`Stored anchor is not well formed: ${text}`);
    return parsed.name;
  });
}

export function anchorProblems(anchors: readonly string[] | undefined): string[] {
  if (anchors === undefined) return [];
  const names = anchors.map((a) => parseAnchor(a)?.name);
  return new Set(names).size === names.length ? [] : ["锚点名字有重复"];
}

/** 提示词里的键色指令。 */
export function keyPrompt(key: KeyParams): string {
  const name = KEY_NAMES[key.color as keyof typeof KEY_NAMES];
  return `Paint ${key.regions} in flat pure ${name} (${key.color}), shaded only by darker ${name} and lit by lighter tints of it; use no ${name} or similar hues anywhere else, keep other parts in their own colors.`;
}

export interface Layered {
  /** 三层按行叠放：宽同横条，高 = 帧高 × 3。 */
  readonly image: RgbaImage;
  readonly layers: readonly string[];
  readonly readings: KeySplitReadings;
}

/** 横条按键色拆成三层，按 `SHADE_LAYERS` 的顺序纵向叠放。 */
export function layerStrip(strip: RgbaImage, key: KeyParams): Layered {
  const split = splitKeyLayers(strip, key.color);
  return {
    image: stackRows(SHADE_LAYERS.map((name) => split[name])),
    layers: [...SHADE_LAYERS],
    readings: split.readings,
  };
}

/**
 * 锚点从内容框坐标换到帧坐标：内容框取（叠放前的）横条第一帧里 alpha 够的像素；没有内容或全不透明时按整帧。
 */
export function frameAnchors(
  strip: RgbaImage,
  frameWidth: number,
  frameHeight: number,
  anchors: readonly string[],
): string[] {
  const frame = { x: 0, y: 0, width: frameWidth, height: frameHeight };
  const box = contentBox(strip, frame) ?? frame;
  return anchors.map((text) => {
    const anchor = parseAnchor(text) as Anchor;
    return formatAnchor({
      name: anchor.name,
      x: (box.x + anchor.x * box.width) / frameWidth,
      y: (box.y + anchor.y * box.height) / frameHeight,
    });
  });
}

const percent = (v: number) => `${(v * 100).toFixed(1)}%`;

/** 报告的「拆层」一步：键色、读数与工序身份。 */
export function splitStep(key: KeyParams, readings: KeySplitReadings): ReportBlock {
  return step(
    "拆层",
    `键色 ${key.color} 占 ${percent(readings.key_share)}，残留 ${percent(readings.residual)}；按 ${SHADE_LAYERS.join(" / ")} 自上而下叠放`,
    [
      {
        kind: "TABLE",
        title: "读数",
        columns: [
          { key: "field", label: "项" },
          { key: "value", label: "值" },
        ],
        rows: [
          { field: "键色", value: `${key.color}（${key.regions}）` },
          { field: "键色像素占比", value: percent(readings.key_share) },
          { field: "细节层残留键色", value: percent(readings.residual) },
          { field: "键色亮度上限（归一前）", value: readings.shade_max.toFixed(3) },
          { field: "高光底色（已减去）", value: readings.highlight_floor.toFixed(3) },
          { field: "有明显高光的键色像素", value: percent(readings.highlight_share) },
          { field: "键色区外圈去溢色的像素", value: String(readings.despilled) },
          { field: "工序", value: `${KEY_SPLIT_PROCESS.id} v${KEY_SPLIT_PROCESS.version}` },
        ],
      },
    ],
  );
}

/** 报告的「锚点」一步：参数（内容框坐标）与写入的帧坐标。 */
export function anchorsStep(given: readonly string[], stored: readonly string[]): ReportBlock {
  return step("锚点", `${stored.length} 个，已从内容框坐标换算成帧坐标`, [
    {
      kind: "TABLE",
      title: "锚点",
      columns: [
        { key: "given", label: "参数（内容框）" },
        { key: "stored", label: "写入（帧）" },
      ],
      rows: given.map((g, i) => ({ given: g, stored: stored[i] ?? "" })),
    },
  ]);
}
