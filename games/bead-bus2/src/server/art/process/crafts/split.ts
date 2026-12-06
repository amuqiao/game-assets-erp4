// 加工工艺「补线 → 拆块」：补线后按种子切开碰两条边的最大块，再回环（有随机工序，按种子出变体）。
import { closeLines } from "../close-lines.ts";
import { chainCraft } from "../craft.ts";
import { splitLarge } from "../split-large.ts";
import { STANDARD_LOOP } from "./loop-steps.ts";

export const split = chainCraft(
  { key: "split", version: 1, title: "补线 → 拆块" },
  [closeLines, splitLarge],
  STANDARD_LOOP,
);
