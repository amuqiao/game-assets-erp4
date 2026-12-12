// 查看与量测：给本地复查用的读数（`measureImage`）与带标签的对照图（`contactSheet`）。`erp4 png measure`、`erp4 png sheet`
// 直接调它们（ADR-0038 §3），游戏服务端也可以用。只做几何与像素统计，不判定画得对不对。
import { type Box, blankImage, CONTENT_ALPHA_MIN, contentBox, type RgbaImage, resizeRgba } from "./frames.ts";
import {
  DEFAULT_KEY_COLOR,
  DEFAULT_KEY_TOLERANCE,
  type KeyTolerance,
  keyWeight,
  parseHexColor,
  type Rgb,
} from "./layers.ts";

export interface ImageMeasure {
  readonly width: number;
  readonly height: number;
  /** alpha ≥ `CONTENT_ALPHA_MIN` 的像素的包围盒；全透明时为 null。 */
  readonly content: Box | null;
  /** 全部像素里全透明、半透明、不透明各占多少（0–1）。 */
  readonly alpha: { readonly transparent: number; readonly partial: number; readonly opaque: number };
  /** 可见像素里键色的占比（按键色权重与 alpha 加权，0–1）。 */
  readonly key_share: number;
  /**
   * 左右对称度（0–1，1 为完全对称），以内容框的竖直中线为轴：`silhouette` 是剪影（alpha ≥ `CONTENT_ALPHA_MIN`）与它的
   * 镜像的交并比；`color` 是剪影并集里像素与镜像像素的相近程度（1 − 预乘 RGB 平均绝对差 / 255）。全透明时都为 null。
   */
  readonly symmetry: { readonly silhouette: number | null; readonly color: number | null };
  /**
   * 去溢色残留：可见像素里键色权重大于 0、小于 0.5 的（带一点键色的边，拆层后会留成色边）的个数与占比。
   */
  readonly despill_residue: { readonly pixels: number; readonly share: number };
}

const round4 = (v: number) => Math.round(v * 10000) / 10000;

/** 量一张图：尺寸、内容框、alpha 分布、键色占比、左右对称度、去溢色残留（键色默认 `#FF00FF`）。 */
export function measureImage(
  image: RgbaImage,
  keyHex: string = DEFAULT_KEY_COLOR,
  tolerance: KeyTolerance = DEFAULT_KEY_TOLERANCE,
): ImageMeasure {
  const key = parseHexColor(keyHex);
  const { width, height, data } = image;
  const total = width * height;
  let transparent = 0;
  let opaque = 0;
  let visible = 0;
  let keyMass = 0;
  let alphaMass = 0;
  let residue = 0;
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] as number;
    if (a === 0) {
      transparent++;
      continue;
    }
    if (a === 255) opaque++;
    visible++;
    const k = keyWeight(data[i] as number, data[i + 1] as number, data[i + 2] as number, key, tolerance);
    keyMass += (k * a) / 255;
    alphaMass += a / 255;
    if (k > 0 && k < 0.5) residue++;
  }
  const content = contentBox(image);
  return {
    width,
    height,
    content,
    alpha: {
      transparent: round4(transparent / total),
      partial: round4((total - transparent - opaque) / total),
      opaque: round4(opaque / total),
    },
    key_share: alphaMass === 0 ? 0 : round4(keyMass / alphaMass),
    symmetry: content === null ? { silhouette: null, color: null } : symmetryOf(image, content),
    despill_residue: { pixels: residue, share: visible === 0 ? 0 : round4(residue / visible) },
  };
}

function symmetryOf(image: RgbaImage, box: Box): { silhouette: number; color: number } {
  const { data, width } = image;
  const solid = (x: number, y: number) => (data[(y * width + x) * 4 + 3] as number) >= CONTENT_ALPHA_MIN;
  let both = 0;
  let either = 0;
  let difference = 0;
  for (let y = box.y; y < box.y + box.height; y++)
    for (let x = box.x; x < box.x + box.width; x++) {
      const mirror = 2 * box.x + box.width - 1 - x;
      const [s, m] = [solid(x, y), solid(mirror, y)];
      if (s && m) both++;
      if (!(s || m)) continue;
      either++;
      const o = (y * width + x) * 4;
      const p = (y * width + mirror) * 4;
      let d = 0;
      for (let c = 0; c < 3; c++)
        d += Math.abs(
          ((data[o + c] as number) * (data[o + 3] as number)) / 255 -
            ((data[p + c] as number) * (data[p + 3] as number)) / 255,
        );
      difference += d / 3;
    }
  return { silhouette: round4(both / either), color: round4(1 - difference / either / 255) };
}

