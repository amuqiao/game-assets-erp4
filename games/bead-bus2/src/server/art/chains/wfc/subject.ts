// 「波函数坍缩」链路的主体剪影：按种子拼一个可爱的大主体（身体椭圆 + 头 + 耳朵或叶子 + 脚 + 肚皮），盖在花纹背景上。
// 像素画惯例：外轮廓与部件交界画 1 珠黑描边（后画的部件压在先画的上面，描边落在上层部件一侧，保证只有 1 珠宽）；
// 每个部件右下内侧 2 珠的阴影色（同色系更深一档）、左上一小块白高光；头上画眼睛（带高光）与腮红。
import type { SplitMix64 } from "../../../../shared/random.ts";

/** 每种填充色的阴影色（同色系更深一档）。 */
export const SHADE: Readonly<Record<string, string>> = {
  d: "c",
  e: "g",
  f: "y",
  g: "h",
  j: "k",
  l: "j",
  m: "l",
  n: "y",
  o: "n",
  p: "q",
  q: "r",
  s: "r",
  t: "u",
  u: "v",
  w: "v",
  x: "w",
  y: "h",
};
/** 主体可用的填充色。 */
export const SUBJECT_FILLS = ["f", "j", "l", "n", "o", "p", "q", "s", "t", "u", "w", "y"] as const;

const OUTLINE = "a";
const HIGHLIGHT = "d";

interface Part {
  readonly inside: (x: number, y: number) => boolean;
  readonly fill: string;
  /** 与下层部件的交界画描边（肚皮这类贴片不画）。 */
  readonly outline: boolean;
  readonly shade: boolean;
  /** 部件内的花纹（斑点或条纹）与花纹色。 */
  readonly texture?: { readonly kind: Texture; readonly color: string };
  /** 高光位置（部件左上内侧）。 */
  readonly highlight?: readonly [number, number];
}

const ellipse = (cx: number, cy: number, rx: number, ry: number) => (x: number, y: number) =>
  ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;

const unit = (rng: SplitMix64) => Number(rng.next() >> 11n) / 2 ** 53;
const between = (rng: SplitMix64, lo: number, hi: number) => lo + (hi - lo) * unit(rng);

export const TEXTURES = ["plain", "spots", "stripes"] as const;
export type Texture = (typeof TEXTURES)[number];

/** 花纹落在哪些格：斑点是错行排列的 2×2 点，条纹是每 4 行一道、按列小幅起伏的横纹。 */
const textured = (kind: Texture, x: number, y: number) =>
  kind === "spots"
    ? y % 5 < 2 && (x + 4 * (Math.floor(y / 5) % 2)) % 7 < 2
    : kind === "stripes"
      ? (y + (Math.floor(x / 3) % 2)) % 4 === 0
      : false;

export const SUBJECT_KINDS = ["animal", "fruit", "blob"] as const;
export type SubjectKind = (typeof SUBJECT_KINDS)[number];

/**
 * 在 `rows` 上画主体（原地返回新行）。`scale` 是主体相对画面短边的大小（0.5–1）；`avoid` 是背景已用的颜色，主体
 * 填充色尽量避开以保证对比。返回新行与主体类型。
 */
