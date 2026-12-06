// 加工工艺「补线 → 明暗」：补线后给大块分出明暗两级，再回环。
import { closeLines } from "../close-lines.ts";
import { chainCraft } from "../craft.ts";
import { shadeRegions } from "../shade-regions.ts";
import { STANDARD_LOOP } from "./loop-steps.ts";

export const shade = chainCraft(
  { key: "shade", version: 1, title: "补线 → 明暗" },
  [closeLines, shadeRegions],
  STANDARD_LOOP,
);
