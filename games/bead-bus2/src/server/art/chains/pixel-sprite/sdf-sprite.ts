// 像素画链路「程序角色」（B2-0016 §7）：用二维有向距离场（SDF，Inigo Quilez 的图元与平滑并）把头、身、耳、手脚、配件
// 组合成 chibi 角色（身体模板 + 比例按种子抽，部件成对摆放，左右基本对称——Bollinger「Pixel Robots」与
// pixel-sprite-generator 的「模板 + 镜像 + 描边」思路），栅格化后：主体外圈与部件之间画 1 珠闭合深色描边，每个部件按
// SDF 梯度与光照方向取三阶明度（亮边 / 本色 / 背光暗边，另加上层部件的投影），再画脸（眼、高光、嘴、腮红）；背景是
// 按种子抽的忙碌花纹。纯程序、免费、确定。
import { choice, z } from "@erp4/sdk";
import { PALETTE } from "../../../../shared/palette.ts";
import { SplitMix64, splitMix64 } from "../../../../shared/random.ts";
import type { ArtSize } from "../../sizes.ts";
import { type ChainCandidate, type ChainInfo, chainParams, defineLeafChain } from "../kit.ts";
import { FIELDS, type Field, paintBackdrop, SPRINKLES, type Sprinkle } from "./backdrop.ts";
import {
  BODY_RAMPS,
  between,
  Canvas,
  chance,
  N4,
  OUTLINE_KEYS,
  outerRing,
  PATCH_RAMPS,
  pickOne,
  type Ramp,
  shuffled,
} from "./common.ts";
import { capsule, circle, ellipse, gradient, roundedBox, type Sdf, smoothUnion, triangle, union } from "./sdf.ts";

export const SDF_SPRITE: ChainInfo = {
  key: "art_sdf_sprite",
  title: "程序角色",
  version: 1,
  source_kind: "procedural",
};

export const BODY_PLANS = ["cat", "bear", "bunny", "chick", "blob"] as const;
type BodyPlan = (typeof BODY_PLANS)[number];

export const SdfSpriteParams = chainParams(
  {
    body_plan: choice({ auto: "按种子抽", cat: "猫", bear: "熊", bunny: "兔", chick: "小鸡", blob: "团子" })
      .default("auto")
      .meta({ title: "身体模板", description: "角色的身体模板；默认按种子抽" }),
    body_scale: z
      .number()
      .min(0.4)
      .max(0.85)
      .default(0.72)
      .meta({ title: "主体比例", description: "头宽占画宽的比例（0.4–0.85，默认 0.72）；高度放不下时按高度收" }),
    palette_size: z
      .int()
      .min(6)
      .max(16)
      .default(12)
      .meta({ title: "调色板大小", description: "目标颜色数（6–16，默认 12），按尺寸的颜色区间收；主体用剩的给背景" }),
    shade_width: z
      .number()
      .min(0)
      .max(3)
      .default(1.5)
      .meta({ title: "明暗带宽", description: "亮边与背光暗边的宽度（格，0–3，默认 1.5）；0 即平涂" }),
    corner_aa: z
      .boolean()
      .default(true)
      .meta({ title: "内角抗锯齿", description: "描边台阶内角改用部件暗阶（像素画手工 AA，默认开）" }),
    field_pattern: choice({
      auto: "按种子抽",
      checker: "棋盘",
      gingham: "格纹",
      argyle: "菱格",
      bricks: "砖纹",
      stripes: "断条纹",
    })
      .default("auto")
      .meta({ title: "底纹", description: "背景的双色平铺底纹；默认按种子抽" }),
    sprinkle: choice({ auto: "按种子抽", confetti: "彩纸屑", stars: "星点", dots: "圆点" })
      .default("auto")
      .meta({ title: "点缀", description: "底纹上撒的小件；默认按种子抽" }),
    motif_density: z
      .number()
      .min(0)
      .max(1)
      .default(0.8)
      .meta({ title: "花纹密度", description: "背景小件的密度（0–1，默认 0.8）" }),
  },
  { candidates: { min: 1, max: 16, default: 6 }, count: 1 },
);
export type SdfSpriteParams = z.output<typeof SdfSpriteParams>;

