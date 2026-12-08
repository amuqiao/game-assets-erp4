// 画作件的原件（B2-0005 §6）：PNG，一像素一珠；空格完全透明，其余像素是调色板颜色、完全不透明。写出、读回与
// `validate_content`：只核对规范 PNG（调色板色、预设尺寸、透明规则）与属性一致，不再按目标准入（画作只存一份原件，
// 出关时按 N 现算合并，R28）。
import type { AttributeValues } from "@erp4/sdk";
import { decodePng, encodePng, PngError } from "@erp4/sdk/png";
import { artworkFeatures, OCCLUSION_SCALE, pictureReadings, structureReadings } from "../../shared/features/index.ts";
import { EMPTY_CELL, PALETTE, paletteColor } from "../../shared/palette.ts";
import { accentColors, gridStats } from "./admission.ts";
import type { Grid } from "./image.ts";
import { assessPicture } from "./picture/index.ts";
import type { Picture } from "./prompt/picture.ts";
import { referenceDistances } from "./reference.ts";
import { ART_SIZES, type ArtSize, withTransparent } from "./sizes.ts";
import { textureOf } from "./texture.ts";

export const PNG_MEDIA_TYPE = "image/png";

/** 画作 PNG：调色板色不透明，空格全透明；同一网格同样的字节。 */
export function artworkPng(grid: Grid): Uint8Array {
  const data = new Uint8Array(grid.width * grid.height * 4);
  grid.rows.forEach((row, y) => {
    [...row].forEach((cell, x) => {
      if (cell === EMPTY_CELL) return;
      const [r, g, b] = paletteColor(cell).rgb;
      data.set([r, g, b, 255], (y * grid.width + x) * 4);
    });
  });
  return encodePng({ width: grid.width, height: grid.height, data });
}

const byRgb = new Map(PALETTE.map((c) => [(c.rgb[0] << 16) | (c.rgb[1] << 8) | c.rgb[2], c.key]));
const SHOWN = 3;

/** 读回画作 PNG 的网格，或它不是画作的原因（坏文件是原因，不抛错）。 */
export function readArtworkPng(bytes: Uint8Array): { grid: Grid } | { problems: string[] } {
  let image: ReturnType<typeof decodePng>;
  try {
    image = decodePng(bytes);
  } catch (error) {
    if (error instanceof PngError) return { problems: [`PNG 无法读取（${error.code}）：${error.message}`] };
    throw error;
  }
  const rows: string[] = [];
  const bad: string[] = [];
  let badCount = 0;
  for (let y = 0; y < image.height; y++) {
    let row = "";
    for (let x = 0; x < image.width; x++) {
      const o = (y * image.width + x) * 4;
      const [r, g, b, a] = [image.data[o], image.data[o + 1], image.data[o + 2], image.data[o + 3]] as number[];
      const key = a === 255 ? byRgb.get(((r as number) << 16) | ((g as number) << 8) | (b as number)) : undefined;
      if (a === 0) row += EMPTY_CELL;
      else if (key !== undefined) row += key;
      else {
        badCount += 1;
        if (bad.length < SHOWN) bad.push(`(${x},${y}) rgba(${r},${g},${b},${a})`);
        row += EMPTY_CELL;
      }
    }
    rows.push(row);
  }
  if (badCount > 0)
    return { problems: [`${badCount} 个像素既不是不透明的调色板颜色，也不是全透明，如 ${bad.join("、")}`] };
  return { grid: { width: image.width, height: image.height, rows } };
}

/** 画作来源（B2-0005 §3，R23；B2-0016 §2；B2-0017 §5）：插画抽签生图、外部导入、程序生图或角色与背景合成。 */
export type SourceKind = "generated" | "imported" | "procedural" | "composed";

/** 保真分存一位小数的百分比（0.001），与边界密度同一精度。 */
const ratio3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * 画作件的属性（B2-0005 §6）：名称是写画面时起的中文名（尺寸是属性，不进名称）；量由网格测得；`fidelity` 是前景的像素
 * 一致率（只进属性与报告），没有原图可比（程序生图，B2-0016 §2）时为 null、不写。
 */
export function artworkAttributes(
  given: { readonly title: string; readonly size: ArtSize; readonly source_kind: SourceKind },
  grid: Grid,
  fidelity: number | null,
): AttributeValues {
  return {
    source_kind: given.source_kind,
    title: given.title,
    size: given.size.key,
    transparent: given.size.composition === "SUBJECT",
    ...measuredAttributes(grid, given.size),
    ...(fidelity === null ? {} : { fidelity: ratio3(fidelity) }),
    ...pictureAttributes(grid, given.size, fidelity),
  };
}

/** 画面规格的判定（B2-0006 §8.5）：模型、版本、命中与损失；读数本身在 `measuredAttributes`。 */
function pictureAttributes(grid: Grid, size: ArtSize, fidelity: number | null): AttributeValues {
  const picture = assessPicture(grid, size, fidelity);
  return {
    picture_model: picture.resolved.model.key,
    picture_model_version: picture.resolved.model.version,
    picture_hit: picture.hit,
    picture_loss: picture.loss,
  };
}

