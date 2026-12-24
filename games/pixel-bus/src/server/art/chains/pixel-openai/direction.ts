// 同一张创意卡可以有不同画法。配方只决定美术指导、绘制与还原的要求，不参与抽签。
// 版本随本画幅的指导变化。共用模板和卡池另由 CARDS.version 追踪。
import type { SizeKey } from "../../../../shared/sizes.ts";
import {
  CARDS,
  type Card,
  cardSeed,
  designRequest,
  HAND_POOL,
  type ImageKey,
  imageColors,
} from "../../../card/index.ts";
import { type ArtSize, layerPalette } from "../../sizes.ts";

interface Recipe {
  readonly version: number;
  readonly compact: boolean;
  readonly direction: string;
  readonly foreground: string;
  readonly landscape: string;
}
export const RECIPES = {
  s17x18: {
    version: 1,
    compact: true,
    direction:
      "Plan an immediately recognizable icon. Let the model choose the strongest idea from the card. Prefer a single chunky silhouette with a few bold identifying marks. Avoid modeling light or tiny ornaments. Use fewer colors when a two-color design reads best.",
    foreground:
      "Use broad continuous contours. Group markings into compact blocks about two cells across. Preserve a clean outer contour, without isolated trim.",
    landscape:
      "Use two or three broad landscape shapes, one simple horizon and at most one landmark at an outer edge. The center stays open. No tiny decorations or thin lines.",
  },
  s24x28: {
    version: 1,
    compact: false,
    direction:
      "Design around one unmistakable shape and gesture. Keep any necessary prop large and connected. Favor a flat silhouette and one shadow mass over small accents.",
    foreground: "Group the face and gesture into readable clusters. Merge secondary features into a single shape.",
    landscape: "Place one broad landmark at the edge of two large bands. Leave the middle quiet.",
  },
  s30x32: {
    version: 1,
    compact: false,
    direction:
      "Stage a clear pose with room for a focal prop. Use a small set of flat tones per material. Organize the scene around a few distinct shapes.",
    foreground:
      "Keep the face and defining gesture visible at once. Use a single connected light and shadow on the main form.",
    landscape: "Suggest depth with an offset landmark and a curved foreground bank. Keep the center low contrast.",
  },
  s38x42: {
    version: 1,
    compact: false,
    direction:
      "Compose for a nearly square frame. Use lateral balance and a clear silhouette. Show the action through pose, a focal object and negative space.",
    foreground:
      "Keep face and gesture inside the central three quarters. Use broad shapes on both sides and reserve highlights for the focal area.",
    landscape: "Balance large side silhouettes with an uninterrupted horizon. Reserve a quiet center.",
  },
  s38x52: {
    version: 1,
    compact: false,
    direction:
      "Design a portrait composition with a single readable visual story. Use the vertical space for depth, a dominant focal area and complementary colors. Group detail into a few strong clusters.",
    foreground:
      "Keep the face and signature prop well inside the central three quarters. Use compact clusters for small details, never pixel dust.",
    landscape: "Group landscape details along the outer edges. Keep the center quiet and the horizon continuous.",
  },
} as const satisfies Record<SizeKey, Recipe>;

export type Craft = ImageKey | "split";
export const recipeId = (size: ArtSize) => `${size.key}@${RECIPES[size.key].version}`;
export const transparent = (size: ArtSize, craft: Craft) =>
  craft === "sprite" || (craft === "whole" && size.composition === "SUBJECT");

export function promptBudget(image: ImageKey, size: ArtSize, seed: number, colors?: number) {
  const limit = image === "sprite" ? layerPalette(size).spriteMax : size.colors.max;
  return Math.min(limit, imageColors(CARDS, image, cardSeed(seed), colors));
}

export function artDirection(
  size: ArtSize,
  craft: Craft,
  card: Card,
  colors: number,
  layers?: { sprite: number; backdrop: number; theme?: string },
) {
  const clear = transparent(size, craft);
  const recipe = RECIPES[size.key];
  const treatment = {
    whole: clear
      ? "One isolated subject on a transparent canvas. Integrate any required setting into the subject itself. No separate background."
      : "Design the subject and a full-bleed scene together. Establish separation with value and hue.",
    sprite:
      "Design only a foreground layer with a connected silhouette. Integrate any required setting as a visual motif. Everything else is transparent.",
    backdrop:
      "Design a full-bleed environment without characters. Interpret any requested subject as an environmental theme. Put the visual direction in background.",
    split:
      "Plan one coordinated scene for two layers. Write subject for the isolated transparent foreground, background for the full-bleed empty scenery. Avoid repeating the subject in the scenery. Use compatible palette roles.",
  }[craft];
  const budget = [
    `Final logical grid: ${size.title}. Use at most ${colors} colors, including any outline. ${clear ? "Transparent empty cells are allowed." : "Fill the final grid."}`,
  ];
  if (layers) {
    const palette = layerPalette(size);
    budget.push(
      `Foreground target: ${layers.sprite} colors. Reserve one outline color and at least ${palette.backgroundMin} colors for the visible background after composition. Background source limit: ${layers.backdrop} colors.`,
    );
    if (layers.theme)
      budget.push(
        `The background is drawn separately using the fixed ${layers.theme} theme. Coordinate the foreground with it.`,
      );
  }
  const fields = clear
    ? "subject and palette"
    : craft === "backdrop"
      ? "background and palette"
      : "subject, background and palette";
  const framing = craft === "backdrop" ? recipe.landscape : recipe.direction;
  const placement = `Put any required subject in the ${craft === "backdrop" ? "background" : "subject"} field. Only a required color scheme may be expressed in palette alone.`;
  const brief = [
    framing,
    treatment,
    ...budget,
    placement,
    `Include REQUIRED phrases verbatim in the painted fields: ${fields}. RANDOM words are optional inspiration. Do not paint EXCLUDE slots.`,
  ].join("\n");
  return designRequest(CARDS, CARDS.images[craft === "split" ? "sprite" : craft].design, card, {
    width: size.width,
    height: size.height,
    composition: clear ? "transparent" : "filled",
    brief,
  });
}

/** 指定英文短语须进入实际使用的绘制指令，随机词不限制模型。 */
export function missingRequirements(size: ArtSize, craft: Craft, card: Card, fields: Record<string, string>) {
  const painted = [craft === "backdrop" ? "" : fields.subject, transparent(size, craft) ? "" : fields.background];
  return card.flatMap((e) => {
    if (e.pool !== HAND_POOL || e.value === null) return [];
    const phrase = e.value.toLowerCase();
    const targets =
      e.slot === "subject"
        ? [craft === "backdrop" ? fields.background : fields.subject]
        : e.slot === "scheme"
          ? [fields.palette, ...painted]
          : painted;
    const found = targets.some((text) => {
      if (!text) return false;
      const value = text.toLowerCase();
      for (let at = value.indexOf(phrase); at >= 0; at = value.indexOf(phrase, at + 1)) {
        if (!/[a-z0-9]/.test(value.charAt(at - 1)) && !/[a-z0-9]/.test(value.charAt(at + phrase.length))) return true;
      }
      return false;
    });
    return found ? [] : [e.slot];
  });
}
