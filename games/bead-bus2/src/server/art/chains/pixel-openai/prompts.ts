// 付费出图的三套提示词（B2-0017 §4）：整张出图、角色层、背景。三套都按同一张卡（`look.ts`）填词，都写明画面网格
// （预设尺寸的格子，一格一个大方块），角色层与背景是同一张画的两层，格子一样大。构图（主体多大、露哪一部分）由卡的
// 取景决定。末尾接生效的画面禁令。
import type { ArtSize } from "../../sizes.ts";
import { canvasGrid } from "./grid.ts";
import type { Card } from "./look.ts";

const tail = (bans: readonly string[], first: string) => `${[first, ...bans.map((b) => `no ${b}`)].join(", ")}.`;

/**
 * 网格：整张画只有画布网格那么多像素（38×52 的画布网格是 38×57），每个像素是同一网格上一样大的清晰方块，最近邻放大；
 * 画布比预设多出的行（列）会被裁掉，主体放在中间。
 */
function gridLine(size: ArtSize): string {
  const { cols, rows } = canvasGrid(size);
  const cut =
    rows > size.height
      ? ` The top and bottom ${Math.ceil((rows - size.height) / 2)} rows will be cut off, so keep everything important inside the middle ${size.height} rows.`
      : cols > size.width
        ? ` The left and right ${Math.ceil((cols - size.width) / 2)} columns will be cut off, so keep everything important inside the middle ${size.width} columns.`
        : "";
  return `The whole picture is only ${cols} pixels wide and ${rows} pixels tall: every pixel is a large, crisp, equal-sized square block on one grid, upscaled with nearest-neighbor.${cut}`;
}

/**
 * 主体：角色是大头 Q 版、三分之四侧身、拿道具或在做动作；物件是带小笑脸的可爱物件（物件词自带冠词，如「a slice of
 * pizza」）。抽到的配饰两类都戴，互动接在后面——签不按主体类别过滤，离谱组合是抽卡的乐趣。
 */
function subjectLine(card: Card): string {
  const who =
    card.subject_kind === "character"
      ? `a cute chibi character (subject: ${card.subject}) with a big head, seen in three-quarter view, holding a prop or doing something playful, wearing ${card.accessory} and a colorful outfit with stripes, spots or patches`
      : `${card.subject}, drawn cute with a small happy face, wearing ${card.accessory} and decorated with simple patterns`;
  return card.interaction === null ? who : `${who}, ${card.interaction}`;
}

/** 主体的画法：1 格闭合深描边、两三级平涂明暗、粉腮红、小黑眼带一格白高光。 */
const subjectStyle =
  "The subject has a dark, closed one-pixel outline, two or three flat tones of shading on each part, pink blush and simple small dark eyes with one white highlight. Details are 2 or 3 pixels wide, with only a few single-pixel highlights.";

const flatColors = (colors: number) =>
  `Bold saturated flat colors, about ${colors} colors in total: no gradients, no anti-aliasing, no blur, no dithering.`;

/**
 * 整张出图（版本 13：物件也戴配饰）：主体＋取景＋互动＋场景，画风沿用版本 11（霓虹撞色背景只画 2–4 件大物件、空隙填宽色带，物件
 * 同色深浅两级与简单花纹）。删掉版本 11 写死的「主体占六成、被一条画边裁掉」，改由取景决定。
 */
export function wholePrompt(card: Card, size: ArtSize, bans: readonly string[]): string {
  return [
    `Very low-resolution pixel art for a bead puzzle game: ${subjectLine(card)}.`,
    gridLine(size),
    `Framing: the subject is ${card.framing_en}.`,
    subjectStyle,
    `The background is ${card.scene}: only two to four big, simple objects, each at least 8 pixels wide, in bold, saturated, unrealistic colors, each object shaded with a lighter and a darker tone of its own color and decorated with a simple pattern such as stripes or dots; the gaps between them are filled with a few broad color bands; no plain sky, no plain grass, no abstract rectangles, no small scattered objects, no confetti.`,
    `The main colors of the whole picture are ${card.scheme}; the subject keeps its own natural colors.`,
    flatColors(card.colors),
    tail(bans, "No text, no letters, no frame, no border, no watermark"),
  ].join(" ");
}

/**
 * 角色层（版本 4：物件也戴配饰）：同一张画的前景层，主体按取景放在画面里，被画边裁掉的部分不画；互动的容器或道具画进这一层；其余
 * 全透明。颜色少几种，留给背景。
 */
export function spritePrompt(card: Card, size: ArtSize, colors: number, bans: readonly string[]): string {
  return [
    `The foreground layer of a very low-resolution pixel art picture for a bead puzzle game: ${subjectLine(card)}.`,
    gridLine(size),
    `Framing: the subject is ${card.framing_en}; whatever falls outside the picture edges is simply not drawn.`,
    "Everything around the subject is fully transparent: no background, no ground, no shadow, no scenery.",
    subjectStyle,
    flatColors(Math.max(5, colors - 3)),
    tail(bans, "No text, no frame, no border, no watermark"),
  ].join(" ");
}

/**
 * 背景（版本 3，提示词同版本 1）：同一张画的背景层，没有角色；色相多、明度近——许多中等柔和色块与宽色带（5–7 种鲜艳色
 * 相，相邻区域明度接近），无花纹、无黑、物件不描边，一切至少 3 格宽。
 */
export function backdropPrompt(card: Card, size: ArtSize, bans: readonly string[]): string {
  return [
    `Very low-resolution pixel art background for a bead puzzle game: ${card.scene}, with no characters, no people and no animals. It is a backdrop behind a character: colorful, but it never competes with the character.`,
    `${gridLine(size)} Because the picture is so small, every shape and band is at least 3 pixels wide.`,
    "The scene is broken into many medium-sized soft shapes and wide color bands (each about 4 to 10 pixels across) in five to seven different bright hues such as pink, cyan, yellow, lilac, mint and orange; neighboring areas differ in hue but are close in brightness, so the background reads as a colorful mosaic with low contrast. Objects are simple shapes without dark outlines; no black, no very dark colors, no stripes, no checks, no zigzags, no thin lines, no single scattered pixels.",
    `The main colors are ${card.scheme} plus the other bright hues, about ${card.colors} colors in total: no anti-aliasing, no blur, no dithering.`,
    tail(bans, "No text, no letters, no frame, no border, no watermark"),
  ].join(" ");
}