// ---- 文字：3 × 5 点阵（大写字母、数字与常用符号；小写按大写画，其余字符画成「?」） ---------------------------------

/** 每个字 5 行、每行 3 列，行间用空格隔开。 */
const GLYPHS: Readonly<Record<string, string>> = {
  A: ".#. #.# ### #.# #.#",
  B: "##. #.# ##. #.# ##.",
  C: ".## #.. #.. #.. .##",
  D: "##. #.# #.# #.# ##.",
  E: "### #.. ##. #.. ###",
  F: "### #.. ##. #.. #..",
  G: ".## #.. #.# #.# .##",
  H: "#.# #.# ### #.# #.#",
  I: "### .#. .#. .#. ###",
  J: "..# ..# ..# #.# .#.",
  K: "#.# #.# ##. #.# #.#",
  L: "#.. #.. #.. #.. ###",
  M: "#.# ### ### #.# #.#",
  N: "##. #.# #.# #.# #.#",
  O: ".#. #.# #.# #.# .#.",
  P: "##. #.# ##. #.. #..",
  Q: ".#. #.# #.# ##. .##",
  R: "##. #.# ##. #.# #.#",
  S: ".## #.. .#. ..# ##.",
  T: "### .#. .#. .#. .#.",
  U: "#.# #.# #.# #.# ###",
  V: "#.# #.# #.# #.# .#.",
  W: "#.# #.# ### ### #.#",
  X: "#.# #.# .#. #.# #.#",
  Y: "#.# #.# .#. .#. .#.",
  Z: "### ..# .#. #.. ###",
  "0": "### #.# #.# #.# ###",
  "1": ".#. ##. .#. .#. ###",
  "2": "##. ..# .#. #.. ###",
  "3": "##. ..# .#. ..# ##.",
  "4": "#.# #.# ### ..# ..#",
  "5": "### #.. ##. ..# ##.",
  "6": ".## #.. ### #.# ###",
  "7": "### ..# .#. .#. .#.",
  "8": "### #.# ### #.# ###",
  "9": "### #.# ### ..# ##.",
  " ": "... ... ... ... ...",
  "-": "... ... ### ... ...",
  _: "... ... ... ... ###",
  ".": "... ... ... ... .#.",
  ",": "... ... ... .#. #..",
  ":": "... .#. ... .#. ...",
  "/": "..# ..# .#. #.. #..",
  "(": ".#. #.. #.. #.. .#.",
  ")": ".#. ..# ..# ..# .#.",
  "#": "#.# ### #.# ### #.#",
  "+": "... .#. ### .#. ...",
  "=": "... ### ... ### ...",
  "%": "#.. ..# .#. #.. ..#",
  "?": "##. ..# .#. ... .#.",
};

/** 文字的像素宽（每字 3 列加 1 列间隔，乘以倍数）。 */
export function textWidth(text: string, scale: number): number {
  return text.length === 0 ? 0 : (text.length * 4 - 1) * scale;
}

/** 在图上画一行文字（3 × 5 点阵按 `scale` 放大，左上角在 x, y），超出图的部分不画。 */
export function drawText(image: RgbaImage, text: string, x: number, y: number, scale: number, color: Rgb): void {
  [...text].forEach((char, n) => {
    const glyph = (GLYPHS[char.toUpperCase()] ?? (GLYPHS["?"] as string)).replaceAll(" ", "");
    for (let i = 0; i < 15; i++) {
      if (glyph[i] !== "#") continue;
      const gx = x + (n * 4 + (i % 3)) * scale;
      const gy = y + Math.floor(i / 3) * scale;
      for (let dy = 0; dy < scale; dy++)
        for (let dx = 0; dx < scale; dx++) {
          const [px, py] = [gx + dx, gy + dy];
          if (px < 0 || py < 0 || px >= image.width || py >= image.height) continue;
          image.data.set([...color, 255], (py * image.width + px) * 4);
        }
    }
  });
}

// ---- 对照图 ---------------------------------------------------------------------------------------------------------

export interface ContactSheetOptions {
  /** 每行几格。 */
  readonly columns: number;
  /** 格底：`checker`（灰白棋盘格，看透明边）或纯色。 */
  readonly background: "checker" | Rgb;
  readonly title?: string;
}

