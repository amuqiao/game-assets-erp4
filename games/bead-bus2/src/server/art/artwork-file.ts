// 画作件的原件（B2-0005 §6）：PNG，一像素一珠；空格完全透明，其余像素是调色板颜色、完全不透明。写出、读回与
// `validate_content`：只核对规范 PNG（调色板色、预设尺寸、透明规则）与属性一致，不再按目标准入（画作只存一份原件，
// 出关时按 N 现算合并，R28）。
import type { AttributeValues } from "@erp4/sdk";
import { decodePng, encodePng, PngError } from "@erp4/sdk/png";
import { artworkFeatures, OCCLUSION_SCALE } from "../../shared/features/index.ts";
import { EMPTY_CELL, PALETTE, paletteColor } from "../../shared/palette.ts";
import { THEME_TITLE_MAX } from "../job-schemas.ts";
import { accentColors, gridStats } from "./admission.ts";
import type { Grid } from "./image.ts";
import type { PromptStrategyName } from "./prompt/types.ts";
import { ART_SIZES, type ArtSize } from "./sizes.ts";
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

/** 画作来源（B2-0005 §3，R23）：通用生图或外部导入。 */
export type SourceKind = "generated" | "imported";

/** 画作名称里尺寸前的分隔。 */
const TITLE_SEPARATOR = " · ";
/** 画作名称的长度上限：主题名上限 + 分隔 + 最长的尺寸名。 */
export const ARTWORK_TITLE_MAX =
  THEME_TITLE_MAX + TITLE_SEPARATOR.length + Math.max(...ART_SIZES.map((s) => s.title.length));

/** 画作名称（B2-0005 §6，用户 2026-12-04「主题 · 尺寸」）：「城市夜景 · 38×52」；不带序号，同名的靠短码区分。 */
export const artworkTitle = (theme: string, size: ArtSize): string => `${theme}${TITLE_SEPARATOR}${size.title}`;

/** 保真分存一位小数的百分比（0.001），与边界密度同一精度。 */
const ratio3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * 画作件的属性（B2-0005 §6）：名称由主题名与尺寸拼成；量由网格测得；`fidelity` 是规整后的像素一致率（只进属性与
 * 报告）。
 */
export function artworkAttributes(
  given: { readonly theme: string; readonly size: ArtSize; readonly source_kind: SourceKind },
  grid: Grid,
  fidelity: number,
): AttributeValues {
  return {
    source_kind: given.source_kind,
    title: artworkTitle(given.theme, given.size),
    size: given.size.key,
    ...measuredAttributes(grid, given.size),
    fidelity: ratio3(fidelity),
  };
}

/** 画作的提示词来源（B2-0005 §3.8）：策略名，`none` 为没有提示词的画作（凭证据重选、导入）。 */
export type PromptSource = PromptStrategyName | "none";

/**
 * 属性 `prompt_strategy`、`prompt_version`、`text_model`、`image_model`：版本与模型不知道时不写（即为空）——凭证据重选
 * 没有提示词与扩写，导入的画作也没有生图。
 */
export function sourceAttributes(source: {
  readonly strategy: PromptSource;
  readonly version: number | null;
  readonly text_model: string | null;
  readonly image_model: string | null;
}): AttributeValues {
  return {
    prompt_strategy: source.strategy,
    ...(source.version === null ? {} : { prompt_version: source.version }),
    ...(source.text_model === null ? {} : { text_model: source.text_model }),
    ...(source.image_model === null ? {} : { image_model: source.image_model }),
  };
}

/**
 * 由原件测得的属性：量与画作特征（B2-0006 §5）。特征按原件与该预设的默认 Smax 算（S4）；出关时另按合并到 N 后的
 * 网格与规格 Smax 重算 `ceiling_dock`（关卡属性）。
 */
function measuredAttributes(grid: Grid, size: ArtSize): Record<string, number> {
  const stats = gridStats(grid);
  const features = artworkFeatures(grid, size.smax);
  const texture = textureOf(grid);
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
  };
}

/** `artwork.validate_content`：原件是调色板 PNG、尺寸等于属性里的预设、空格合乎构图、测得的量与属性一致。 */
export function validateArtworkContent(content: Uint8Array, attributes: AttributeValues): readonly string[] {
  const read = readArtworkPng(content);
  if ("problems" in read) return read.problems;
  const size = ART_SIZES.find((s) => s.key === attributes.size);
  if (size === undefined) return [`属性 size 为 ${String(attributes.size)}，不是预设尺寸`];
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
