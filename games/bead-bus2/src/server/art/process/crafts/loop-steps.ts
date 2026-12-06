// 现行四个加工工艺共用的回环工序（顺序进种子与平局，改了即改回放结果）。要试新工序：写一个新工艺用自己的列表，点名对比。
import { closeLines } from "../close-lines.ts";
import { frameBorder } from "../frame-border.ts";
import { groundBand } from "../ground-band.ts";
import { scatterPatches } from "../scatter-patches.ts";
import { shadeRegions } from "../shade-regions.ts";
import { splitLarge } from "../split-large.ts";
import type { Step } from "../step.ts";
import { stripePattern } from "../stripe-pattern.ts";

export const STANDARD_LOOP: readonly Step[] = [
  closeLines,
  splitLarge,
  shadeRegions,
  groundBand,
  scatterPatches,
  frameBorder,
  stripePattern,
];