/** 对照图的尺寸上限（与 `PNG_LIMITS.maxDimension` 一致：超出时各格等比缩小）。 */
export const CONTACT_SHEET_MAX = 2048;
const GAP = 12;
const LABEL_SCALE = 2;
const TITLE_SCALE = 3;
const CHECKER = 8;
const PAGE: Rgb = [40, 44, 52];
const INK: Rgb = [235, 235, 235];

/**
 * 带标签的对照图：各图按阅读顺序排成 `columns` 列，格大小取最大的图（整张超过 2048 时各图同一比例缩小），每张在格里
 * 居中、按 alpha 叠在格底上，标签写在格下，标题写在最上面。输出不透明。
 */
export function contactSheet(
  items: readonly { readonly image: RgbaImage; readonly label?: string }[],
  options: ContactSheetOptions,
): RgbaImage {
  if (items.length === 0) throw new RangeError("contactSheet: no images");
  if (!Number.isInteger(options.columns) || options.columns < 1)
    throw new RangeError(`contactSheet: columns ${options.columns}`);
  const columns = Math.min(options.columns, items.length);
  const rows = Math.ceil(items.length / columns);
  const labelHeight = items.some((item) => (item.label ?? "") !== "") ? 5 * LABEL_SCALE + GAP / 2 : 0;
  const titleHeight = (options.title ?? "") === "" ? 0 : 5 * TITLE_SCALE + GAP;
  let cellW = Math.max(...items.map((item) => item.image.width));
  let cellH = Math.max(...items.map((item) => item.image.height));
  const sheetW = (w: number) => columns * (w + GAP) + GAP;
  const sheetH = (h: number) => titleHeight + rows * (h + labelHeight + GAP) + GAP;
  const fit = Math.min(
    1,
    (CONTACT_SHEET_MAX - GAP - columns * GAP) / (columns * cellW),
    (CONTACT_SHEET_MAX - GAP - titleHeight - rows * (labelHeight + GAP)) / (rows * cellH),
  );
  if (!(fit > 0)) throw new RangeError("contactSheet: too many images to fit 2048 px");
  cellW = Math.max(1, Math.floor(cellW * fit));
  cellH = Math.max(1, Math.floor(cellH * fit));
  const out = blankImage(sheetW(cellW), sheetH(cellH));
  for (let i = 0; i < out.data.length; i += 4) out.data.set([...PAGE, 255], i);
  if (titleHeight > 0) drawText(out, options.title as string, GAP, GAP, TITLE_SCALE, INK);
  items.forEach((item, n) => {
    const x0 = GAP + (n % columns) * (cellW + GAP);
    const y0 = titleHeight + GAP + Math.floor(n / columns) * (cellH + labelHeight + GAP);
    for (let y = 0; y < cellH; y++)
      for (let x = 0; x < cellW; x++) {
        const ground: Rgb =
          options.background === "checker"
            ? (Math.floor(x / CHECKER) + Math.floor(y / CHECKER)) % 2 === 0
              ? [204, 204, 204]
              : [255, 255, 255]
            : options.background;
        out.data.set([...ground, 255], ((y0 + y) * out.width + x0 + x) * 4);
      }
    const w = Math.max(1, Math.round(item.image.width * fit));
    const h = Math.max(1, Math.round(item.image.height * fit));
    const image = fit === 1 ? item.image : resizeRgba(item.image, w, h);
    const [ox, oy] = [x0 + Math.floor((cellW - w) / 2), y0 + Math.floor((cellH - h) / 2)];
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const s = (y * w + x) * 4;
        const a = (image.data[s + 3] as number) / 255;
        if (a === 0) continue;
        const o = ((oy + y) * out.width + ox + x) * 4;
        for (let c = 0; c < 3; c++)
          out.data[o + c] = Math.round((image.data[s + c] as number) * a + (out.data[o + c] as number) * (1 - a));
      }
    const label = item.label ?? "";
    if (label !== "") {
      const maxChars = Math.max(1, Math.floor((cellW + LABEL_SCALE) / (4 * LABEL_SCALE)));
      drawText(
        out,
        label.length > maxChars ? label.slice(0, maxChars) : label,
        x0,
        y0 + cellH + GAP / 2,
        LABEL_SCALE,
        INK,
      );
    }
  });
  return out;
}
