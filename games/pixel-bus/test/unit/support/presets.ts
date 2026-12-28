// 五个预设尺寸的测试夹具（B2-0014 §1）：用设计包真实画作（test/fixtures/artworks）按最近邻放大到预设格数，确定、
// 不依赖生图。17×18 取留空的单主体（cat，3 色）；其余取铺满的场景（14×19，7 色），38×42 与 38×52 再把右半边的
// 每种颜色换成与全图所有颜色色差都不小于 `PICTURE_MIN_DELTA_E` 的新键（颜色翻倍到 14 色），让颜色数落进该尺寸的区间。
import { readFileSync } from "node:fs";
import { paletteDistance } from "../../../src/shared/artwork/color.ts";
import { PALETTE, type SizeKey, sizePreset } from "../../../src/shared/index.ts";
import { PICTURE_MIN_DELTA_E } from "../../../src/shared/limits.ts";

interface Art {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly rows: readonly string[];
}

const read = (file: string): Art[] =>
  JSON.parse(readFileSync(new URL(`../../fixtures/artworks/${file}`, import.meta.url), "utf8")) as Art[];

const SAMPLES = read("samples.json");
const REAL = read("real.json");

const pick = (arts: readonly Art[], name: string, width: number): Art => {
  const art = arts.find((a) => a.name === name && a.width === width);
  if (art === undefined) throw new Error(`fixture ${name} ${width} wide is missing`);
  return art;
};

/** 每个预设用哪张画、是否把右半边换色。 */
const SOURCES: Readonly<Record<SizeKey, { readonly art: Art; readonly split: boolean }>> = {
  s17x18: { art: pick(REAL, "cat", 9), split: false },
  s24x28: { art: pick(SAMPLES, "barn-tractor", 14), split: false },
  s30x32: { art: pick(SAMPLES, "bus-street", 14), split: false },
  s38x42: { art: pick(SAMPLES, "cabin-snow", 14), split: true },
  s38x52: { art: pick(SAMPLES, "sailboat-lighthouse", 14), split: true },
};

export interface PresetGrid {
  readonly size: SizeKey;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly rows: readonly string[];
}

const paletteIndex = (key: string) => PALETTE.findIndex((c) => c.key === key);

/** 给每个原键按序挑一个新键：与已选的全部键色差都 ≥ 门槛（贪心、确定）。 */
function splitKeys(keys: readonly string[]): ReadonlyMap<string, string> {
  const taken = [...keys];
  const map = new Map<string, string>();
  for (const k of keys) {
    const next = PALETTE.find((c) =>
      taken.every((t) => paletteDistance(paletteIndex(c.key), paletteIndex(t)) >= PICTURE_MIN_DELTA_E),
    );
    if (next === undefined) throw new Error(`no palette color is distinct enough to split ${k}`);
    taken.push(next.key);
    map.set(k, next.key);
  }
  return map;
}

/** 预设尺寸的夹具网格（最近邻放大；`split` 时右半边每色换成色差足够的新键）。 */
export function presetGrid(size: SizeKey): PresetGrid {
  const { width, height } = sizePreset(size);
  const { art, split } = SOURCES[size];
  const keys = [...new Set(art.rows.join("").replaceAll(".", ""))].sort();
  const right = split ? splitKeys(keys) : new Map<string, string>();
  const rows = Array.from({ length: height }, (_, r) => {
    const src = art.rows[Math.floor((r * art.height) / height)] as string;
    return Array.from({ length: width }, (_, c) => {
      const ch = src[Math.floor((c * art.width) / width)] as string;
      if (!split || ch === "." || c < width / 2) return ch;
      return right.get(ch) as string;
    }).join("");
  });
  return { size, name: art.name, width, height, rows };
}

export const PRESET_SIZES: readonly SizeKey[] = ["s17x18", "s24x28", "s30x32", "s38x42", "s38x52"];