/** 一个部件：距离场、材质、是否对下层与外界描线、是否取明暗、是否「皮毛」（接受花斑）。按数组顺序从下往上画。 */
interface Part {
  readonly sdf: Sdf;
  readonly ramp: Ramp;
  readonly line: boolean;
  readonly shade: boolean;
  readonly skin: boolean;
}

/** 贴花（脸、花斑、扣子、高光点）：不描线、不取明暗，画在部件之上；`onSkin` 的只落在皮毛部件的非描线格上。 */
interface Decal {
  readonly sdf: Sdf;
  readonly key: string;
  readonly onSkin: boolean;
}

interface Figure {
  readonly parts: Part[];
  readonly decals: Decal[];
}

/** 光照来向（左上）：梯度与它的点积越大越亮。 */
const LIGHT: readonly [number, number] = [-0.55 / Math.hypot(0.55, 0.85), -0.85 / Math.hypot(0.55, 0.85)];

const intersect =
  (a: Sdf, b: Sdf): Sdf =>
  (x, y) =>
    Math.max(a(x, y), b(x, y));

/** 按种子搭一个角色（单位长 = 头的横半径 `u` 格），返回部件与贴花。 */
function buildFigure(plan: BodyPlan, width: number, height: number, p: SdfSpriteParams, rng: SplitMix64): Figure {
  const skin = pickOne(rng, BODY_RAMPS);
  const patch = pickOne(
    rng,
    PATCH_RAMPS.filter((r) => r.base !== skin.base && r.base !== skin.hi),
  );
  const blush = ["l", "m", "f", "j"].find((k) => k !== skin.base && k !== skin.hi && k !== patch.base) as string;
  const trim = pickOne(
    rng,
    BODY_RAMPS.filter((r) => r.base !== skin.base && r.base !== patch.base && r.base !== "d" && r.base !== "c"),
  );
  const leaf: Ramp = { hi: "p", base: "q", lo: "r" };
  const headRy = between(rng, 0.8, 0.94);
  const bodyRx = between(rng, 0.6, 0.8);
  const bodyRy = between(rng, 0.5, 0.64);
  const bodyCy = headRy - 0.32 + bodyRy;
  const feetCy = bodyCy + bodyRy * 0.82;
  const merged = plan === "chick" || plan === "blob";
  const earTop = { cat: -1.3, bear: -1.0, bunny: -1.95, chick: -headRy - 0.3, blob: -headRy - 0.3 }[plan];
  const bottom = merged ? bodyCy + bodyRy + 0.05 : feetCy + 0.2;
  const extent = bottom - earTop;
  const u = Math.min((p.body_scale * (width - 2)) / 2, (height - 4) / extent);
  const cx = width / 2;
  const cy = (height - extent * u) / 2 - earTop * u;
  // 头坐标（单位长）→ 格坐标。
  const X = (v: number) => cx + v * u;
  const Y = (v: number) => cy + v * u;
  const parts: Part[] = [];
  const decals: Decal[] = [];
  const pair = (make: (side: 1 | -1) => Sdf) => union(make(-1), make(1));
  const add = (sdf: Sdf, ramp: Ramp, o: { line?: boolean; shade?: boolean } = {}) =>
    parts.push({ sdf, ramp, line: o.line ?? true, shade: o.shade ?? true, skin: ramp === skin });
  const flat = (k: string): Ramp => ({ hi: k, base: k, lo: k });
  const decal = (sdf: Sdf, key: string, onSkin = false) => decals.push({ sdf, key, onSkin });

  const head = ellipse(X(0), Y(0), u, headRy * u);
  const body = ellipse(X(0), Y(bodyCy), bodyRx * u, bodyRy * u);
  // 耳在头后面，先画。
  if (plan === "cat") {
    const ear = (s: 1 | -1, k: number) =>
      triangle(
        [
          [X(s * 0.95 * k), Y(-0.25)],
          [X(s * 0.78), Y(-1.22 + (1 - k) * 0.5)],
          [X(s * 0.28 * (2 - k)), Y(-0.72)],
        ],
        0.12 * u,
      );
    add(
      pair((s) => ear(s, 1)),
      skin,
    );
    add(
      pair((s) => ear(s, 0.72)),
      flat(blush),
      { line: false, shade: false },
    );
  } else if (plan === "bear") {
    add(
      pair((s) => circle(X(s * 0.72), Y(-0.66), 0.32 * u)),
      skin,
    );
    add(
      pair((s) => circle(X(s * 0.72), Y(-0.66), 0.16 * u)),
      patch,
      { line: false, shade: false },
    );
  } else if (plan === "bunny") {
    const tilt = between(rng, 0, 0.12);
    add(
      pair((s) => ellipse(X(s * (0.36 + tilt)), Y(-1.3), 0.21 * u, 0.62 * u)),
      skin,
    );
    add(
      pair((s) => ellipse(X(s * (0.36 + tilt)), Y(-1.25), 0.09 * u, 0.42 * u)),
      flat(blush),
      { line: false, shade: false },
    );
  }
  const outfit = merged ? "none" : pickOne(rng, ["none", "overalls", "scarf"] as const);
  if (!merged) {
    // 脚在身后、手在身前。
    add(
      pair((s) => ellipse(X(s * bodyRx * 0.5), Y(feetCy), 0.3 * u, 0.2 * u)),
      skin,
    );
    add(body, skin);
    if (outfit === "overalls") {
      const bib = intersect(body, roundedBox(X(0), Y(bodyCy + bodyRy * 0.45), bodyRx * u, bodyRy * 0.75 * u, 0.1 * u));
      add(bib, trim);
      for (const s of [-1, 1] as const) {
        add(intersect(body, capsule(X(s * 0.26), Y(bodyCy - bodyRy), X(s * 0.26), Y(bodyCy), 0.06 * u)), trim, {
          line: false,
        });
        decal(circle(X(s * 0.26) - 0.5, Y(bodyCy - bodyRy * 0.25), 0.6), trim.hi === "d" ? "o" : "d");
      }
    } else add(ellipse(X(0), Y(bodyCy + 0.06), bodyRx * 0.58 * u, bodyRy * 0.6 * u), patch, { line: false });
    add(
      pair((s) =>
        capsule(
          X(s * bodyRx * 0.72),
          Y(bodyCy - bodyRy * 0.45),
          X(s * bodyRx * 0.98),
          Y(bodyCy + bodyRy * 0.2),
          0.17 * u,
        ),
      ),
      skin,
    );
    add(head, skin);
  } else {
    const whole = smoothUnion(0.35 * u, head, body);
    if (plan === "chick") {
      add(
        triangle(
          [
            [X(-0.05), Y(-headRy - 0.28)],
            [X(0.12), Y(-headRy + 0.1)],
            [X(-0.2), Y(-headRy + 0.1)],
          ],
          0.04 * u,
        ),
        skin,
      );
      add(
        pair((s) => ellipse(X(s * bodyRx * 0.45), Y(bodyCy + bodyRy + 0.02), 0.22 * u, 0.12 * u)),
        { hi: "o", base: "n", lo: "y" },
      );
      add(whole, skin);
      add(ellipse(X(0), Y(bodyCy + 0.12), bodyRx * 0.55 * u, bodyRy * 0.5 * u), patch, { line: false });
      add(
        pair((s) => ellipse(X(s * 0.9), Y(bodyCy - 0.05), 0.2 * u, 0.32 * u)),
        skin,
      );
    } else {
      add(capsule(X(0), Y(-headRy - 0.25), X(0), Y(-headRy + 0.1), 0.06 * u), leaf);
      add(
        pair((s) => ellipse(X(s * 0.2), Y(-headRy - 0.2), 0.2 * u, 0.09 * u)),
        leaf,
      );
      add(
        pair((s) => ellipse(X(s * bodyRx * 0.5), Y(bodyCy + bodyRy * 0.95), 0.26 * u, 0.16 * u)),
        skin,
      );
      add(whole, skin);
      add(ellipse(X(0), Y(bodyCy + 0.1), bodyRx * 0.62 * u, bodyRy * 0.6 * u), patch, { line: false });
      add(
        pair((s) => capsule(X(s * 0.92), Y(bodyCy - 0.15), X(s * 1.05), Y(bodyCy + 0.15), 0.13 * u)),
        skin,
      );
    }
  }
  if (plan === "bear") add(ellipse(X(0), Y(0.36), 0.3 * u, 0.2 * u), patch, { line: false, shade: false });
  if (outfit === "scarf") add(roundedBox(X(0), Y(headRy - 0.02), bodyRx * 0.95 * u, 0.11 * u, 0.08 * u), trim);

  // 发饰：蝴蝶结（头顶一侧，非对称点缀）。
  if (chance(rng, 0.45)) {
    const s = pickOne(rng, [-1, 1] as const);
    const bx = s * 0.5;
    const by = -headRy * 0.78;
    const wing = (k: 1 | -1) =>
      triangle(
        [
          [X(bx), Y(by)],
          [X(bx + k * 0.32), Y(by - 0.2)],
          [X(bx + k * 0.32), Y(by + 0.2)],
        ],
        0.03 * u,
      );
    add(union(wing(-1), wing(1)), trim);
    add(circle(X(bx), Y(by), 0.08 * u), trim, { shade: false });
  }

  // 皮毛花斑：虎斑（额头竖纹 + 两颊横纹）或圆斑，只落在皮毛上。
  const markings = pickOne(
    rng,
    plan === "cat"
      ? (["stripes", "stripes", "spots"] as const)
      : merged
        ? (["spots", "stripes"] as const)
        : (["none", "spots", "stripes"] as const),
  );
  if (markings === "stripes") {
    for (const dx of [-0.2, 0, 0.2])
      decal(capsule(X(dx), Y(-headRy + 0.02), X(dx), Y(-headRy + 0.28), 0.5), skin.lo, true);
    for (const s of [-1, 1] as const)
      for (const dy of [0.0, 0.16]) decal(capsule(X(s * 0.98), Y(dy), X(s * 0.8), Y(dy + 0.03), 0.5), skin.lo, true);
    if (!merged)
      for (const s of [-1, 1] as const)
        decal(capsule(X(s * bodyRx), Y(bodyCy - 0.05), X(s * bodyRx * 0.7), Y(bodyCy), 0.5), skin.lo, true);
  } else if (markings === "spots") {
    const spot = skin.lo;
    for (let k = 0; k < 2; k++) {
      const sx = between(rng, 0.25, 0.7);
      const sy = between(rng, -headRy * 0.75, -headRy * 0.35);
      const r = between(rng, 0.09, 0.15) * u;
      decal(
        pair((s) => circle(X(s * sx), Y(sy), r)),
        spot,
        true,
      );
    }
  }

  // 脸：腮红、眼（含高光）、嘴；头上的高光点。
  const eyeX = between(rng, 0.34, 0.46);
  const eyeY = between(rng, 0.06, 0.2);
  const eyeStyle = pickOne(rng, ["dot", "big", "happy"] as const);
  for (const s of [-1, 1] as const) {
    decal(ellipse(X(s * (eyeX + 0.12)), Y(eyeY + 0.2), 0.13 * u, 0.065 * u), blush);
    if (eyeStyle === "happy") {
      decal(
        union(
          capsule(X(s * eyeX - 0.12), Y(eyeY + 0.02), X(s * eyeX), Y(eyeY - 0.08), 0.45),
          capsule(X(s * eyeX), Y(eyeY - 0.08), X(s * eyeX + 0.12), Y(eyeY + 0.02), 0.45),
        ),
        "a",
      );
    } else {
      const r = eyeStyle === "big" ? 1.35 : 1;
      decal(ellipse(X(s * eyeX), Y(eyeY), 0.1 * r * u, 0.14 * r * u), "a");
      decal(circle(X(s * eyeX - 0.04 * r), Y(eyeY - 0.06 * r), 0.55), "d");
    }
  }
  if (plan === "chick")
    decal(
      triangle(
        [
          [X(-0.12), Y(eyeY + 0.12)],
          [X(0.12), Y(eyeY + 0.12)],
          [X(0), Y(eyeY + 0.28)],
        ],
        0.2,
      ),
      skin.base === "n" ? "j" : "n",
    );
  else
    decal(
      union(
        capsule(X(-0.1), Y(eyeY + 0.16), X(0), Y(eyeY + 0.23), 0.4),
        capsule(X(0), Y(eyeY + 0.23), X(0.1), Y(eyeY + 0.16), 0.4),
      ),
      "a",
    );
  decal(circle(X(-0.55), Y(-headRy * 0.55), 0.6), skin.hi === skin.base ? "d" : skin.hi, true);
  return { parts, decals };
}

