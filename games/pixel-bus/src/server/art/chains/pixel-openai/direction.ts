// 同一张创意卡可以有不同画法。配方只决定美术指导、绘制与还原的要求，不参与抽签。
// 版本随本画幅的指导变化。共用模板和卡池另由 CARDS.version 追踪。
import type { SizeKey } from "../../../../shared/sizes.ts";
import {
  bannedWords,
  CARDS,
  type CreativeRecord,
  cardSeed,
  contains,
  designRequest,
  type ImageKey,
  imageColors,
} from "../../../card/index.ts";
import { type ArtSize, layerPalette } from "../../sizes.ts";

interface Recipe {
  readonly version: number;
  readonly compact: boolean;
  /** 整图合读时保留有相邻票数支持的窄描边。 */
  readonly keepSceneInk: boolean;
  /** 整图中主体之外可选用的随机细节数量，由文字模型从完整卡中取舍。 */
  readonly extraIdeas: number;
  readonly direction: string;
  readonly foreground: string;
  readonly landscape: string;
  /** 整图需要独立的构图与用色指导时，分别交给文字和图像模型。 */
  readonly poster?: { readonly colors: number; readonly design: string; readonly render: string };
}
export const RECIPES = {
  s17x18: {
    version: 7,
    keepSceneInk: false,
    extraIdeas: 0,
    compact: true,
    direction:
      "Use an emblem, never a scene. One primary subject ONLY. Use the subject alone. Never add clothing, containers, other objects or a cartoon face unless REQUIRED. For animals with expressive faces show the head alone. Draw the most recognizable view of the subject itself, often overhead for an insect or a vehicle, frontal for a face. Choose symmetry when useful. Name two defining marks. Keep subject under 20 words unless REQUIRED phrases demand more. Two to four flat colors, no shading or highlights.",
    foreground:
      "Use very large blocks. Keep the entire silhouette inside the central 15 by 16 cells, with a clean margin. Only a few bold markings, no miniature details.",
    landscape:
      "Use two or three broad landscape shapes, one simple horizon and at most one landmark at an outer edge. The center stays open. No tiny decorations or thin lines.",
  },
  s24x28: {
    version: 6,
    keepSceneInk: false,
    extraIdeas: 1,
    compact: false,
    direction:
      "Show ONE entire subject centered, occupying two thirds of the width. A suggested location can inspire the background colors. Pick a view that shows its natural silhouette; no second character or mount. Discard optional costumes, extra props and secondary action. Background is two solid contrasting shapes, no decorations. Limit subject and background together to 32 English words, except REQUIRED phrases.",
    foreground:
      "One bold shape on two large color fields. Keep the outline fully visible. Leave a wide band of background on all sides. No rim lighting, reflections or tiny texture.",
    landscape: "Place one broad landmark at the edge of two large bands. Leave the middle quiet.",
  },
  s30x32: {
    version: 6,
    keepSceneInk: false,
    extraIdeas: 1,
    compact: false,
    direction:
      "Show a single subject in its natural form, whole and centered. When personified, suggest a face with two bold marks. Use expression or pose to give it personality. No secondary character. One quiet background with a curved horizon and a simple edge shape. Keep the English scene under 42 words, except REQUIRED phrases.",
    foreground:
      "Keep the face and gesture in the middle. Use broad patches for light and shadow. No scenery smaller than a paw.",
    landscape: "Suggest depth with an offset landmark and a curved foreground bank. Keep the center low contrast.",
  },
  s38x42: {
    version: 6,
    keepSceneInk: false,
    extraIdeas: 2,
    compact: false,
    direction:
      "Design a square portrait with the main subject occupying two thirds of the picture. Use its natural shape. Choose an expressive gesture instead of a separate prop. No costumes. Drop competing optional subjects, textural details and repeated decorations. Balance the pose against two large, complementary landscape masses. Keep the English scene below 52 words, except REQUIRED phrases.",
    foreground:
      "Use one crisp outline, generous color clusters and a quiet area behind the face. Fit the face and action in the central three quarters, no intricate patterns.",
    landscape: "Balance large side silhouettes with an uninterrupted horizon. Reserve a quiet center.",
  },
  s38x52: {
    version: 21,
    keepSceneInk: true,
    extraIdeas: 1,
    poster: {
      colors: 16,
      design:
        "Art-direct one readable composition for a chunky pixel puzzle. Preserve the story's subject placement, relative scale, view and negative space. Choose the view that keeps its signature silhouette and two defining marks visible. Add a prop only when the story requires it; keep the contact clear. Do not impose a close-up portrait or an unrequested costume. Describe the visible subject and action concisely, then only the background shapes needed to explain the setting. Animals may be small within a scene when that spatial relationship matters. Make personification explicit only when intended. Keep REQUIRED terms. Assign color roles for subject, outline and background, with separate base, shadow or highlight regions where form needs them. Avoid miniature details.",
      render:
        "Colorful low-resolution bead puzzle artwork. Preserve the supplied placement, relative scale and negative space. Use clean stepped silhouettes, a connected near-black or dark outline in a related hue, and clear eyes or other defining marks. Build broad contiguous color clusters. Keep separate light, base and shadow regions only where they explain the form, like layered cut paper; never add continuous shading or extra colors just to meet a count. Support the requested setting with quiet contrasting masses and intentional overlaps. Keep the face and action free of background clutter. Do not add props, faces, scenery layers or decorations that the supplied design does not request. No texture, confetti or accidental empty strips.",
    },
    compact: false,
    direction:
      "Compose a tall poster. Make the main subject unmistakable, larger than any single prop. Preserve its natural proportions and face. Express one clear gesture. Keep the one prop needed for the story and one human gesture for personified subjects. Pick one playful detail and one recognizable setting. Give the subject its own contrasting color family. Build depth with a foreground curve, a quiet middle behind the face and one distant landmark. Two complementary hue families with a small accent and clear light-dark separation. Avoid repetitive decoration. Keep the English scene below 65 words, except REQUIRED phrases.",
    foreground:
      "Keep the face and signature gesture inside the central three quarters. Use bold stepped curves, large flat color masses and a connected ink silhouette. Cluster highlights around the focal point.",
    landscape: "Group landscape details along the outer edges. Keep the center quiet and the horizon continuous.",
  },
} as const satisfies Record<SizeKey, Recipe>;