/**
 * 画作怎么来的（B2-0005 §3.8）：画面（名称之外的小故事、英文描述、角色池、角色、搭配、类型）、提示词版本与两个模型。
 * 不知道的不写（即为空）：手写的没有小故事与来源，凭证据重选没有画面与提示词，导入的也没有生图模型。
 */
export function sourceAttributes(source: {
  readonly picture: Picture | null;
  readonly brief: string | null;
  readonly prompt_version: number | null;
  readonly text_model: string | null;
  readonly image_model: string | null;
}): AttributeValues {
  const picture = source.picture;
  const given = {
    story_zh: picture?.story_zh ?? null,
    subject_en: picture?.subject_en ?? null,
    scene_en: picture?.scene_en ?? null,
    brief: source.brief,
    character_pool: picture?.character_pool ?? null,
    character: picture?.character ?? null,
    pairing: picture?.pairing ?? null,
    pairing_kind: picture?.kind ?? null,
    prompt_version: source.prompt_version,
    text_model: source.text_model,
    image_model: source.image_model,
  };
  return Object.fromEntries(Object.entries(given).filter(([, value]) => value !== null)) as AttributeValues;
}

/**
 * 由原件测得的属性：量与画作特征（B2-0006 §5）。特征按原件与该预设的默认 Smax 算（S4）；出关时另按合并到 N 后的
 * 网格与规格 Smax 重算 `ceiling_dock`（关卡属性）。
 */
function measuredAttributes(grid: Grid, size: ArtSize): Record<string, number> {
  const stats = gridStats(grid);
  const features = artworkFeatures(grid, size.smax);
  const texture = textureOf(grid);
  const picture = pictureReadings(grid, size.smax);
  const structure = structureReadings(grid);
  const reference = referenceDistances(grid);
  return {
    beads: stats.beads,
    colors: stats.colors,
    accent_colors: accentColors(grid, size).length,
    min_color_beads: stats.minColorBeads,
    layers: features.layers,
    occluded_colors: features.occludedColors,
    occluded_cars: features.occludedCars,
    max_occlusion: Math.round((features.maxOcclusion / OCCLUSION_SCALE) * 1000) / 1000,
    dependency_cycles: features.dependencyCycles,
    ceiling_dock: features.ceilingDock,
    edge_density: texture.edgeDensity,
    mean_region: texture.meanRegion,
    choice: picture.choice,
    narrow: picture.narrow,
    occluded_share: picture.occludedShare,
    top_region: picture.topRegion,
    row_colors: picture.rowColors,
    ...Object.fromEntries(picture.bandChoice.map((v, b) => [`choice_${b + 1}`, v])),
    big_share: picture.bigShare,
    locked: picture.locked,
    leak: picture.leak,
    noise: picture.noise,
    region_cv: structure.regionCv,
    max_gate_share: structure.maxGateShare,
    lock_depth: structure.lockDepth,
    color_entropy: structure.colorEntropy,
    outline_coverage: structure.outlineCoverage,
    colorfulness: structure.colorfulness,
    pattern_kl: reference.patternKl,
    area_w1: reference.areaW1,
  };
}

/** `artwork.validate_content`：原件是调色板 PNG、尺寸等于属性里的预设、空格合乎构图、测得的量与属性一致。 */
export function validateArtworkContent(content: Uint8Array, attributes: AttributeValues): readonly string[] {
  const read = readArtworkPng(content);
  if ("problems" in read) return read.problems;
  const preset = ART_SIZES.find((s) => s.key === attributes.size);
  if (preset === undefined) return [`属性 size 为 ${String(attributes.size)}，不是预设尺寸`];
  if (typeof attributes.transparent !== "boolean")
    return [`属性 transparent 为 ${String(attributes.transparent)}，应为布尔`];
  const size = withTransparent(preset, attributes.transparent);
  const { grid } = read;
  if (grid.width !== size.width || grid.height !== size.height)
    return [`原件 ${grid.width}×${grid.height}，预设 ${size.key} 是 ${size.width}×${size.height}`];
  const problems: string[] = [];
  const empty = grid.rows.join("").split(EMPTY_CELL).length - 1;
  if (size.composition === "SCENE" && empty > 0) problems.push(`铺满构图不允许空格（透明像素），原件有 ${empty} 格`);
  if (empty === grid.width * grid.height) return [...problems, "原件没有珠子"];
  for (const [name, value] of Object.entries(measuredAttributes(grid, size)))
    if (attributes[name] !== value) problems.push(`属性 ${name} 为 ${String(attributes[name])}，画作实际为 ${value}`);
  return problems;
}

/** 关卡内嵌画作的形状（`ArtworkGrid`，B2-0003 §1）：调色板只含用到的颜色，按调色板序。 */
export function artworkGridOf(grid: Grid): {
  width: number;
  height: number;
  palette: Record<string, string>;
  rows: string[];
} {
  const used = new Set(grid.rows.join("").replaceAll(EMPTY_CELL, ""));
  const palette = Object.fromEntries(PALETTE.filter((c) => used.has(c.key)).map((c) => [c.key, c.hex]));
  return { width: grid.width, height: grid.height, palette, rows: [...grid.rows] };
}