/** 底纹色组：色相相邻的三色（竞品背景多是饱和色），取主体没用的一组；都被占用就取剩余色的前几个。 */
const FIELD_SETS: readonly (readonly string[])[] = [
  ["d", "e", "m"],
  ["d", "t", "x"],
  ["e", "o", "f"],
  ["m", "l", "x"],
  ["t", "u", "s"],
  ["x", "w", "m"],
  ["p", "q", "e"],
  ["u", "t", "w"],
  ["o", "n", "j"],
  ["q", "p", "s"],
  ["l", "j", "m"],
  ["s", "q", "t"],
  ["n", "o", "y"],
];

function fieldColors(rng: SplitMix64, free: readonly string[], n: number): string[] {
  const fits = shuffled(rng, FIELD_SETS).find((set) => set.slice(0, n).every((k) => free.includes(k)));
  return shuffled(rng, fits === undefined ? free.slice(0, n) : fits.slice(0, n));
}

/**
 * 主体栅格化：每格取最上层部件（格心判内外）→ 外圈描边 → 部件间描线 → 按梯度与光照取明度阶（含上层投影）→ 贴花。
 * `flatten` 是减色档：1 起非皮毛部件不用亮阶，2 起全部不用亮阶，3 起非皮毛部件也不用暗阶（颜色超出尺寸上限时逐档收）。
 */
