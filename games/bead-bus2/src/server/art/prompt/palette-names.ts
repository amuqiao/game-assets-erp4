// 调色板英文名（B2-0005 §3）：最终提示词里的色卡，与 `PALETTE` 的单字母键一一对应。
import { PALETTE } from "../../../shared/palette.ts";

/** 调色板的一色，英文名与 hex 进提示词。 */
export interface PromptColor {
  readonly name: string;
  readonly hex: string;
}

export const PALETTE_NAMES: Readonly<Record<string, string>> = {
  a: "black",
  b: "charcoal",
  c: "gray",
  d: "white",
  e: "cream",
  f: "peach",
  g: "tan",
  h: "brown",
  i: "dark brown",
  j: "red",
  k: "maroon",
  l: "pink",
  m: "light pink",
  n: "orange",
  o: "yellow",
  p: "yellow green",
  q: "green",
  r: "dark green",
  s: "teal",
  t: "sky blue",
  u: "blue",
  v: "navy",
  w: "purple",
  x: "lavender",
  y: "rust",
};

/** 25 色，按调色板序，英文名与 hex。 */
export const PROMPT_PALETTE: readonly PromptColor[] = PALETTE.map((c) => {
  const name = PALETTE_NAMES[c.key];
  if (name === undefined) throw new Error(`palette key ${c.key} has no English name`);
  return { name, hex: c.hex };
});