export function drawSubject(
  rows: readonly string[],
  scale: number,
  avoid: ReadonlySet<string>,
  rng: SplitMix64,
): { rows: string[]; kind: SubjectKind } {
  const height = rows.length;
  const width = (rows[0] as string).length;
  const kind = SUBJECT_KINDS[rng.below(SUBJECT_KINDS.length)] as SubjectKind;
  const fills = SUBJECT_FILLS.filter((c) => !avoid.has(c) && !avoid.has(SHADE[c] as string));
  const pool = fills.length >= 3 ? fills : [...SUBJECT_FILLS];
  const pick = () => pool.splice(rng.below(pool.length), 1)[0] as string;
  const main = pick();
  const second = pick();
  const belly = avoid.has("e") ? "d" : "e";
  const kindOfTexture = TEXTURES[rng.below(TEXTURES.length)] as Texture;
  const texture = { kind: kindOfTexture, color: kindOfTexture === "stripes" ? (SHADE[main] as string) : pick() };
  const s = (Math.min(width, height) / 38) * scale;
  const cx = width / 2 - 0.5 + between(rng, -1.5, 1.5);
  const parts: Part[] = [];
  const bodyRx = between(rng, 11, 14) * s;
  const bodyRy = between(rng, 12, 15) * s;
  const bodyCy = height - bodyRy - between(rng, 3, 6) * s;
  const footY = bodyCy + bodyRy * 0.85;
  const feet = (fill: string) => {
    for (const side of [-1, 1])
      parts.push({
        inside: ellipse(cx + side * bodyRx * 0.55, footY, 4.5 * s, 3 * s),
        fill,
        outline: true,
        shade: false,
      });
  };
  const body = (fill: string) =>
    parts.push({
      inside: ellipse(cx, bodyCy, bodyRx, bodyRy),
      fill,
      outline: true,
      shade: true,
      texture,
      highlight: [Math.round(cx - bodyRx * 0.55), Math.round(bodyCy - bodyRy * 0.55)],
    });
  const arms = (fill: string) => {
    for (const side of [-1, 1])
      parts.push({
        inside: ellipse(cx + side * bodyRx * 0.88, bodyCy - bodyRy * 0.05, 3 * s, 4.5 * s),
        fill,
        outline: true,
        shade: true,
      });
  };
  const tummy = () =>
    parts.push({
      inside: ellipse(cx, bodyCy + bodyRy * 0.25, bodyRx * 0.55, bodyRy * 0.5),
      fill: belly,
      outline: false,
      shade: false,
    });
  let face: { x: number; y: number; r: number } | null = null;
  if (kind === "animal") {
    const r = between(rng, 9, 11) * s;
    const hy = bodyCy - bodyRy - r * 0.35;
    feet(second);
    body(main);
    tummy();
    arms(main);
    for (const side of [-1, 1])
      parts.push({
        inside: ellipse(cx + side * r * 0.7, hy - r * 0.8, 3.8 * s, 4.5 * s),
        fill: main,
        outline: true,
        shade: false,
      });
    parts.push({
      inside: ellipse(cx, hy, r * 1.15, r),
      fill: main,
      outline: true,
      shade: true,
      texture,
      highlight: [Math.round(cx - r * 0.6), Math.round(hy - r * 0.55)],
    });
    face = { x: cx, y: hy + r * 0.1, r };
  } else if (kind === "fruit") {
    const r = Math.min(between(rng, 14, 17) * s, width / 2 - 2);
    const fy = height / 2 + between(rng, 1, 5) * s;
    parts.push({
      inside: ellipse(cx + r * 0.25, fy - r - 2 * s, 5 * s, 2.6 * s),
      fill: second,
      outline: true,
      shade: true,
    });
    parts.push({
      inside: ellipse(cx, fy, r, r * 1.05),
      fill: main,
      outline: true,
      shade: true,
      texture,
      highlight: [Math.round(cx - r * 0.55), Math.round(fy - r * 0.6)],
    });
    face = { x: cx, y: fy + r * 0.15, r: r * 0.75 };
  } else {
    feet(second);
    body(main);
    tummy();
    arms(main);
    face = { x: cx, y: bodyCy - bodyRy * 0.35, r: bodyRx * 0.7 };
  }

  const label = new Int16Array(width * height).fill(-1);
  parts.forEach((part, k) => {
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (part.inside(x, y)) label[x + y * width] = k;
  });
  const at = (x: number, y: number) =>
    (x < 0 || y < 0 || x >= width || y >= height ? -1 : label[x + y * width]) as number;
  const out = rows.map((r) => r.split(""));
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const k = at(x, y);
      if (k < 0) continue;
      const part = parts[k] as Part;
      const edge = [
        [x - 1, y],
        [x + 1, y],
        [x, y - 1],
        [x, y + 1],
      ].some(([nx, ny]) => {
        const m = at(nx as number, ny as number);
        return m !== k && (m < 0 || (m < k && part.outline));
      });
      const row = out[y] as string[];
      if (edge) row[x] = OUTLINE;
      else if (part.shade && (at(x + 1, y + 2) !== k || at(x + 2, y + 1) !== k)) row[x] = SHADE[part.fill] as string;
      else if (part.texture !== undefined && textured(part.texture.kind, x, y)) row[x] = part.texture.color;
      else row[x] = part.fill;
    }
  const paint = (x: number, y: number, c: string) => {
    const xi = Math.round(x);
    const yi = Math.round(y);
    if (at(xi, yi) >= 0) (out[yi] as string[])[xi] = c;
  };
  for (const part of parts)
    if (part.highlight !== undefined) {
      const [hx, hy] = part.highlight;
      paint(hx, hy, HIGHLIGHT);
      paint(hx + 1, hy, HIGHLIGHT);
      paint(hx, hy + 1, HIGHLIGHT);
    }
  if (face !== null) {
    const ex = Math.max(2, face.r * 0.42);
    const cheek = main === "l" || main === "m" ? "j" : "l";
    for (const side of [-1, 1]) {
      const x0 = Math.round(face.x + side * ex - 0.5);
      const y0 = Math.round(face.y - 1);
      paint(x0, y0, OUTLINE);
      paint(x0 + 1, y0, OUTLINE);
      paint(x0, y0 + 1, OUTLINE);
      paint(x0 + 1, y0 + 1, OUTLINE);
      paint(x0, y0, HIGHLIGHT);
      paint(x0 + side * 2, y0 + 2, cheek);
      paint(x0 + side * 2 + 1, y0 + 2, cheek);
    }
    paint(face.x - 0.5, face.y + 1.5, OUTLINE);
    paint(face.x + 0.5, face.y + 1.5, OUTLINE);
  }
  return { rows: out.map((r) => r.join("")), kind };
}