function renderSubject(
  fig: Figure,
  width: number,
  height: number,
  outline: string,
  shadeWidth: number,
  cornerAa: boolean,
  flatten: number,
) {
  const label = new Int16Array(width * height).fill(-1);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      for (let i = fig.parts.length - 1; i >= 0; i--)
        if ((fig.parts[i] as Part).sdf(x + 0.5, y + 0.5) < 0) {
          label[y * width + x] = i;
          break;
        }
  const mask = Uint8Array.from(label, (l) => (l >= 0 ? 1 : 0));
  const ring = outerRing(mask, width, height);
  const at = (x: number, y: number) =>
    x < 0 || y < 0 || x >= width || y >= height ? -1 : (label[y * width + x] as number);
  const tone = (part: Part, step: "hi" | "base" | "lo") => {
    if (step === "hi" && (flatten >= 2 || (flatten >= 1 && !part.skin))) return part.ramp.base;
    if (step === "lo" && flatten >= 3 && !part.skin) return part.ramp.base;
    return part.ramp[step];
  };
  const cells = new Map<number, string>();
  const lined = new Uint8Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const l = label[i] as number;
      if (ring[i] === 1) {
        cells.set(i, outline);
        continue;
      }
      if (l < 0) continue;
      const part = fig.parts[l] as Part;
      // 部件之间的线：上层部件压在下层部件上的那一圈。
      if (
        part.line &&
        N4.some(([dx, dy]) => {
          const n = at(x + dx, y + dy);
          return n >= 0 && n < l && (fig.parts[n] as Part).line;
        })
      ) {
        cells.set(i, outline);
        lined[i] = 1;
        continue;
      }
      let step: "hi" | "base" | "lo" = "base";
      if (part.shade && shadeWidth > 0) {
        const d = -part.sdf(x + 0.5, y + 0.5);
        const [gx, gy] = gradient(part.sdf, x + 0.5, y + 0.5);
        const facing = gx * LIGHT[0] + gy * LIGHT[1];
        const shadowed = [1, 2].some((k) => at(x, y - k) > l && (fig.parts[at(x, y - k)] as Part).line);
        if (shadowed || (d <= shadeWidth && facing < -0.2)) step = "lo";
        else if (d >= 0.5 && d <= 0.5 + shadeWidth && facing > 0.55) step = "hi";
      }
      cells.set(i, tone(part, step));
    }
  // 内角抗锯齿（像素画手工 AA）：描边台阶的内角格（上下各一、左右各一是描边）改成本部件的暗阶，线条看起来更圆。
  if (cornerAa)
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const l = label[i] as number;
        if (l < 0 || lined[i] === 1) continue;
        const edge = (dx: number, dy: number) => {
          const nx = x + dx;
          const ny = y + dy;
          return nx >= 0 && ny >= 0 && nx < width && ny < height && ring[ny * width + nx] === 1;
        };
        const vertical = Number(edge(0, -1)) + Number(edge(0, 1));
        const horizontal = Number(edge(-1, 0)) + Number(edge(1, 0));
        if (vertical === 1 && horizontal === 1) cells.set(i, tone(fig.parts[l] as Part, "lo"));
      }
  for (const decal of fig.decals)
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const l = label[i] as number;
        if (l < 0 || decal.sdf(x + 0.5, y + 0.5) >= 0) continue;
        if (decal.onSkin && (lined[i] === 1 || !(fig.parts[l] as Part).skin)) continue;
        cells.set(i, decal.key);
      }
  return { cells, mask, ring };
}