export type Craft = ImageKey | "split";
export const recipeId = (size: ArtSize) => `${size.key}@${RECIPES[size.key].version}`;
export const transparent = (size: ArtSize, craft: Craft) =>
  craft === "sprite" || (craft === "whole" && size.composition === "SUBJECT");

export function promptBudget(image: ImageKey, size: ArtSize, seed: number, colors?: number) {
  const limit = image === "sprite" ? layerPalette(size).spriteMax : size.colors.max;
  const recipe: Recipe = RECIPES[size.key];
  const budget = image === "whole" ? (colors ?? recipe.poster?.colors) : colors;
  return Math.min(limit, imageColors(CARDS, image, cardSeed(seed), budget));
}

function illustrationBrief(recipe: Recipe, craft: Craft) {
  if (craft === "whole") return recipe.poster?.design ?? recipe.direction;
  if (craft === "backdrop") return recipe.landscape;
  if (craft === "sprite" && !recipe.compact) return recipe.foreground;
  if (craft === "split" && recipe.compact) return recipe.foreground + " " + recipe.landscape;
  return recipe.direction;
}

export function artDirection(
  size: ArtSize,
  craft: Craft,
  card: CreativeRecord,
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
  const fields = clear ? "subject" : craft === "backdrop" ? "background" : "subject or background";
  const framing = illustrationBrief(recipe, craft);
  const placement = `Put any required subject in the ${craft === "backdrop" ? "background" : "subject"} field. Keep required phrases in visible objects, never just the palette.`;
  const brief = [
    framing,
    treatment,
    ...budget,
    placement,
    `Include REQUIRED phrases verbatim in the painted fields: ${fields}. Respect EXCLUDE even when simplifying.`,
  ].join("\n");
  const request = designRequest(CARDS, CARDS.images[craft === "split" ? "sprite" : craft].design, card, {
    width: size.width,
    height: size.height,
    composition: clear ? "transparent" : "filled",
    brief,
    focusStory: craft === "whole" && "poster" in recipe,
  });
  if (craft !== "whole") return request;
  // 把最终取舍要求紧跟在卡片之后。画幅决定可选细节上限，显式约束始终优先。
  const constraint =
    recipe.extraIdeas === 0
      ? "Use ZERO optional ideas beyond the subject. Simplify the story to one recognizable silhouette. No implied or merged extras. Return just the iconic shape in its own colors."
      : `Use at most ${recipe.extraIdeas} optional ideas beyond the subject. Pick only what makes it recognizable. Omit the rest entirely, including implied objects. Never add another subject from an optional action.`;
  return {
    ...request,
    messages: request.messages.map((m) =>
      m.role === "user"
        ? {
            ...m,
            content: m.content + "\n\nFinal illustration brief: " + constraint + " Always honor REQUIRED and EXCLUDE.",
          }
        : m,
    ),
  };
}

/** 只检查最终会进入绘制指令的字段。背景用主体作为场景主题。 */
export function missingRequirements(
  size: ArtSize,
  craft: Craft | "layers",
  card: CreativeRecord,
  fields: Record<string, string>,
) {
  const hero = craft === "backdrop" ? fields.background : fields.subject;
  const painted = [
    hero,
    craft === "backdrop" || (craft !== "layers" && transparent(size, craft)) ? "" : fields.background,
  ];
  const issues: string[] = [];
  if (
    !contains(hero ?? "", card.concept.subject) &&
    !(craft === "layers" && contains(fields.background ?? "", card.concept.subject))
  )
    issues.push("subject");
  for (const word of card.ingredients.required)
    if (!painted.some((text) => contains(text ?? "", word))) issues.push(word);
  for (const word of [...card.ingredients.excluded, ...bannedWords])
    if ([...painted, fields.palette].some((text) => contains(text ?? "", word))) issues.push("排除 " + word);
  return issues;
}
