// 工具「解码画作」（ADR-0027 §8，B2-0006 §9）：评估前的预处理——把一张调色板 PNG（一格一像素，与导入画作同一个读取器
// `readArtworkPng`）读成网格行字符串，并认出预设尺寸，结果可以直接交给 `artwork_evaluate` / `picture_readings`。
// 只做无损读取，不清理、不换色、不缩放：评估器要量的就是这张图本身。颜色不在调色板里、透明度不是 0 或 255 的 PNG
// 读不了，按入参错误返回（422），由调用方先映射到调色板。
import { defineTool, z } from "@erp4/sdk";
import { ART_SIZES } from "../../shared/artwork/sizes.ts";
import { EMPTY_CELL } from "../../shared/core/palette.ts";
import { SIZE_KEYS, type SizeKey } from "../../shared/sizes.ts";
import { readArtworkPng } from "../art/artwork-file.ts";

/** 一张 PNG 的 base64 上限：64×64 的调色板 PNG 远小于它。 */
const DATA_MAX = 256 * 1024;

const Input = z
  .strictObject({
    data: z
      .base64()
      .max(DATA_MAX)
      .meta({ description: "PNG 文件的 base64（标准字母表）；一格一像素，每个不透明像素是调色板里的一色，透明为空格" }),
  })
  .superRefine((input, issue) => {
    const read = readArtworkPng(Buffer.from(input.data, "base64"));
    if ("problems" in read)
      for (const message of read.problems) issue.addIssue({ code: "custom", path: ["data"], message });
  });

export const artworkDecodeTool = defineTool({
  name: "artwork_decode",
  title: "解码画作",
  description: [
    "评估前的预处理：把一张调色板 PNG（一格一像素）读成网格，并认出它是哪个预设尺寸。纯计算、确定，只读不改图。",
    'rows：自上而下每行一个字符串，字符是调色板键或空格 "."，可直接作为 artwork_evaluate / picture_readings 的 rows。',
    "size：宽高等于某个预设尺寸时为其键（artwork_evaluate 要它），否则为 null（只能用 picture_readings 量）。",
    "colors：用到的颜色数；empty：空格数。",
  ].join("\n"),
  input: Input,
  output: z.strictObject({
    width: z.int(),
    height: z.int(),
    rows: z.array(z.string()),
    size: z.enum(SIZE_KEYS as [SizeKey, ...SizeKey[]]).nullable(),
    colors: z.int(),
    empty: z.int(),
  }),
  run: ({ data }) => {
    const read = readArtworkPng(Buffer.from(data, "base64"));
    if ("problems" in read)
      throw new Error(`artwork_decode: input passed validation but failed to read: ${read.problems[0]}`);
    const { width, height, rows } = read.grid;
    const cells = rows.join("");
    return {
      width,
      height,
      rows: [...rows],
      size: ART_SIZES.find((s) => s.width === width && s.height === height)?.key ?? null,
      colors: new Set(cells.replaceAll(EMPTY_CELL, "")).size,
      empty: [...cells].filter((c) => c === EMPTY_CELL).length,
    };
  },
  examples: [
    {
      // 2×2：红、白 / 空、黑。
      data: "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFUlEQVR4XmP4Yar3HwQYQEBEQO4/AFQLB5iTBvglAAAAAElFTkSuQmCC",
    },
  ],
});