/** 一张候选：主体（颜色超出尺寸上限就逐档减色）→ 背景用剩下的颜色 → 主体压上。 */
export function sdfSprite(p: SdfSpriteParams, size: ArtSize, seed: bigint): ChainCandidate {
  const { width, height } = size;
  const rng = new SplitMix64(seed);
  const plan: BodyPlan = p.body_plan === "auto" ? pickOne(rng, BODY_PLANS) : p.body_plan;
  const fieldKind: Field = p.field_pattern === "auto" ? pickOne(rng, FIELDS) : p.field_pattern;
  const sprinkle: Sprinkle = p.sprinkle === "auto" ? pickOne(rng, SPRINKLES) : p.sprinkle;
  const outline = pickOne(rng, OUTLINE_KEYS);
  const fig = buildFigure(plan, width, height, p, rng);
  const target = Math.min(size.colors.max, Math.max(size.colors.min, p.palette_size));
  // 背景要底纹三色加点缀：主体颜色数收到 target − 4 以内（减到最后一档为止）。
  let subject = renderSubject(fig, width, height, outline, p.shade_width, p.corner_aa, 0);
  for (let level = 1; level <= 3 && new Set(subject.cells.values()).size > target - 4; level++)
    subject = renderSubject(fig, width, height, outline, p.shade_width, p.corner_aa, level);
  const used = new Set(subject.cells.values());
  const free = shuffled(
    rng,
    PALETTE.map((c) => c.key).filter((k) => !used.has(k) && k !== "a" && k !== "b"),
  );
  const room = target - used.size;
  const field = fieldColors(rng, free, used.size + 3 <= size.colors.max ? 3 : 2);
  const accents = free.filter((k) => !field.includes(k)).slice(0, Math.max(0, room - field.length));
  const canvas = new Canvas(width, height, field[0] as string);
  paintBackdrop(canvas, fieldKind, sprinkle, { field, accents }, p.motif_density, rng);
  for (const [i, key] of subject.cells) canvas.cells[i] = key;
  return {
    grid: { width, height, rows: canvas.rows() },
    fidelity: null,
    detail: `${plan}、${fieldKind}+${sprinkle}、比例 ${p.body_scale}`,
  };
}

/** 候选 k 用 `splitMix64(seed)` 的第 k 个输出：加候选不改前面的。 */
export const sdfSpriteCandidates = (p: SdfSpriteParams, size: ArtSize, seed: number) =>
  splitMix64(BigInt(seed), p.candidates).map((s) => sdfSprite(p, size, s));

export const artSdfSprite = defineLeafChain(
  {
    ...SDF_SPRITE,
    description:
      "用有向距离场图元组合 chibi 角色（身体模板与比例按种子抽、左右对称），1 珠闭合深色描边、按光照取三阶明暗，背景是程序花纹；出若干候选（默认 6），共用评估器评估、共用选择器挑选后落件。免费、同参数同种子同图",
  },
  SdfSpriteParams,
  sdfSpriteCandidates,
);
